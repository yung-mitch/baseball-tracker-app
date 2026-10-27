/**
 * Fielders on a play, as sent in `p_fielding` to `record_ball_in_play` and `record_runner_event`
 * (supabase/migrations/20261027000100_fielding_credits.sql). Positions are the scorebook numbers
 * (1 P, 2 C, 3 1B, 4 2B, 5 3B, 6 SS, 7 LF, 8 CF, 9 RF); the database resolves each to the player
 * holding it now. Pure functions, no I/O.
 */

export type FieldingCredit = { position: number; credit: 'putout' | 'assist' | 'error' };

export const FIELD_POSITIONS: readonly { position: number; label: string }[] = [
  { position: 1, label: 'P' },
  { position: 2, label: 'C' },
  { position: 3, label: '1B' },
  { position: 4, label: '2B' },
  { position: 5, label: '3B' },
  { position: 6, label: 'SS' },
  { position: 7, label: 'LF' },
  { position: 8, label: 'CF' },
  { position: 9, label: 'RF' },
];

/**
 * Credits for a fielding sequence: the last fielder gets the putout and each earlier one an
 * assist (6-3 is an SS assist and a 1B putout). No outs, or no fielders, means no credits.
 */
export function creditsForSequence(positions: readonly number[], outs: number): FieldingCredit[] {
  if (outs <= 0 || positions.length === 0) return [];
  const last = positions.length - 1;
  return positions.map((position, i) => ({ position, credit: i === last ? 'putout' : 'assist' }));
}

export function errorCredit(position: number): FieldingCredit {
  return { position, credit: 'error' };
}

/** Scorebook notation: "6-4-3" for a putout sequence, "E6" for an error. Empty for no credits. */
export function formatFielding(credits: readonly FieldingCredit[]): string {
  const error = credits.find((c) => c.credit === 'error');
  if (error) return `E${error.position}`;
  return credits.map((c) => c.position).join('-');
}
