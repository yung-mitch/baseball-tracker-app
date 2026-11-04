-- ============================================================
-- Simple leagues (v2), app Task 9 fix: games.scorer_team_id is ignored (D-91), so the app no
-- longer sends it. The column stays, but it must never block an edit:
--   * nullable (games_scorer_team_in_game passes on null);
--   * games_default_scorer_team also fires when the teams change: on insert a null scorer
--     becomes the home team; on update a scorer that is no longer home or away becomes the new
--     home team (otherwise changing a scheduled game's teams would fail the CHECK with 23514).
-- ============================================================

alter table public.games alter column scorer_team_id drop not null;

create or replace function public.games_default_scorer_team()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if tg_op = 'INSERT' then
    if new.scorer_team_id is null then
      new.scorer_team_id := new.home_team_id;
    end if;
  elsif new.scorer_team_id is not null
        and new.scorer_team_id not in (new.home_team_id, new.away_team_id) then
    new.scorer_team_id := new.home_team_id;
  end if;
  return new;
end;
$$;

drop trigger games_default_scorer_team on public.games;
create trigger games_default_scorer_team
  before insert or update of home_team_id, away_team_id on public.games
  for each row execute function public.games_default_scorer_team();

revoke all on function public.games_default_scorer_team() from public, anon, authenticated;

comment on column public.games.scorer_team_id is
  'Ignored (D-91): scorers and owners score any game. Filled with the home team, and reset to it when the teams change, only to satisfy games_scorer_team_in_game.';
