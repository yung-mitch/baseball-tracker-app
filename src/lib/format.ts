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
