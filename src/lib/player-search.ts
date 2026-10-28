import type { LeaguePlayer } from '@/lib/stats-api';

export type SearchResult =
  | { kind: 'player'; player: LeaguePlayer; score: number }
  | { kind: 'team'; team: { id: string; name: string }; score: number };

/** Lower case, accents stripped, spaces collapsed. */
export function normalizeName(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

const nameWords = (s: string) => s.split(/[\s'’-]+/).filter(Boolean);

/** 3: the name starts with the query; 2: every word prefix-matches, in order; 1: in any order; 0: no match. */
function score(query: string, name: string): number {
  const norm = normalizeName(name);
  if (norm.startsWith(query)) return 3;
  const words = nameWords(norm);
  const q = nameWords(query);
  // Unordered: each query word needs a name word of its own.
  const free = [...words];
  for (const w of q) {
    const i = free.findIndex((n) => n.startsWith(w));
    if (i < 0) return 0;
    free.splice(i, 1);
  }
  let from = 0;
  for (const w of q) {
    const i = words.findIndex((n, idx) => idx >= from && n.startsWith(w));
    if (i < 0) return 1;
    from = i + 1;
  }
  return 2;
}

/**
 * Players and teams whose names match `query`. Every query word must prefix-match a word of the name
 * (words split on spaces, hyphens and apostrophes). Best score first, then players before teams, then
 * active before inactive, then name. A query under 2 characters matches nothing.
 */
export function searchLeague(
  query: string,
  players: readonly LeaguePlayer[],
  teams: readonly { id: string; name: string }[],
  limit = 25
): SearchResult[] {
  const q = normalizeName(query);
  if (q.length < 2) return [];
  const results: SearchResult[] = [];
  for (const player of players) {
    const s = score(q, player.name);
    if (s > 0) results.push({ kind: 'player', player, score: s });
  }
  for (const team of teams) {
    const s = score(q, team.name);
    if (s > 0) results.push({ kind: 'team', team, score: s });
  }
  const nameOf = (r: SearchResult) => (r.kind === 'player' ? r.player.name : r.team.name);
  return results
    .sort(
      (a, b) =>
        b.score - a.score ||
        (a.kind === b.kind ? 0 : a.kind === 'player' ? -1 : 1) ||
        Number(b.kind === 'player' && b.player.active) - Number(a.kind === 'player' && a.player.active) ||
        nameOf(a).localeCompare(nameOf(b))
    )
    .slice(0, limit);
}
