/**
 * Tap-to-coordinate helpers for the scoring screens.
 *
 * Origin is the top-left corner of the drawing and y grows downward.
 *
 * `zoneFromTap` is ZONE-RELATIVE: the result is measured against the strike-zone
 * rectangle, not the whole drawing. 0..1 on an axis is inside the strike zone and
 * values outside 0..1 are the ball area around it. The server stores `zone_x` and
 * `zone_y` unclamped, so out-of-zone values are kept (only limited to [-0.5, 1.5]
 * so a stray tap cannot produce an absurd number).
 *
 * (`fieldFromTap`, added with the in-play screen, normalizes 0..1 over the whole
 * field drawing instead and clamps to 0..1.)
 */

export type Size = { width: number; height: number };
export type Rect = { x: number; y: number; width: number; height: number };
export type ZonePoint = { zone_x: number; zone_y: number };

export const ZONE_MIN = -0.5;
export const ZONE_MAX = 1.5;

const clamp = (n: number) => Math.min(ZONE_MAX, Math.max(ZONE_MIN, n));

/**
 * Converts a tap at (x, y), in the same units as `size` and `zoneRect`, into
 * zone-relative coordinates. `size` is the full drawing the tap landed in; it is
 * kept so callers state which coordinate space they are in.
 */
export function zoneFromTap(x: number, y: number, size: Size, zoneRect: Rect): ZonePoint {
  void size;
  return {
    zone_x: clamp((x - zoneRect.x) / zoneRect.width),
    zone_y: clamp((y - zoneRect.y) / zoneRect.height),
  };
}
