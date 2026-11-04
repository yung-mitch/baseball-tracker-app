-- Local development seed: runs on `npx supabase db reset` (never in production).
--
-- INTERIM STUB (simple leagues v2, Task 1): the logins and one league made
-- through the new model, enough for `db reset` and the pgTAP suite. Task 6
-- replaces it with the full v2 seed (a single-team league and a multi-team
-- league, scored games).
--
--   Springfield Majors, created by owner@ with create_league: the Tigers and
--   the Hawks, no games.
--
-- Every login uses the password:  devtest123   (local test-only accounts)
--
--   Login                     Role
--   ------------------------  ---------------------------------------------
--   super@example.test        super admin (profiles.is_super_admin)
--   owner@example.test        original owner of Springfield Majors
--   scorer@example.test       scorer of Springfield Majors (my team: Tigers)
--   viewer@example.test       viewer of Springfield Majors
--   dev-test1@example.test    no memberships (for onboarding tests)
--   dev-test2@example.test    no memberships
--   dev-test3@example.test    no memberships
--
-- public.profiles rows are created by the on_auth_user_created trigger. The
-- league and memberships go through the RPCs, acting as the persona
-- (request.jwt.claims, what auth.uid() reads). supabase/tests/39_seed_shape_test.sql
-- checks the result.

-- Creates one confirmed email/password user and returns its id.
create function pg_temp.seed_user(p_email text, p_display_name text)
returns uuid
language plpgsql as $$
declare
  uid uuid := gen_random_uuid();
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated', p_email,
    crypt('devtest123', gen_salt('bf')),
    now(), '{"provider":"email","providers":["email"]}',
    jsonb_build_object('display_name', p_display_name),
    now(), now(),
    '', '', '', ''
  );

  insert into auth.identities (
    id, user_id, provider_id, provider, identity_data,
    last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), uid, uid::text, 'email',
    jsonb_build_object('sub', uid::text, 'email', p_email, 'email_verified', true),
    now(), now(), now()
  );

  return uid;
end;
$$;

-- Acts as a seed login (null clears it).
create function pg_temp.seed_as(p_uid uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when p_uid is null then ''
         else jsonb_build_object('sub', p_uid, 'role', 'authenticated')::text end, false);
end;
$$;

do $$
declare
  v_super  uuid;
  v_owner  uuid;
  v_scorer uuid;
  v_viewer uuid;
  v_league uuid;
  v_tigers uuid;
begin
  v_super := pg_temp.seed_user('super@example.test', 'Super Admin');
  update public.profiles set is_super_admin = true where id = v_super;

  v_owner  := pg_temp.seed_user('owner@example.test', 'Olive Owner');
  v_scorer := pg_temp.seed_user('scorer@example.test', 'Sam Scorer');
  v_viewer := pg_temp.seed_user('viewer@example.test', 'Val Viewer');
  perform pg_temp.seed_user('dev-test1@example.test', 'dev-test1');
  perform pg_temp.seed_user('dev-test2@example.test', 'dev-test2');
  perform pg_temp.seed_user('dev-test3@example.test', 'dev-test3');

  perform pg_temp.seed_as(v_owner);
  v_league := public.create_league('Springfield Majors', 'America/New_York');
  perform public.set_league_role(v_league, v_scorer, 'scorer');
  perform public.set_league_role(v_league, v_viewer, 'viewer');

  insert into public.teams (league_id, name, short_name, abbreviation)
  values (v_league, 'Tigers', 'Tigers', 'TIG')
  returning id into v_tigers;
  insert into public.teams (league_id, name, short_name, abbreviation)
  values (v_league, 'Hawks', 'Hawks', 'HAW');

  perform pg_temp.seed_as(v_scorer);
  perform public.set_my_team(v_league, v_tigers);

  perform pg_temp.seed_as(null);
end $$;
