-- Phase 6 Task 2 (D-68): the in-play field drawing is 260 x 222 with home plate at
-- (130, 210) and a 172 fence radius, so there is a band above the fence for balls hit
-- over it. Comment-only: no data changes, no readers yet.
comment on column public.hit_locations.landing_x is
  'Where the ball landed, across the field drawing: 0 at its left edge to 1 at its right. The app''s drawing-relative convention (src/lib/coords.ts): 0 to 1 across and down the field drawing (260 x 222 units), origin top left, y down, home plate at about (0.5, 0.946). The fence arc peaks at about y = 0.171; the band above it (y below that, in the fair wedge) is a ball hit over the fence. record_ball_in_play clamps to 0..1.';
comment on column public.hit_locations.landing_y is
  'Where the ball landed, down the field drawing: 0 at its top edge to 1 at its bottom. The app''s drawing-relative convention (src/lib/coords.ts): 0 to 1 across and down the field drawing (260 x 222 units), origin top left, y down, home plate at about (0.5, 0.946). The fence arc peaks at about y = 0.171; the band above it (y below that, in the fair wedge) is a ball hit over the fence. record_ball_in_play clamps to 0..1.';
