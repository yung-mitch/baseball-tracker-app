/**
 * A pitcher's location chart (D-148): their marked pitches grouped by result, and where they
 * landed against the strike zone. Pure functions; zone coordinates as `src/lib/coords.ts`
 * (0 to 1 inside the zone, the ball area around it).
 */
import { ZONE_MAX, ZONE_MIN } from '@/lib/coords';

export type PitchGroup = 'ball' | 'strike' | 'in_play';
export type PitchFilter = 'all' | PitchGroup;

export const PITCH_FILTERS: PitchFilter[] = ['all', 'strike', 'ball', 'in_play'];
export const PITCH_FILTER_LABEL: Record<PitchFilter, string> = {
  all: 'All',
  strike: 'Strikes',
  ball: 'Balls',
  in_play: 'In play',
};

/** A called or swinging strike, a foul or a foul tip is a strike; a hit batter counts as a ball. */
export function pitchGroup(outcome: string): PitchGroup {
  if (outcome === 'in_play') return 'in_play';
  if (outcome === 'ball' || outcome === 'hit_by_pitch') return 'ball';
  return 'strike';
}

export type ChartPoint = { id: string; x: number; y: number; group: PitchGroup };

export type PitchChartSummary = {
  points: ChartPoint[];
  /** Pitches of each group, whatever the filter. */
  counts: Record<PitchGroup, number>;
  total: number;
  /** Of the shown pitches, how many crossed inside the zone, 0 to 1; null with none shown. */
  inZoneShare: number | null;
};

const clamp = (n: number) => Math.min(ZONE_MAX, Math.max(ZONE_MIN, n));

export function pitchChart(
  pitches: readonly { pitchId: string; outcome: string; zoneX: number; zoneY: number }[],
  filter: PitchFilter
): PitchChartSummary {
  const counts: Record<PitchGroup, number> = { ball: 0, strike: 0, in_play: 0 };
  const points: ChartPoint[] = [];
  let inZone = 0;
  for (const p of pitches) {
    const group = pitchGroup(p.outcome);
    counts[group] += 1;
    if (filter !== 'all' && filter !== group) continue;
    const x = clamp(p.zoneX);
    const y = clamp(p.zoneY);
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) inZone += 1;
    points.push({ id: p.pitchId, x, y, group });
  }
  return {
    points,
    counts,
    total: pitches.length,
    inZoneShare: points.length > 0 ? inZone / points.length : null,
  };
}
