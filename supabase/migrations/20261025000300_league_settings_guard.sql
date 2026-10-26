-- ============================================================
-- Phase 3, Task 3 fix: validate league settings on every write.
-- Tests: supabase/tests/17_league_settings_guard_test.sql.
--
-- League staff edit a league's name and time zone with a direct UPDATE of
-- public.leagues (RLS leagues_update); leagues are created by create_league,
-- whose own checks were only "name not blank" and "zone is known".
-- leagues_settings_guard gives every path one rule:
--
--   * timezone must exactly match a pg_timezone_names name (the rule
--     create_league uses). Case variants ("europe/london") and POSIX offsets
--     ("+05:00", which Postgres reads as UTC-5 while Intl reads it as UTC+5)
--     are refused. 22023 'unknown timezone: <zone>', the same text as
--     create_league, so the app's existing mapping applies.
--   * name is trimmed of spaces, tabs and line breaks (as
--     profiles_display_name_guard does) and must then be 1 to 100 characters
--     (the app's validateLeagueName). 22023.
--
-- On INSERT both are always checked, so create_league (and any direct insert,
-- for example by the service role) gets the 100-character limit too. On UPDATE
-- only a column that changed is checked, so a legacy row can still be edited
-- in other ways. Applies to every role, the service role included: it is a
-- rule about the data, like archived_season_guard. Not security definer:
-- pg_timezone_names is readable by everyone.
-- ============================================================
create function public.leagues_settings_guard()
returns trigger language plpgsql
set search_path = public, pg_temp as $$
begin
  if (tg_op = 'INSERT' or new.timezone is distinct from old.timezone)
     and (new.timezone is null
          or not exists (select 1 from pg_timezone_names where name = new.timezone))
  then
    raise exception 'unknown timezone: %', new.timezone using errcode = '22023';
  end if;
  if tg_op = 'INSERT' or new.name is distinct from old.name then
    new.name := btrim(new.name, E' \t\r\n');
    if new.name is null or char_length(new.name) not between 1 and 100 then
      raise exception 'league name must be 1 to 100 characters' using errcode = '22023';
    end if;
  end if;
  return new;
end;
$$;

-- service_role keeps EXECUTE through Supabase's default privileges; a trigger
-- function cannot be called directly, so that is harmless.
revoke all on function public.leagues_settings_guard() from public, anon, authenticated;

create trigger leagues_settings_guard
  before insert or update of name, timezone on public.leagues
  for each row
  execute function public.leagues_settings_guard();
