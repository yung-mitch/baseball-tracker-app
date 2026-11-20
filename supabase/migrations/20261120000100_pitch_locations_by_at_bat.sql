-- D-154: a player's game page shows each at-bat's marked pitches. v_pitch_locations gains the
-- plate appearance and the pitch's number in it, appended so existing readers are unchanged.
-- Same rows, same filters, same grants as 20261119000100.

create or replace view public.v_pitch_locations with (security_invoker = true) as
select
  vp.pitch_id, vp.game_id, g.league_id, g.season_id, g.status as game_status,
  vp.pitcher_id, pa.batter_id, p.outcome, p.zone_x, p.zone_y,
  p.balls_before, p.strikes_before,
  p.plate_appearance_id, p.pitch_number
from public.v_pitch_pitcher vp
join public.pitches p on p.id = vp.pitch_id
join public.plate_appearances pa on pa.id = vp.plate_appearance_id
join public.games g on g.id = vp.game_id and g.deleted_at is null
where vp.pitcher_id is not null
  and p.zone_x is not null
  and p.zone_y is not null;

revoke all on public.v_pitch_locations from public, anon, authenticated;
grant select on public.v_pitch_locations to authenticated;
