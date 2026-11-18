-- ============================================================
-- Email invites and join links (D-143).
--
-- An invite may now be bound to one email address (invites.email). Such an
-- invite is single use and only an account whose confirmed email matches can
-- redeem it, so a forwarded email is useless to anyone else. Code invites
-- (email null) work as before.
--
--   create_email_invites(league, role, emails[], expires_in)
--       one email-bound, single-use invite per address (1 to 20 addresses,
--       trimmed, lower-cased, duplicates dropped). Same ladder, expiry and
--       20-open-invite cap as create_invite, which it calls for each one.
--       The send-invite-emails Edge Function calls it as the signed-in
--       caller, then emails each link.
--   redeem_invite(code)
--       also refuses (22023) an email-bound invite for any other account, or
--       for an account whose email is not confirmed.
--   invite_preview(code)
--       what an open invite is for (league name and role), for the join page
--       before sign-in. Callable by anon. Says nothing about a code that is
--       unknown, revoked, expired or used up, and never returns the email.
--   v_invites gains the email column.
-- ============================================================

alter table public.invites add column email text;
alter table public.invites add constraint invites_email_shape check (
  email is null
  or (email = lower(btrim(email)) and length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')
);
alter table public.invites add constraint invites_email_single_use check (email is null or max_uses = 1);
comment on column public.invites.email is
  'When set, only the account with this (confirmed) email may redeem the invite. Lower case. D-143.';

-- ------------------------------------------------------------
-- create_email_invites
-- ------------------------------------------------------------
create function public.create_email_invites(
  p_league     uuid,
  p_role       text,
  p_emails     text[],
  p_expires_in interval default '14 days')
returns table (id uuid, code text, email text)
language plpgsql security definer
set search_path = public, pg_temp as $$
#variable_conflict use_column
declare
  v_emails text[];
  v_email  text;
  v_id     uuid;
  v_code   text;
begin
  if auth.uid() is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;
  select coalesce(array_agg(distinct e), '{}') into v_emails
    from (select lower(btrim(x)) as e from unnest(coalesce(p_emails, '{}')) as x) s
   where e <> '';
  if cardinality(v_emails) = 0 then
    raise exception 'enter at least one email address' using errcode = '22023';
  end if;
  if cardinality(v_emails) > 20 then
    raise exception 'at most 20 email addresses at a time' using errcode = '22023';
  end if;
  foreach v_email in array v_emails loop
    if length(v_email) > 254 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
      raise exception '% is not an email address', v_email using errcode = '22023';
    end if;
  end loop;

  -- create_invite checks the role, the league, the ladder and the open-invite cap.
  foreach v_email in array v_emails loop
    select c.id, c.code into v_id, v_code
      from public.create_invite(p_league, p_role, 1, p_expires_in) c;
    update public.invites i set email = v_email where i.id = v_id;
    id := v_id;
    code := v_code;
    email := v_email;
    return next;
  end loop;
end;
$$;

revoke all on function public.create_email_invites(uuid, text, text[], interval) from public, anon;
grant execute on function public.create_email_invites(uuid, text, text[], interval) to authenticated;

-- ------------------------------------------------------------
-- redeem_invite: as in 20261104000800, plus the email check.
-- ------------------------------------------------------------
create or replace function public.redeem_invite(p_code text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp as $$
declare
  v_uid     uuid := auth.uid();
  v_inv     public.invites;
  v_current text;
  v_changed boolean;
begin
  if v_uid is null then
    raise exception 'not signed in' using errcode = '42501';
  end if;

  select * into v_inv from public.invites i
   where i.code = upper(regexp_replace(p_code, '^\s+|\s+$', '', 'g'))
   for update;
  if not found then
    raise exception 'invite code not recognised' using errcode = '22023';
  end if;
  if v_inv.revoked_at is not null then
    raise exception 'this invite has been revoked' using errcode = '22023';
  end if;
  if v_inv.expires_at <= now() then
    raise exception 'this invite has expired' using errcode = '22023';
  end if;
  if v_inv.use_count >= v_inv.max_uses then
    raise exception 'this invite has been used up' using errcode = '22023';
  end if;
  if not exists (select 1 from public.leagues l where l.id = v_inv.league_id and l.deleted_at is null) then
    raise exception 'this invite is for a league that no longer exists' using errcode = '22023';
  end if;
  if v_inv.created_by is null
     or not private.invite_creator_can_grant(v_inv.created_by, v_inv.league_id, v_inv.role) then
    raise exception 'this invite is no longer valid: its creator can no longer grant that role'
      using errcode = '22023';
  end if;
  if v_inv.email is not null and not exists (
       select 1 from auth.users u
        where u.id = v_uid and lower(u.email) = v_inv.email and u.email_confirmed_at is not null) then
    raise exception 'this invite is for a different email address' using errcode = '22023';
  end if;

  select m.role into v_current from public.league_memberships m
   where m.league_id = v_inv.league_id and m.user_id = v_uid;
  v_changed := coalesce(private.league_role_rank(v_current), 0) < private.league_role_rank(v_inv.role);
  if v_changed then
    insert into public.league_memberships (league_id, user_id, role)
    values (v_inv.league_id, v_uid, v_inv.role)
    on conflict (league_id, user_id) do update set role = excluded.role;
    update public.invites set use_count = use_count + 1 where id = v_inv.id;
  end if;

  return jsonb_build_object('league_id', v_inv.league_id,
                            'role',      case when v_changed then v_inv.role else v_current end,
                            'changed',   v_changed);
end;
$$;

-- ------------------------------------------------------------
-- invite_preview
-- ------------------------------------------------------------
create function public.invite_preview(p_code text)
returns jsonb
language sql stable security definer
set search_path = public, pg_temp as $$
  select jsonb_build_object('league_name', l.name, 'role', i.role, 'for_email', i.email is not null)
    from public.invites i
    join public.leagues l on l.id = i.league_id and l.deleted_at is null
   where i.code = upper(regexp_replace(coalesce(p_code, ''), '^\s+|\s+$', '', 'g'))
     and i.revoked_at is null
     and i.expires_at > now()
     and i.use_count < i.max_uses;
$$;

revoke all on function public.invite_preview(text) from public;
grant execute on function public.invite_preview(text) to anon, authenticated;

-- ------------------------------------------------------------
-- v_invites: the same columns, then email.
-- ------------------------------------------------------------
create or replace view public.v_invites with (security_invoker = true) as
select i.id,
       i.league_id,
       i.code,
       i.role,
       i.created_by,
       p.display_name as created_by_name,
       i.expires_at,
       i.max_uses,
       i.use_count,
       i.revoked_at,
       i.created_at,
       i.email
  from public.invites i
  left join public.profiles p on p.id = i.created_by
 order by i.created_at desc, i.id;

revoke all on public.v_invites from public, anon, authenticated;
grant select on public.v_invites to authenticated;
