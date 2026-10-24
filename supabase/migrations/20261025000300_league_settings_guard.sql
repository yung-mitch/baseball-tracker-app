-- ============================================================
-- Phase 3, Task 3 fix: validate league settings on update.
-- Tests: supabase/tests/17_league_settings_guard_test.sql.
--
-- League staff edit a league's name and time zone with a direct UPDATE of
-- public.leagues (RLS leagues_update). create_league checks both on insert,
-- but nothing checked them on update. leagues_settings_guard closes that:
--
--   * timezone, when it changes, must exactly match a pg_timezone_names name
--     (the rule create_league uses). Case variants ("europe/london") and
--     POSIX offsets ("+05:00", which Postgres reads as UTC-5 while Intl reads
--     it as UTC+5) are refused. 22023 'unknown timezone: <zone>', the same
--     text create_league raises, so the app's existing mapping applies.
--   * name, when it changes, must be 1 to 100 characters after trimming
--     (the app's validateLeagueName). 22023.
--
-- Unchanged columns are not re-checked, so a legacy row can still be edited
-- in other ways. Applies to every role, the service role included: it is a
-- rule about the data, like archived_season_guard. Not security definer:
-- pg_timezone_names is readable by everyone.
-- ============================================================
create function public.leagues_settings_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if new.timezone is distinct from old.timezone
     and (new.timezone is null
          or not exists (select 1 from pg_timezone_names where name = new.timezone))
  then
    raise exception 'unknown timezone: %', new.timezone using errcode = '22023';
  end if;
  if new.name is distinct from old.name
     and (new.name is null or char_length(btrim(new.name)) not between 1 and 100)
  then
    raise exception 'league name must be 1 to 100 characters' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.leagues_settings_guard() from public, anon, authenticated;

create trigger leagues_settings_guard
  before update of name, timezone on public.leagues
  for each row
  execute function public.leagues_settings_guard();
