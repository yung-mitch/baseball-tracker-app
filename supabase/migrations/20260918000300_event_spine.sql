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
  seq            bigint not null,
  event_type     text not null check (event_type in
                   ('pa_start','pitch','ball_in_play','baserunning',
                    'substitution','pa_end','inning_end','correction')),
  half_inning_id uuid references public.half_innings(id) on delete cascade,
  recorded_at    timestamptz not null default now(),
  -- Undo sets this. Rows are never deleted; every view filters on it.
  undone_at      timestamptz,
  created_by     uuid references public.profiles(id) on delete set null,
  unique (game_id, seq)
);

-- ============================================================
-- plate_appearances
-- ============================================================

create table public.plate_appearances (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null references public.profiles(id) on delete cascade,
  game_id           uuid not null references public.games(id) on delete cascade,
  half_inning_id    uuid not null references public.half_innings(id) on delete cascade,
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
                       'double_play','triple_play','catcher_interference')),
  rbi               smallint not null default 0 check (rbi between 0 and 4),
  is_complete       boolean not null default false,
  created_at        timestamptz not null default now(),
  -- A completed plate appearance must have a result.
  check (not is_complete or result is not null)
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
  created_at           timestamptz not null default now()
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

grant select, insert, update, delete on all tables in schema public to authenticated;

create index on public.game_events (game_id, seq);
create index on public.game_events (half_inning_id);
create index on public.plate_appearances (game_id, batter_id);
create index on public.plate_appearances (game_id, pitcher_id);
create index on public.pitches (plate_appearance_id);
