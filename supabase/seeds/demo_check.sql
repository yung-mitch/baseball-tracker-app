-- Checks the demo league after supabase/seeds/demo.sql (D-162): raises if anything is off, and
-- prints each team's current-season record. Run by `npm run seed:demo`.
do $$
declare
  v_league uuid;
  v_cur    uuid;
  v_count  int;
  r        record;
begin
  select l.id into v_league from public.leagues l where l.name = 'Metro Youth Baseball 12U' and l.deleted_at is null;
  if v_league is null then raise exception 'check: the demo league is missing'; end if;
  select s.id into v_cur from public.seasons s where s.league_id = v_league and s.is_current;

  select count(*) into v_count from public.teams t where t.league_id = v_league and t.kind = 'rostered' and t.deleted_at is null;
  if v_count <> 8 then raise exception 'check: % teams, expected 8', v_count; end if;
  select count(*) into v_count from public.seasons s where s.league_id = v_league and s.deleted_at is null;
  if v_count <> 2 then raise exception 'check: % seasons, expected 2', v_count; end if;
  select count(*) into v_count from public.games g where g.league_id = v_league and g.deleted_at is null;
  if v_count <> 84 then raise exception 'check: % games, expected 84', v_count; end if;

  for r in
    select g.status, count(*) as n from public.games g where g.season_id = v_cur group by g.status order by g.status
  loop
    raise notice '2026 games %: %', r.status, r.n;
  end loop;
end $$;
