-- ============================================================
-- Phase 3, Task 8: the schedule form's venue check, enforced on public.games.
-- Tests: supabase/tests/21_game_schedule_test.sql.
--
-- League staff schedule and edit games with direct writes (RLS games_insert:
-- league staff; games_update: whoever can score the game, narrowed by
-- games_update_guard so that only league staff may change anything but the
-- status). Until now games.venue was unchecked text. The app's
-- validateScheduleInput (src/lib/schedule.ts) runs the same rule first; this
-- CHECK (23514) makes it true for every writer, the service role included:
--
--   * games_venue_length: venue is null or 1 to 80 characters after trimming
--     spaces, tabs and line breaks. The app stores a blank venue as null, so
--     '' and a venue of spaces are refused rather than stored, as for the
--     teams' and coaching staff's optional fields (20261025000500).
--
-- char_length counts code points, as validateScheduleInput does
-- ([...venue].length). No rights change here. Adding a CHECK validates every
-- existing row, so the migration fails on a row that would not pass (the seed
-- runs afterwards and passes too).
-- ============================================================

alter table public.games
  add constraint games_venue_length check (
    venue is null or char_length(btrim(venue, E' \t\r\n')) between 1 and 80);
