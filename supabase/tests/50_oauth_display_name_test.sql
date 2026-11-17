-- ============================================================
-- OAuth display names (20261117000100_oauth_display_name.sql).
--
-- Users (50000000-0000-0000-0000-0000000000NN), each with the metadata a
-- sign-up path sends: 01 email form, 02 Google, 03 GitHub with a name,
-- 04 GitHub without a name, 05 blank values only, 06 an over-long name,
-- 07 no email and no metadata.
-- ============================================================
begin;
select plan(7);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        created_at, updated_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-000000000000', '50000000-0000-0000-0000-000000000001',
   'authenticated', 'authenticated', 'form@example.com', 'x', now(), now(), now(),
   '{"display_name": "  Pat Coach  ", "full_name": "Ignored"}'),
  ('00000000-0000-0000-0000-000000000000', '50000000-0000-0000-0000-000000000002',
   'authenticated', 'authenticated', 'g@example.com', 'x', now(), now(), now(),
   '{"full_name": "Gail Google", "name": "Gail G"}'),
  ('00000000-0000-0000-0000-000000000000', '50000000-0000-0000-0000-000000000003',
   'authenticated', 'authenticated', 'gh@example.com', 'x', now(), now(), now(),
   '{"name": "Hub Person", "user_name": "hubby"}'),
  ('00000000-0000-0000-0000-000000000000', '50000000-0000-0000-0000-000000000004',
   'authenticated', 'authenticated', 'gh2@example.com', 'x', now(), now(), now(),
   '{"name": null, "user_name": "octo-cat"}'),
  ('00000000-0000-0000-0000-000000000000', '50000000-0000-0000-0000-000000000005',
   'authenticated', 'authenticated', 'blank@example.com', 'x', now(), now(), now(),
   '{"display_name": "   ", "full_name": "", "name": " "}'),
  ('00000000-0000-0000-0000-000000000000', '50000000-0000-0000-0000-000000000006',
   'authenticated', 'authenticated', 'long@example.com', 'x', now(), now(), now(),
   jsonb_build_object('full_name', repeat('a', 59) || ' ' || repeat('b', 20))),
  ('00000000-0000-0000-0000-000000000000', '50000000-0000-0000-0000-000000000007',
   'authenticated', 'authenticated', null, 'x', now(), now(), now(), null);

create function pg_temp.name_of(n int) returns text language sql stable as $$
  select display_name from public.profiles
   where id = format('50000000-0000-0000-0000-0000000000%s', lpad(n::text, 2, '0'))::uuid
$$;

select is(pg_temp.name_of(1), 'Pat Coach', 'email sign-up keeps the form name, trimmed');
select is(pg_temp.name_of(2), 'Gail Google', 'Google uses full_name');
select is(pg_temp.name_of(3), 'Hub Person', 'GitHub uses name');
select is(pg_temp.name_of(4), 'octo-cat', 'GitHub without a name uses user_name');
select is(pg_temp.name_of(5), 'blank', 'blank metadata falls back to the email local part');
select is(pg_temp.name_of(6), repeat('a', 59), 'cut to 60 characters, then trimmed');
select is(pg_temp.name_of(7), 'Player', 'no email and no metadata still gives a valid name');

select * from finish();
rollback;
