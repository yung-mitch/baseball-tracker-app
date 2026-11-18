-- ============================================================
-- Email invites (20261118000200_email_invites.sql, D-143).
--
-- Users (52000000-0000-0000-0000-0000000000NN): 01 owner of league L, 02 viewer
-- of L, 03 invitee (pat@example.com, confirmed), 04 someone else (sam@example.com,
-- confirmed), 05 invitee with an unconfirmed email (una@example.com).
-- League L (52a...01).
-- ============================================================
begin;
select plan(17);

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at)
values
  ('00000000-0000-0000-0000-000000000000', '52000000-0000-0000-0000-000000000001', 'authenticated', 'authenticated', 'own@example.com', 'x', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '52000000-0000-0000-0000-000000000002', 'authenticated', 'authenticated', 'view@example.com', 'x', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '52000000-0000-0000-0000-000000000003', 'authenticated', 'authenticated', 'Pat@Example.com', 'x', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '52000000-0000-0000-0000-000000000004', 'authenticated', 'authenticated', 'sam@example.com', 'x', now(), now(), now()),
  ('00000000-0000-0000-0000-000000000000', '52000000-0000-0000-0000-000000000005', 'authenticated', 'authenticated', 'una@example.com', 'x', null, now(), now());

insert into public.leagues (id, name, timezone) values
  ('52a00000-0000-0000-0000-000000000001', 'Email League', 'UTC');
insert into public.league_memberships (league_id, user_id, role) values
  ('52a00000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001', 'owner'),
  ('52a00000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000002', 'viewer')
on conflict (league_id, user_id) do update set role = excluded.role;

-- The codes are random: once made, they are kept in settings (read as any role).
create function pg_temp.code_for(p_email text) returns text language sql stable as $$
  select current_setting('test.code_' || replace(replace(p_email, '@', '_'), '.', '_'), true)
$$;
create function pg_temp.keep_codes() returns void language plpgsql as $$
begin
  perform set_config('test.code_' || replace(replace(email, '@', '_'), '.', '_'), code, true)
     from public.invites where email is not null;
end;
$$;

set local role authenticated;
set local request.jwt.claims = '{"sub":"52000000-0000-0000-0000-000000000001","role":"authenticated"}';

select is(
  (select count(*)::int from public.create_email_invites(
     '52a00000-0000-0000-0000-000000000001', 'scorer',
     array[' PAT@example.com ', 'pat@example.com', 'sam@example.com', 'una@example.com', ''])),
  3, 'one invite per distinct address, trimmed and lower-cased, blanks dropped');
select is(
  (select array_agg(distinct max_uses) from public.invites where league_id = '52a00000-0000-0000-0000-000000000001'),
  array[1], 'email invites are single use');
select is((select count(*)::int from public.v_invites where email = 'pat@example.com'), 1,
  'v_invites shows the address');

select throws_ok(
  $$select * from public.create_email_invites('52a00000-0000-0000-0000-000000000001', 'viewer', array['not-an-email'])$$,
  '22023', null, 'a bad address is refused');
select throws_ok(
  $$select * from public.create_email_invites('52a00000-0000-0000-0000-000000000001', 'viewer', array[]::text[])$$,
  '22023', null, 'no address is refused');
select throws_ok(
  $$select * from public.create_email_invites('52a00000-0000-0000-0000-000000000001', 'viewer',
      array(select format('p%s@example.com', n) from generate_series(1, 21) n))$$,
  '22023', null, 'more than 20 addresses at a time are refused');
select throws_ok(
  $$update public.invites set max_uses = 2 where email = 'pat@example.com'$$,
  '42501', null, 'nobody edits invites directly');

reset role;
select pg_temp.keep_codes();
set local role authenticated;

-- The ladder still applies: a viewer cannot email a scorer invite.
set local request.jwt.claims = '{"sub":"52000000-0000-0000-0000-000000000002","role":"authenticated"}';
select throws_ok(
  $$select * from public.create_email_invites('52a00000-0000-0000-0000-000000000001', 'scorer', array['x@example.com'])$$,
  '42501', null, 'a viewer cannot email a scorer invite');
select is(
  (select count(*)::int from public.create_email_invites('52a00000-0000-0000-0000-000000000001', 'viewer', array['x@example.com'])),
  1, 'a viewer emails a viewer invite');

-- The preview, signed out.
reset role;
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
select is(public.invite_preview(pg_temp.code_for('pat@example.com')),
  '{"league_name": "Email League", "role": "scorer", "for_email": true}'::jsonb,
  'the preview names the league and role, not the address');
select is(public.invite_preview('NOPE2222'), null, 'an unknown code previews as nothing');
select throws_ok($$select public.redeem_invite('NOPE2222')$$, '42501', null, 'signed out cannot redeem');

-- Redeeming.
reset role;
set local role authenticated;
set local request.jwt.claims = '{"sub":"52000000-0000-0000-0000-000000000004","role":"authenticated"}';
select throws_ok(format($$select public.redeem_invite(%L)$$, pg_temp.code_for('pat@example.com')),
  '22023', 'this invite is for a different email address', 'someone else cannot use Pat''s invite');

set local request.jwt.claims = '{"sub":"52000000-0000-0000-0000-000000000005","role":"authenticated"}';
select throws_ok(format($$select public.redeem_invite(%L)$$, pg_temp.code_for('una@example.com')),
  '22023', 'this invite is for a different email address', 'an unconfirmed email cannot redeem');

set local request.jwt.claims = '{"sub":"52000000-0000-0000-0000-000000000003","role":"authenticated"}';
select is(public.redeem_invite(pg_temp.code_for('pat@example.com')) ->> 'role', 'scorer',
  'Pat redeems their invite (email matched ignoring case)');
select is(
  (select role from public.league_memberships
    where league_id = '52a00000-0000-0000-0000-000000000001' and user_id = '52000000-0000-0000-0000-000000000003'),
  'scorer', 'Pat is now a scorer');

reset role;
select is(public.invite_preview(pg_temp.code_for('pat@example.com')), null, 'a used invite previews as nothing');

select * from finish();
rollback;
