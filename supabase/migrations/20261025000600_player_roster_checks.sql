-- ============================================================
-- Phase 3, Task 6: the player and roster entry editors' checks, enforced on
-- public.players and public.roster_entries.
-- Tests: supabase/tests/20_players_rosters_test.sql.
--
-- League staff and managers write players (RLS players_insert/update) and
-- roster entries (roster_entries_insert/update) directly. Until now players
-- checked only bats and throws, and roster_entries only primary_position
-- (roster_entries_primary_position_check: null or one of P, C, 1B, 2B, 3B,
-- SS, LF, CF, RF, DH, EH, the app's POSITIONS, kept as it is). The app's
-- validatePlayerInput and validateRosterEntry (src/lib/roster.ts) run the same
-- rules first; these CHECKs (23514) make them true for every writer, the
-- service role and transfer_player included:
--
--   players
--   * players_first_name_length: first_name is 1 to 40 characters after
--     trimming spaces, tabs and line breaks.
--   * players_last_name_length: last_name, the same.
--   char_length counts code points; validatePlayerInput counts the same way
--   ([...name].length), not in UTF-16 units. The trims differ: btrim here
--   strips only spaces, tabs and line breaks, String.trim in the app strips
--   any Unicode white space. The app saves the trimmed name, so for its writes
--   the two counts agree; another writer's name padded with, say, a
--   no-break space is counted with that padding here.
--
--   roster_entries
--   * roster_entries_jersey_number_format: jersey_number is null or 1 to 3
--     digits. It stays text, so "00" and "0" are different numbers. The app
--     stores a blank as null, so '' is refused rather than stored, and so is
--     a number with spaces around it (the app trims first).
--
-- No rights change here: who may write is still RLS, roster_entries_no_poach
-- and archived_season_guard. Adding a CHECK validates every existing row, so
-- the migration fails on a row that would not pass (the seed runs afterwards
-- and passes too).
-- ============================================================

alter table public.players
  add constraint players_first_name_length check (
    char_length(btrim(first_name, E' \t\r\n')) between 1 and 40),
  add constraint players_last_name_length check (
    char_length(btrim(last_name, E' \t\r\n')) between 1 and 40);

alter table public.roster_entries
  add constraint roster_entries_jersey_number_format check (
    jersey_number is null or jersey_number ~ '^[0-9]{1,3}$');
