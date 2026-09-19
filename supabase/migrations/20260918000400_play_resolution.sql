create table public.plays (
  id                  uuid primary key default gen_random_uuid(),
  owner_id            uuid not null references public.profiles(id) on delete cascade,
  -- game_id is denormalized from game_events so the statistics views in
  -- Task 6 do not need an extra join on every aggregate. The composite FK at
  -- the bottom of this table is what keeps the copy honest: v_pitching_stats
  -- groups by THIS column while v_play_pitcher resolves through the EVENT's
  -- game_id, so if the two could disagree a single view row would describe two
  -- different games.
  game_id             uuid not null references public.games(id) on delete cascade,
  -- unique (one play per event) is kept here; the reference itself is the
  -- composite FK below, which also pins the event to this play's game.
  event_id            uuid not null unique,
  -- Nullable: steals, pickoffs, and wild pitches happen between plate appearances.
  plate_appearance_id uuid references public.plate_appearances(id) on delete cascade,
  play_type           text not null check (play_type in
                        ('hit','out','error','fielders_choice','stolen_base','caught_stealing',
                         'wild_pitch','passed_ball','balk','pickoff','defensive_indifference')),
  batted_ball_type    text check (batted_ball_type is null or batted_ball_type in
                        ('ground','line','fly','popup','bunt')),
  -- AUTHORITATIVE. Read by v_pitching_stats (outs_recorded, ip, era, whip).
  outs_recorded       smallint not null default 0 check (outs_recorded between 0 and 3),
  -- ADVISORY ONLY — see the comment on the column below. runner_advances is
  -- the authoritative record of runs; no view reads this.
  runs_scored         smallint not null default 0 check (runs_scored >= 0),
  created_at          timestamptz not null default now(),
  -- Cross-game guard: this play's event must belong to this play's game, so
  -- the denormalized game_id above cannot drift from the event spine.
  foreign key (event_id, game_id)
    references public.game_events (id, game_id) on delete cascade
);

comment on column public.plays.runs_scored is
  'ADVISORY ONLY, not authoritative and not read by any view. Runs are counted from public.runner_advances (to_base = 4 and not is_out) by v_linescore and v_pitching_stats, because only per-runner rows can express a bases-loaded double play with a run scoring. This column is a scorer convenience that may disagree with the advances; trust the advances. Contrast plays.outs_recorded, which IS authoritative and IS read by v_pitching_stats.';
comment on column public.plays.outs_recorded is
  'AUTHORITATIVE. v_pitching_stats sums this column for outs_recorded, ip, era and whip. Unlike runs_scored, this is the real source - runner_advances.is_out does not replace it, since an out can be recorded without a runner_advances row.';

create table public.hit_locations (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references public.profiles(id) on delete cascade,
  play_id      uuid not null unique references public.plays(id) on delete cascade,
  -- Normalized field coordinates, home plate at origin, scaled 0..1 to the park,
  -- so spray charts aggregate across differently sized fields.
  landing_x    numeric(5,3) not null,
  landing_y    numeric(5,3) not null,
  trajectory   text not null check (trajectory in ('ground','line','fly','popup','bunt')),
  distance_ft  numeric(5,1),
  -- The raw drawn polyline, kept for visual fidelity. Never queried, only rendered.
  stroke_path  jsonb,
  created_at   timestamptz not null default now()
);

-- One row PER RUNNER MOVED. Modeling advances as rows rather than columns on
-- plays is what makes a bases-loaded double play with a run scoring expressible.
create table public.runner_advances (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references public.profiles(id) on delete cascade,
  play_id        uuid not null references public.plays(id) on delete cascade,
  runner_id      uuid not null references public.players(id) on delete restrict,
  from_base      smallint not null check (from_base between 0 and 3),  -- 0 = batter at the plate
  to_base        smallint check (to_base is null or to_base between 1 and 4), -- 4 = scored
  is_out         boolean not null default false,
  out_number     smallint check (out_number is null or out_number between 1 and 3),
  advance_reason text not null check (advance_reason in
                   ('hit','walk','steal','error','wild_pitch','passed_ball',
                    'fielders_choice','forced','balk','tag_up','defensive_indifference')),
  created_at     timestamptz not null default now(),
  -- A runner is either out or safe at a base, never both.
  check ((is_out and to_base is null) or (not is_out and to_base is not null)),
  -- One row per runner moved, not two: a duplicate row for the same runner on
  -- the same play would silently double-count a run or an out downstream.
  unique (play_id, runner_id)
);

