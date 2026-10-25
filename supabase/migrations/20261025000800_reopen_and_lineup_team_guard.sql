-- ============================================================
-- Phase 3, Task 8 (fix round 1): reopening a final game takes its game_end
-- back, and a game's teams cannot change while it has lineups.
-- Tests: supabase/tests/22_reopen_lineup_guard_test.sql.
--
-- 1. games_reopen_undo_game_end (AFTER UPDATE OF status on games).
--    League staff reopen a game ended by mistake with a plain status update,
--    final -> in_progress (games_update_guard allows it to staff only; there
--    is no reopen RPC). Until now the game_end event that end_game wrote stayed
--    live, so the first Undo after a reopen silently took back that game_end
--    and nothing visible changed. Now the same update stamps the latest live
--    game_end of the game with undone_at = now(), the same marker Undo uses,
--    in the same transaction. game_events_append_only lets undone_at (and only
--    undone_at) change, so the log stays append-only. AFTER, so it runs only
--    once games_update_guard has accepted the move. security definer, so the
--    stamp does not depend on the caller's game_events policies (only someone
--    the guard let reopen the game gets here). Applies to every writer, the
--    service role included: whoever reopens a game, its log agrees.
--
-- 2. games_team_change_guard (AFTER UPDATE OF home_team_id, away_team_id).
--    A game's home or away team cannot change while lineup_slots exist for it
--    (55000, "game … has lineups; clear them before changing its teams"). The
--    lineup triggers check a slot's team only when the slot is written, so
--    changing the teams afterwards would leave slots for a team that no longer
--    plays. Writing the same team again is not a change. Applies to every
--    writer, the service role included. The app matches the word "lineups" in
--    the message (scheduleErrorMessage); the text is pinned by pgTAP.
--    AFTER, not BEFORE: an AFTER row trigger runs once the row has passed the
--    update policy's WITH CHECK and games_update_guard, so a caller who may not
--    make the change at all still gets their 42501 rather than this 55000.
--    Raising here rolls the update back all the same.
--
-- Both functions pin search_path; EXECUTE is revoked from everyone (trigger
-- functions need no EXECUTE to fire).
-- ============================================================

create function public.games_reopen_undo_game_end()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  update public.game_events
     set undone_at = now()
   where id = (select e.id
                 from public.game_events e
                where e.game_id = new.id
                  and e.event_type = 'game_end'
                  and e.undone_at is null
                order by e.seq desc
                limit 1);
  return null;
end;
$$;

create trigger games_reopen_undo_game_end
  after update of status on public.games
  for each row
  when (old.status = 'final' and new.status = 'in_progress')
  execute function public.games_reopen_undo_game_end();

create function public.games_team_change_guard()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
begin
  if (new.home_team_id is distinct from old.home_team_id
      or new.away_team_id is distinct from old.away_team_id)
     and exists (select 1 from public.lineup_slots s where s.game_id = new.id)
  then
    raise exception 'game % has lineups; clear them before changing its teams', new.id
      using errcode = '55000';
  end if;
  return null;
end;
$$;

create trigger games_team_change_guard
  after update of home_team_id, away_team_id on public.games
  for each row execute function public.games_team_change_guard();

revoke all on function public.games_reopen_undo_game_end(),
                       public.games_team_change_guard()
  from public, anon, authenticated;
