/** League leaders: which stat categories exist, and who tops each. */

export type LeaderCategory = {
  id: string;
  label: string;
  source: 'batting' | 'pitching';
  /** The row field the category ranks by. */
  field: string;
  direction: 'desc' | 'asc';
  /** Only rows with `qualified` true compete (rate stats). */
  requiresQualified: boolean;
};

export const LEADER_CATEGORIES: readonly LeaderCategory[] = [
  { id: 'avg', label: 'AVG', source: 'batting', field: 'avg', direction: 'desc', requiresQualified: true },
  { id: 'obp', label: 'OBP', source: 'batting', field: 'obp', direction: 'desc', requiresQualified: true },
  { id: 'ops', label: 'OPS', source: 'batting', field: 'ops', direction: 'desc', requiresQualified: true },
  { id: 'h', label: 'H', source: 'batting', field: 'h', direction: 'desc', requiresQualified: false },
  { id: 'hr', label: 'HR', source: 'batting', field: 'hr', direction: 'desc', requiresQualified: false },
  { id: 'rbi', label: 'RBI', source: 'batting', field: 'rbi', direction: 'desc', requiresQualified: false },
  { id: 'sb', label: 'SB', source: 'batting', field: 'sb', direction: 'desc', requiresQualified: false },
  { id: 'era', label: 'ERA', source: 'pitching', field: 'era', direction: 'asc', requiresQualified: true },
  { id: 'whip', label: 'WHIP', source: 'pitching', field: 'whip', direction: 'asc', requiresQualified: true },
  { id: 'k', label: 'K', source: 'pitching', field: 'k', direction: 'desc', requiresQualified: false },
  { id: 'ip', label: 'IP', source: 'pitching', field: 'outsRecorded', direction: 'desc', requiresQualified: false },
];

/** Counting stats where 0 is no achievement: a row at 0 is not a leader. */
const COUNTING = new Set(['h', 'hr', 'rbi', 'sb', 'k', 'ip']);

export type LeaderRow = { name: string; qualified?: boolean | null };

/**
 * The top `limit` rows for a category: unqualified rows dropped when the category needs
 * qualification, rows with no value dropped (and rows at 0 in the counting categories), sorted by the field (ties by name).
 */
export function topLeaders<T extends LeaderRow>(rows: readonly T[], category: LeaderCategory, limit = 5): T[] {
  const value = (row: T) => (row as unknown as Record<string, unknown>)[category.field];
  const sign = category.direction === 'asc' ? 1 : -1;
  return rows
    .filter((r) => (!category.requiresQualified || r.qualified === true) && typeof value(r) === 'number')
    .filter((r) => !COUNTING.has(category.id) || (value(r) as number) > 0)
    .sort((a, b) => sign * ((value(a) as number) - (value(b) as number)) || a.name.localeCompare(b.name))
    .slice(0, limit);
}
