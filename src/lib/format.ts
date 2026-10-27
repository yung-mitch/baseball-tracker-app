/**
 * Innings pitched in baseball notation from outs recorded: 19 outs is "6.1"
 * (six innings and one out), never the decimal 6.333.
 */
export function formatInnings(outs: number): string {
  if (!Number.isInteger(outs) || outs < 0) {
    throw new Error(`Outs must be a whole number, zero or more (got ${outs}).`);
  }
  return `${Math.floor(outs / 3)}.${outs % 3}`;
}

/** "Sam Reed" -> "Sam R." so a name fits beside a runner's choices; a missing name reads "Unknown player". */
export function shortPlayerName(full: string | undefined): string {
  if (!full) return 'Unknown player';
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return parts[0];
  return `${parts[0]} ${parts[parts.length - 1][0]}.`;
}
