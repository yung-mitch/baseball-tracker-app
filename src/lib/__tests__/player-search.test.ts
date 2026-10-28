import { normalizeName, searchLeague } from '@/lib/player-search';
import type { LeaguePlayer } from '@/lib/stats-api';

const p = (id: string, name: string, active = true): LeaguePlayer => ({
  id, name, teamId: null, jersey: null, position: null, active,
});
const names = (r: ReturnType<typeof searchLeague>) => r.map((x) => (x.kind === 'player' ? x.player.name : x.team.name));

it('normalizes case, accents and spaces', () => {
  expect(normalizeName('  José   SMITH ')).toBe('jose smith');
});

describe('matching table', () => {
  const jose = [p('1', 'José Smith')];
  it.each(['jo smith', 'smith j', 'josé', 'jose'])('"%s" matches José Smith', (q) => {
    expect(names(searchLeague(q, jose, []))).toEqual(['José Smith']);
  });
  it("o'brien matches O'Brien", () => {
    expect(names(searchLeague("o'brien", [p('2', "Pat O'Brien")], []))).toEqual(["Pat O'Brien"]);
  });
  it('splits hyphens', () => {
    expect(names(searchLeague('smith', [p('3', 'Ann Jones-Smith')], []))).toEqual(['Ann Jones-Smith']);
  });
  it('a single character returns nothing', () => {
    expect(searchLeague('a', [p('4', 'Al Aaron')], [])).toEqual([]);
  });
  it('a word with no match fails the name', () => {
    expect(searchLeague('jo zzz', jose, [])).toEqual([]);
  });
});

it('ranks by score, then players before teams, then active, then name', () => {
  const players = [
    p('1', 'Sam Lee'), // 1: any order
    p('2', 'Lee Sampson', false), // 3
    p('3', 'Lee Samuels'), // 3
    p('4', 'Al Lee Sam'), // 2: in order, not a start
  ];
  const teams = [{ id: 't', name: 'Lee Sams' }]; // 3
  const r = searchLeague('lee sam', players, teams);
  expect(names(r)).toEqual(['Lee Samuels', 'Lee Sampson', 'Lee Sams', 'Al Lee Sam', 'Sam Lee']);
  expect(r.map((x) => x.score)).toEqual([3, 3, 3, 2, 1]);
});

it('a query of only separators matches nothing', () => {
  for (const q of ['--', "''", '- ', "'’"]) expect(searchLeague(q, [p('1', 'Al Aaron')], [{ id: 't', name: 'Bears' }])).toEqual([]);
});

it('a curly apostrophe matches a straight one', () => {
  const r = searchLeague('o’brien', [p('2', "Pat O'Brien"), p('3', "O'Brien Lee")], []);
  expect(names(r)).toEqual(["O'Brien Lee", "Pat O'Brien"]);
  expect(r[0].score).toBe(3);
});

it('finds a word assignment greedy matching misses', () => {
  const r = searchLeague('a ab', [p('4', 'Ab A')], []);
  expect(r.map((x) => x.score)).toEqual([1]);
});

it('limits to 25', () => {
  const many = Array.from({ length: 40 }, (_, i) => p(String(i), 'Jon ' + String(i).padStart(2, '0')));
  expect(searchLeague('jon', many, [])).toHaveLength(25);
  expect(searchLeague('jon', many, [], 5)).toHaveLength(5);
});

it('includes teams', () => {
  const r = searchLeague('bea', [], [{ id: 't', name: 'Bears' }]);
  expect(r).toEqual([{ kind: 'team', team: { id: 't', name: 'Bears' }, score: 3 }]);
});
