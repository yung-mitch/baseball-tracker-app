-- ============================================================
-- Every lineup fills each of the nine fielding positions once (D-116).
--
-- Before: save_default_lineup accepted any positions, and partly filled
-- slots. Now it refuses a default that is missing any of P C 1B 2B 3B SS LF CF
-- RF, repeats a position other than EH (DH once, EH any number), or has an
-- empty slot. Game lineups: save_lineup and start_game keep their existing
-- rules (start_game needs a P); the app enforces the nine positions there,
-- because pgTAP fixtures and the service role write short lineups directly.
-- ============================================================

-- The fielding positions a list of positions leaves out, in field order
-- (empty when all nine are present). A pure helper, no table access.
create function private.missing_fielding_positions(p_positions text[]) returns text[]
language sql immutable set search_path = public, pg_temp as $$
  select coalesce(array_agg(p order by o), '{}')
    from unnest(array['P','C','1B','2B','3B','SS','LF','CF','RF']) with ordinality as f(p, o)
   where not p = any(p_positions)
$$;
revoke all on function private.missing_fielding_positions(text[]) from public, anon;
grant execute on function private.missing_fielding_positions(text[]) to authenticated;

-- save_default_lineup (20261105000100) plus the position rule: every slot is filled.
create or replace function public.save_default_lineup(p_team_id uuid, p_slots jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_league  uuid;
  v_slot    jsonb;
  v_player  uuid;
  v_pos     text;
  v_players uuid[] := '{}';
  v_positions text[] := '{}';
  v_missing text[];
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
    if jsonb_typeof(v_slot -> 'player_id') = 'null' or jsonb_typeof(v_slot -> 'fielding_position') = 'null' then
      raise exception 'every slot needs a player and a position' using errcode = '22023';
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
    v_positions := v_positions || v_pos;
  end loop;

  v_missing := private.missing_fielding_positions(v_positions);
  if cardinality(v_missing) > 0 then
    raise exception 'every fielding position needs a player; missing: %', array_to_string(v_missing, ', ')
      using errcode = '22023';
  end if;
  if exists (select 1 from unnest(v_positions) as u(p) where u.p <> 'EH' group by u.p having count(*) > 1) then
    raise exception 'a fielding position is used more than once' using errcode = '22023';
  end if;

  insert into public.team_default_lineups (team_id, league_id, slots, updated_at, updated_by)
  values (p_team_id, v_league, p_slots, now(), auth.uid())
  on conflict (team_id) do update
    set slots = excluded.slots, updated_at = now(), updated_by = auth.uid();
end;
$$;
