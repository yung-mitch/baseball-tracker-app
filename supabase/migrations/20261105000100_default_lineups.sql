-- ============================================================
-- Default lineups (D-112): one saved batting order per team, not per season.
-- Owners and scorers set it through save_default_lineup / clear_default_lineup;
-- nobody writes the table directly.
-- ============================================================

create table public.team_default_lineups (
  team_id    uuid primary key references public.teams(id) on delete cascade,
  league_id  uuid not null references public.leagues(id) on delete cascade,
  slots      jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  constraint team_default_lineups_slots_array
    check (jsonb_typeof(slots) = 'array' and jsonb_array_length(slots) between 1 and 30)
);

create index team_default_lineups_league_idx on public.team_default_lineups (league_id);

alter table public.team_default_lineups enable row level security;

create policy team_default_lineups_select on public.team_default_lineups
  for select to authenticated
  using (league_id in (select private.member_league_ids()));

revoke all on table public.team_default_lineups from public, anon, authenticated;
grant select on table public.team_default_lineups to authenticated;

-- Shared checks: the caller may edit the team's league and the team is rostered.
-- Returns the league id.
create function private.default_lineup_team_league(p_team_id uuid) returns uuid
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_league uuid;
  v_kind   text;
begin
  select league_id, kind into v_league, v_kind from public.teams where id = p_team_id;
  if v_league is null or not private.is_league_scorer(v_league) then
    raise exception 'only a scorer or owner may set a default lineup' using errcode = '42501';
  end if;
  if v_kind = 'name_only' then
    raise exception 'a name-only team has no default lineup' using errcode = '22023';
  end if;
  return v_league;
end;
$$;
revoke all on function private.default_lineup_team_league(uuid) from public, anon, authenticated;

create function public.save_default_lineup(p_team_id uuid, p_slots jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_league  uuid;
  v_slot    jsonb;
  v_player  uuid;
  v_pos     text;
  v_players uuid[] := '{}';
begin
  v_league := private.default_lineup_team_league(p_team_id);

  if p_slots is null or jsonb_typeof(p_slots) <> 'array'
     or jsonb_array_length(p_slots) not between 1 and 30 then
    raise exception 'p_slots must be an array of 1 to 30 slots' using errcode = '22023';
  end if;

  for v_slot in select value from jsonb_array_elements(p_slots) loop
    if jsonb_typeof(v_slot) <> 'object'
       or not (v_slot ? 'player_id') or not (v_slot ? 'fielding_position')
       or jsonb_typeof(v_slot -> 'player_id') not in ('string', 'null')
       or jsonb_typeof(v_slot -> 'fielding_position') not in ('string', 'null') then
      raise exception 'each slot needs player_id and fielding_position' using errcode = '22023';
    end if;

    if jsonb_typeof(v_slot -> 'player_id') = 'string' then
      begin
        v_player := (v_slot ->> 'player_id')::uuid;
      exception when invalid_text_representation then
        raise exception 'player_id must be a uuid' using errcode = '22023';
      end;
      if v_player = any(v_players) then
        raise exception 'a player is listed twice' using errcode = '22023';
      end if;
      if not exists (
        select 1
          from public.players p
         where p.id = v_player
           and p.league_id = v_league
           and p.placeholder_team_id is null
           and not p.light
           and exists (select 1 from public.roster_entries re
                        where re.team_id = p_team_id and re.player_id = p.id
                           and re.deleted_at is null)
      ) then
        raise exception 'player % is not on this team''s roster', v_player using errcode = '22023';
      end if;
      v_players := v_players || v_player;
    end if;

    v_pos := v_slot ->> 'fielding_position';
    if v_pos is not null and v_pos not in ('P','C','1B','2B','3B','SS','LF','CF','RF','DH','EH') then
      raise exception 'unknown fielding position %', v_pos using errcode = '22023';
    end if;
  end loop;

  insert into public.team_default_lineups (team_id, league_id, slots, updated_at, updated_by)
  values (p_team_id, v_league, p_slots, now(), auth.uid())
  on conflict (team_id) do update
    set slots = excluded.slots, updated_at = now(), updated_by = auth.uid();
end;
$$;
revoke all on function public.save_default_lineup(uuid, jsonb) from public, anon;
grant execute on function public.save_default_lineup(uuid, jsonb) to authenticated;

create function public.clear_default_lineup(p_team_id uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform private.default_lineup_team_league(p_team_id);
  delete from public.team_default_lineups where team_id = p_team_id;
end;
$$;
revoke all on function public.clear_default_lineup(uuid) from public, anon;
grant execute on function public.clear_default_lineup(uuid) to authenticated;
