-- ============================================================
-- Cross-game reference guard: a half_inning's (id, game_id) pair must be
-- addressable as a unit so child tables can be FK'd to "this half_inning,
-- and it must belong to this game" rather than just "this half_inning".
-- ============================================================

alter table public.half_innings
  add constraint half_innings_id_game_unique unique (id, game_id);

-- ============================================================
-- game_events: the append-only spine.
-- Holds only identity and ordering; specifics live in typed tables
-- that join 1:1 or 1:N on event_id.
-- ============================================================

create table public.game_events (
  id             uuid primary key default gen_random_uuid(),
  owner_id       uuid not null references public.profiles(id) on delete cascade,
  game_id        uuid not null references public.games(id) on delete cascade,
  -- Monotonic per game, assigned by the client so offline devices can append.
  seq            bigint not null check (seq > 0),
  event_type     text not null check (event_type in
                   ('game_start','pa_start','pitch','ball_in_play','baserunning',
                    'substitution','pa_end','inning_end','game_end','correction')),
  half_inning_id uuid,
  recorded_at    timestamptz not null default now(),
  -- Undo sets this. Rows are never deleted; every view filters on it.
  undone_at      timestamptz,
  created_by     uuid references public.profiles(id) on delete set null,
  -- What a 'correction' event corrects. Self-FK.
  corrects_event_id uuid references public.game_events(id),
  unique (game_id, seq),
  -- Cross-game guard: this event's half_inning must belong to this event's game.
  foreign key (half_inning_id, game_id)
    references public.half_innings (id, game_id) on delete cascade
);

-- ============================================================
-- plate_appearances
-- ============================================================

create table public.plate_appearances (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null references public.profiles(id) on delete cascade,
  game_id           uuid not null references public.games(id) on delete cascade,
  half_inning_id    uuid not null,
  start_event_id    uuid not null references public.game_events(id) on delete cascade,
  result_event_id   uuid references public.game_events(id) on delete set null,
  batter_id         uuid not null references public.players(id) on delete restrict,
  pitcher_id        uuid not null references public.players(id) on delete restrict,
  batting_order     smallint not null check (batting_order > 0),
  pa_number_in_game smallint not null check (pa_number_in_game > 0),
  result            text check (result is null or result in
                      ('single','double','triple','home_run',
                       'walk','intentional_walk','hbp',
                       'strikeout_swinging','strikeout_looking',
                       'groundout','flyout','lineout','popout',
                       'sac_fly','sac_bunt','fielders_choice','reached_on_error',
                       'double_play','triple_play','catcher_interference',
                       'strikeout_dropped_third','inning_ended')),
  rbi               smallint not null default 0 check (rbi between 0 and 4),
  is_complete       boolean not null default false,
  created_at        timestamptz not null default now(),
  -- A completed plate appearance must have a result.
  check (not is_complete or result is not null),
  -- Two PAs must not claim the same opening or closing event.
  unique (start_event_id),
  unique (result_event_id),
  -- Cross-game guard: this PA's half_inning must belong to this PA's game.
  foreign key (half_inning_id, game_id)
    references public.half_innings (id, game_id) on delete cascade
);

-- ============================================================
-- pitches
-- ============================================================

create table public.pitches (
  id                   uuid primary key default gen_random_uuid(),
  owner_id             uuid not null references public.profiles(id) on delete cascade,
  event_id             uuid not null unique references public.game_events(id) on delete cascade,
  plate_appearance_id  uuid not null references public.plate_appearances(id) on delete cascade,
  pitch_number         smallint not null check (pitch_number > 0),
  outcome              text not null check (outcome in
                         ('ball','called_strike','swinging_strike','foul','foul_tip',
                          'in_play','hit_by_pitch')),
  -- Normalized to the strike zone: 0..1 inside it, outside that range is off the
  -- plate. Height-independent, so heat maps render identically for any batter.
  zone_x               numeric(5,3),
  zone_y               numeric(5,3),
  -- Count snapshot at release. Denormalized so "every 3-2 pitch" is a filter,
  -- not a running aggregate over the whole log.
  balls_before         smallint not null check (balls_before between 0 and 3),
  strikes_before       smallint not null check (strikes_before between 0 and 2),
  created_at           timestamptz not null default now(),
  -- A PA must not contain two "pitch 1" rows.
  unique (plate_appearance_id, pitch_number)
);

do $$
declare t text;
begin
  foreach t in array array['game_events','plate_appearances','pitches']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all using (owner_id = auth.uid()) with check (owner_id = auth.uid())',
      t || '_owner', t);
  end loop;
end $$;

-- game_events is append-only: history must never be deleted, only undone via
-- undone_at. plate_appearances/pitches cascade off game_events, so if
-- game_events could still be deleted, deleting one pa_start row would
-- destroy the whole PA and every pitch in it. DELETE is intentionally left
-- out of the grant below (see the policy note in
-- 20260918000400_play_resolution.sql).
grant select, insert, update on all tables in schema public to authenticated;

-- Belt-and-braces: 20260918000100_identity_rules_org.sql already revokes
-- DELETE at the default-privilege level, so these tables never receive it in
-- the first place. This explicit per-table revoke is redundant defense-in-depth
-- kept (and tested) on purpose for these audit-critical tables specifically,
-- not the primary mechanism.
revoke delete on public.game_events, public.plate_appearances, public.pitches from authenticated;

-- Append-only guard: once written, a game_events row may only have its
-- undone_at column changed. Undo is a soft marker, never a rewrite.
create or replace function public.game_events_append_only()
returns trigger language plpgsql as $$
begin
  if new.id is distinct from old.id
     or new.owner_id is distinct from old.owner_id
     or new.game_id is distinct from old.game_id
     or new.seq is distinct from old.seq
     or new.event_type is distinct from old.event_type
     or new.half_inning_id is distinct from old.half_inning_id
     or new.recorded_at is distinct from old.recorded_at
     or new.created_by is distinct from old.created_by
     or new.corrects_event_id is distinct from old.corrects_event_id
  then
    raise exception 'game_events is append-only; only undone_at may be modified'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger game_events_append_only_guard
  before update on public.game_events
  for each row execute function public.game_events_append_only();

create index on public.game_events (half_inning_id);
create index on public.plate_appearances (game_id, batter_id);
create index on public.plate_appearances (game_id, pitcher_id);
create index on public.pitches (plate_appearance_id);
