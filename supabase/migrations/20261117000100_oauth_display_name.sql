-- ============================================================
-- Display names for Google / GitHub sign-ups.
--
-- handle_new_user (20260918000100) copies raw_user_meta_data->>'display_name',
-- which only the app's email sign-up form sends. An OAuth sign-up instead
-- carries the provider's profile: Google sends `full_name` and `name`, GitHub
-- sends `name` (often empty) and `user_name` (the login). Without this change
-- those users would be named after their email's local part.
--
-- The first non-blank of display_name, full_name, name, user_name, then the
-- email's local part, trimmed and cut to 60 characters: the same 1-60 rule
-- profiles_display_name_guard enforces on user edits (that guard skips this
-- INSERT because auth.uid() is null inside GoTrue's transaction). If even the
-- email is missing, 'Player' keeps the profile valid.
--
-- Everything else is unchanged: security definer, pinned search_path, `on
-- conflict (id) do nothing`, and no EXECUTE for API roles.
-- ============================================================

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_ws   constant text := E' \t\n\u000b\f\r                 　﻿';
  v_meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_name text;
begin
  v_name := coalesce(
    nullif(btrim(v_meta->>'display_name', v_ws), ''),
    nullif(btrim(v_meta->>'full_name', v_ws), ''),
    nullif(btrim(v_meta->>'name', v_ws), ''),
    nullif(btrim(v_meta->>'user_name', v_ws), ''),
    nullif(btrim(split_part(new.email, '@', 1), v_ws), ''),
    'Player'
  );
  v_name := btrim(left(v_name, 60), v_ws);

  insert into public.profiles (id, display_name)
  values (new.id, v_name)
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke all on function public.handle_new_user() from public, anon, authenticated;
