create table public.games (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null references public.profiles(id) on delete cascade,
  season_id        uuid references public.seasons(id) on delete set null,
  home_team_id     uuid not null references public.teams(id) on delete restrict,
  away_team_id     uuid not null references public.teams(id) on delete restrict,
  scheduled_at     timestamptz,
  venue            text,
  status           text not null default 'scheduled'
                     check (status in ('scheduled','in_progress','final','suspended','forfeited')),
  -- Frozen copy of the ruleset at first pitch. Without this, editing a league's
  -- rules in July would silently rewrite how April's games should have ended.
  ruleset_snapshot jsonb not null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz,
  check (home_team_id <> away_team_id)
);

create table public.half_innings (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null references public.profiles(id) on delete cascade,
  game_id          uuid not null references public.games(id) on delete cascade,
  inning_number    smallint not null check (inning_number > 0),
  half             text not null check (half in ('top','bottom')),
  batting_team_id  uuid not null references public.teams(id) on delete restrict,
  fielding_team_id uuid not null references public.teams(id) on delete restrict,
  created_at       timestamptz not null default now(),
  unique (game_id, inning_number, half),
  check (batting_team_id <> fielding_team_id)
);

-- The STARTING lineup only. The lineup at any later moment is this replayed
-- through public.substitutions (Task 5).
create table public.lineup_slots (
  id                uuid primary key default gen_random_uuid(),
  owner_id          uuid not null references public.profiles(id) on delete cascade,
  game_id           uuid not null references public.games(id) on delete cascade,
  team_id           uuid not null references public.teams(id) on delete restrict,
  -- No upper bound: continuous batting order can exceed 9 slots.
  batting_order     smallint not null check (batting_order > 0),
  player_id         uuid not null references public.players(id) on delete restrict,
  fielding_position text not null check (fielding_position in
                      ('P','C','1B','2B','3B','SS','LF','CF','RF','DH','EH')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (game_id, team_id, batting_order)
);

do $$
declare t text;
begin
  foreach t in array array['games','half_innings','lineup_slots']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all using (owner_id = auth.uid()) with check (owner_id = auth.uid())',
      t || '_owner', t);
  end loop;
end $$;

create trigger games_set_updated_at before update on public.games
  for each row execute function public.set_updated_at();
create trigger lineup_slots_set_updated_at before update on public.lineup_slots
  for each row execute function public.set_updated_at();

-- DELETE is intentionally left out of this grant (see the policy note in
-- 20260918000400_play_resolution.sql). Every table created from this point
-- on already never receives DELETE, because of the default-privilege revoke
-- at the top of 20260918000100_identity_rules_org.sql. lineup_slots is the
-- one deliberate exception, granted individually below. half_innings gets an
-- additional explicit belt-and-braces `revoke delete` in
-- 20260918000400_play_resolution.sql (it must never allow DELETE —
-- game_events references it with `on delete cascade` through a composite FK)
-- even though the default-privilege revoke already covers it.
grant select, insert, update on all tables in schema public to authenticated;

-- Pre-game setup correction: shortening a batting order needs a real delete, and
-- lineup_slots has no deleted_at and nothing cascades from it. This runs after
-- the default-privilege revoke above, so it is what actually makes DELETE
-- possible again for this one table.
grant delete on public.lineup_slots to authenticated;

create index on public.games (season_id);
create index on public.half_innings (game_id);
create index on public.lineup_slots (game_id, team_id);

-- ============================================================
-- KNOWN GAP, DOCUMENTED NOT FIXED: team columns on game-scoped tables FK to
-- public.teams GENERICALLY. Nothing ties them to the home_team_id/away_team_id
-- of the game they belong to, so a row may legally name a team that never
-- played in that game.
--
-- This is not cosmetic. v_play_pitcher (20260918000500_stats_views.sql)
-- resolves the pitcher for a play by matching
--   pitching_appearances.team_id = half_innings.fielding_team_id
-- so a half inning whose fielding_team_id names a team that never played
-- matches no appearance, and EVERY pitching statistic for that half inning —
-- outs_recorded, ip, r, er, era, whip — silently vanishes. No error, no row,
-- just a box score quietly missing an inning.
--
-- Closing it properly needs a composite (id, home_team_id, away_team_id) key
-- on games plus a two-branch check, which no single FK expresses. Until then,
-- the application layer is what keeps these honest.
-- ============================================================
comment on column public.half_innings.batting_team_id is
  'FKs public.teams generically: NOT constrained to this game''s home/away teams. A team that never played this game is accepted here.';
comment on column public.half_innings.fielding_team_id is
  'FKs public.teams generically: NOT constrained to this game''s home/away teams. v_play_pitcher matches pitching_appearances.team_id against this column, so a fielding_team_id naming a team that never played makes every pitching stat for this half inning disappear silently.';
comment on column public.lineup_slots.team_id is
  'FKs public.teams generically: NOT constrained to this game''s home/away teams. A lineup may legally be recorded for a team that never played this game.';