create table public.fielding_credits (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references public.profiles(id) on delete cascade,
  play_id     uuid not null references public.plays(id) on delete cascade,
  player_id   uuid not null references public.players(id) on delete restrict,
  position    text not null check (position in
                ('P','C','1B','2B','3B','SS','LF','CF','RF','DH','EH')),
  credit_type text not null check (credit_type in ('putout','assist','error')),
  error_type  text check (error_type is null or error_type in ('fielding','throwing','catching')),
  -- Order within the play, so 6-4-3 notation can be reconstructed exactly.
  sequence    smallint not null check (sequence > 0),
  created_at  timestamptz not null default now(),
  check (credit_type = 'error' or error_type is null),
  -- Two fielders cannot share the same slot in the scorebook sequence, or
  -- string_agg(... order by sequence) becomes non-deterministic.
  unique (play_id, sequence)
);

create table public.substitutions (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references public.profiles(id) on delete cascade,
  -- unique (one substitution per event) is kept here; the reference itself is
  -- the composite FK at the bottom of this table.
  event_id      uuid not null unique,
  -- Denormalized, same as plays.game_id, and guarded the same way.
  game_id       uuid not null references public.games(id) on delete cascade,
  team_id       uuid not null references public.teams(id) on delete restrict,
  player_out_id uuid references public.players(id) on delete restrict,
  player_in_id  uuid not null references public.players(id) on delete restrict,
  batting_order smallint check (batting_order is null or batting_order > 0),
  new_position  text check (new_position is null or new_position in
                  ('P','C','1B','2B','3B','SS','LF','CF','RF','DH','EH')),
  -- courtesy_runner does NOT remove the replaced player from the game; lineup
  -- replay must skip it.
  sub_type      text not null check (sub_type in
                  ('pinch_hit','pinch_run','defensive','pitching_change',
                   'courtesy_runner','re_entry')),
  created_at    timestamptz not null default now(),
  -- Cross-game guard: this substitution's event must belong to this
  -- substitution's game.
  foreign key (event_id, game_id)
    references public.game_events (id, game_id) on delete cascade
);

-- The FACT of a pitcher entering and leaving. Pitch counts and rest eligibility
-- are derived in Task 6, not stored here.
create table public.pitching_appearances (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null references public.profiles(id) on delete cascade,
  game_id           uuid not null references public.games(id) on delete cascade,
  team_id           uuid not null references public.teams(id) on delete restrict,
  pitcher_id        uuid not null references public.players(id) on delete restrict,
  entered_event_id  uuid not null references public.game_events(id) on delete cascade,
  exited_event_id   uuid references public.game_events(id) on delete set null,
  entered_in_inning smallint not null check (entered_in_inning > 0),
  created_at        timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['plays','hit_locations','runner_advances','fielding_credits',
                           'substitutions','pitching_appearances']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all using (owner_id = auth.uid()) with check (owner_id = auth.uid())',
      t || '_owner', t);
  end loop;
end $$;

-- DELETE is not included in the grant below for `authenticated`: every table
-- here is either soft-deleted (deleted_at) or append-only (undone_at).
-- lineup_slots (20260918000200_game_setup.sql) is the single exception,
-- since a pre-game lineup correction needs a real delete and nothing
-- cascades from it.
--
-- The primary mechanism is the default-privilege revoke at the top of
-- 20260918000100_identity_rules_org.sql (`alter default privileges for role
-- postgres in schema public revoke delete on tables from authenticated`),
-- which counters Supabase's platform bootstrap default ACL and means every
-- table created from that point on — including all of these — never
-- receives DELETE in the first place, regardless of what this migration's
-- own GRANT statement says.
grant select, insert, update on all tables in schema public to authenticated;

-- Belt-and-braces: half_innings, plays, and friends already never receive
-- DELETE via the default-privilege revoke above. This explicit per-table
-- revoke is redundant defense-in-depth kept (and tested) on purpose,
-- especially for half_innings, since game_events references it with
-- `on delete cascade` through a composite FK and it must never allow DELETE.
revoke delete on public.half_innings,
                public.plays, public.hit_locations, public.runner_advances,
                public.fielding_credits, public.substitutions, public.pitching_appearances
  from authenticated;

create index on public.plays (game_id);
create index on public.plays (plate_appearance_id);
create index on public.runner_advances (play_id);
create index on public.runner_advances (runner_id);
create index on public.fielding_credits (play_id);
create index on public.fielding_credits (player_id);
create index on public.pitching_appearances (game_id, team_id);

-- At most one OPEN appearance per team per game: Task 6's pitcher-resolution
-- view finds the appearance whose entry event precedes a play and whose exit
-- does not, so two simultaneously open appearances for the same team would
-- make that match ambiguous and double-count.
create unique index pitching_appearances_one_active
  on public.pitching_appearances (game_id, team_id)
  where exited_event_id is null;
