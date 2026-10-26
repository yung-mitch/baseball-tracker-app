-- ============================================================
-- Phase 3, Task 5: the team editor's and the coaching staff editor's checks,
-- enforced on public.teams and public.team_staff.
-- Tests: supabase/tests/19_team_details_test.sql.
--
-- The team's manager and league staff edit a team (RLS teams_update) and its
-- coaching staff (team_staff_insert/update, private.is_team_manager) with
-- direct writes. Until now teams checked only the abbreviation's length (1 to
-- 4) and the #RRGGBB colours, and team_staff only that name is not null. The
-- app's validateTeamInput and validateStaffInput (src/lib/team.ts) run the same
-- rules first; these CHECKs (23514) make them true for every writer, the
-- service role included:
--
--   teams
--   * teams_name_length: name is 1 to 60 characters after trimming spaces,
--     tabs and line breaks.
--   * teams_short_name_length: short_name is null or 1 to 8 characters after
--     trimming (the New team form's limit). The app stores a blank as null.
--   * teams_abbreviation_format: abbreviation is null or 1 to 4 of A-Z and
--     0-9. The app stores it uppercased, so a lowercase one is refused rather
--     than folded. The old length check stays; this one is stricter.
--
--   team_staff
--   * team_staff_name_length: name is 1 to 80 characters after trimming.
--   * team_staff_title_length: title is null or 1 to 60 after trimming.
--   * team_staff_email_format: email is null or a plain address (no spaces,
--     one @, a dot in the domain) of at most 254 characters.
--   * team_staff_phone_format: phone is null or 1 to 30 of digits, spaces and
--     + ( ) . -, with at least one digit.
--
-- The app sends blank optional fields as null, so '' is refused rather than
-- stored. CHECKs, unlike a trimming trigger, leave the stored value alone; the
-- app trims before writing. Adding a CHECK validates every existing row, so
-- the migration fails on a row that would not pass (the seed runs afterwards
-- and passes too).
-- ============================================================

alter table public.teams
  add constraint teams_name_length check (
    char_length(btrim(name, E' \t\r\n')) between 1 and 60),
  add constraint teams_short_name_length check (
    short_name is null or char_length(btrim(short_name, E' \t\r\n')) between 1 and 8),
  add constraint teams_abbreviation_format check (
    abbreviation is null or abbreviation ~ '^[A-Z0-9]{1,4}$');

alter table public.team_staff
  add constraint team_staff_name_length check (
    char_length(btrim(name, E' \t\r\n')) between 1 and 80),
  add constraint team_staff_title_length check (
    title is null or char_length(btrim(title, E' \t\r\n')) between 1 and 60),
  add constraint team_staff_email_format check (
    email is null or (char_length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  add constraint team_staff_phone_format check (
    phone is null or (phone ~ '^[0-9+(). -]{1,30}$' and phone ~ '[0-9]'));
