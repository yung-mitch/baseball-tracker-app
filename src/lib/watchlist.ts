import { fmtEra, fmtIp, fmtRate } from '@/lib/stat-format';

type Named = { id: string; name: string; teamId: string | null };
type Bat = { playerId: string; teamId: string | null; name: string; g: number; avg: number | null; hr: number; rbi: number };
type Pit = { playerId: string; teamId: string | null; name: string; g: number; outsRecorded: number; era: number | null; k: number };

export type WatchlistRow = { playerId: string; name: string; teamId: string | null; summary: string };

export const NO_GAMES_THIS_SEASON = 'No games this season';

/**
 * The Stats tab's Watchlist (D-146): each starred player with this season's line, by name. A
 * player who batted and pitched shows both; one with no counted game says so. A player who moved
 * teams mid-season has a line per team: the one with the most games is shown. Stars for players
 * who are no longer in the league (deleted) are left out.
 */
export function watchlistRows(
  watched: ReadonlySet<string>,
  players: readonly Named[],
  batting: readonly Bat[],
  pitching: readonly Pit[]
): WatchlistRow[] {
  const most = <T extends { playerId: string; g: number }>(lines: readonly T[], id: string) =>
    lines.filter((l) => l.playerId === id).sort((a, b) => b.g - a.g)[0];
  const byId = new Map(players.map((p) => [p.id, p]));
  const rows: WatchlistRow[] = [];
  for (const id of watched) {
    const bat = most(batting, id);
    const pit = most(pitching, id);
    const player = byId.get(id);
    const name = player?.name ?? bat?.name ?? pit?.name;
    if (!name) continue;
    const parts: string[] = [];
    if (bat) parts.push(`AVG ${fmtRate(bat.avg)} · HR ${bat.hr} · RBI ${bat.rbi}`);
    if (pit) parts.push(`IP ${fmtIp(pit.outsRecorded)} · ERA ${fmtEra(pit.era)} · K ${pit.k}`);
    rows.push({
      playerId: id,
      name,
      teamId: bat?.teamId ?? pit?.teamId ?? player?.teamId ?? null,
      summary: parts.length > 0 ? parts.join('   ') : NO_GAMES_THIS_SEASON,
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}
