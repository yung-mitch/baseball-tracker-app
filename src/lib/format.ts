import { displayPlayerName } from '@/lib/light-roster';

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

/**
 * "Sam Reed" from a player's two name parts. Light players (name-only sides) may have neither or
 * only one; the missing part is left out, and a player with no name at all reads "Unnamed player".
 * Delegates to `displayPlayerName`, the one name formatter.
 */
export function fullName(firstName: string | null, lastName: string | null): string {
  return displayPlayerName({ firstName, lastName, jersey: null, placeholderSlot: null });
}
