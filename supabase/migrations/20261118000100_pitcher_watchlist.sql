-- ============================================================
-- Pitcher watchlist (D-142): each member stars the players they want to
-- follow on the pitcher availability screen. Private to the member who
-- starred them; saved per league, so it follows them across devices.
-- ============================================================

create table public.pitcher_watchlist (
  user_id    uuid not null default auth.uid() references auth.users(id) on delete cascade,
  league_id  uuid not null references public.leagues(id) on delete cascade,
  player_id  uuid not null references public.players(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, league_id, player_id)
);

create index pitcher_watchlist_league_idx on public.pitcher_watchlist (league_id);

alter table public.pitcher_watchlist enable row level security;

-- Only your own stars, and only in a league you belong to, of that league's players.
create policy pitcher_watchlist_select on public.pitcher_watchlist
  for select to authenticated
  using (user_id = (select auth.uid()) and league_id in (select private.member_league_ids()));

create policy pitcher_watchlist_insert on public.pitcher_watchlist
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and league_id in (select private.member_league_ids())
    and exists (select 1 from public.players p where p.id = player_id and p.league_id = pitcher_watchlist.league_id)
  );

create policy pitcher_watchlist_delete on public.pitcher_watchlist
  for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on table public.pitcher_watchlist from public, anon, authenticated;
grant select, insert, delete on table public.pitcher_watchlist to authenticated;
