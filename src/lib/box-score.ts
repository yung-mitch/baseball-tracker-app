import type { PlayerInfo } from '@/lib/game-state';

/** One row of `v_batting_stats` for a game; the view's columns are nullable. */
export type BattingStatRow = {
  player_id: string | null;
  ab: number | null;
  h: number | null;
  rbi: number | null;
  bb: number | null;
  k: number | null;
  /** Stolen bases and times caught stealing. A runner with no plate appearance has a row too. */
  sb: number | null;
  cs: number | null;
};

/** One row of `v_pitching_stats` for a game. `ip` (a decimal) is deliberately not used. */
export type PitchingStatRow = {
  player_id: string | null;
  outs_recorded: number | null;
  h: number | null;
  r: number | null;
  er: number | null;
  bb: number | null;
  k: number | null;
  pitches: number | null;
  /** Wild pitches and balks charged to the pitcher. */
  wp: number | null;
  bk: number | null;
};

export type BattingLine = {
  playerId: string;
  name: string;
  jersey: string | null;
  /** Batting order slot, or null when the player has none (for example a pitcher who does not bat). */
  order: number | null;
  ab: number;
  h: number;
  rbi: number;
  bb: number;
  k: number;
  sb: number;
  cs: number;
};

export type PitchingLine = {
  playerId: string;
  name: string;
  jersey: string | null;
  outs: number;
  h: number;
  r: number;
  er: number;
  bb: number;
  k: number;
  pitches: number;
  wp: number;
  bk: number;
};

export type BattingTotals = { ab: number; h: number; rbi: number; bb: number; k: number };

export type TeamBoxScore = {
  teamId: string;
  name: string;
  batting: BattingLine[];
  /** Null when nobody has batted yet. */
  battingTotals: BattingTotals | null;
  pitching: PitchingLine[];
};

export type BoxScore = {
  away: TeamBoxScore;
  home: TeamBoxScore;
  /** Stat lines for players the game's rosters do not account for; normally empty. */
  unassigned: { batting: BattingLine[]; pitching: PitchingLine[] };
};

export type BoxScoreInput = {
  batting: readonly BattingStatRow[];
  pitching: readonly PitchingStatRow[];
  teams: { homeTeamId: string; awayTeamId: string; homeName: string; awayName: string };
  players: ReadonlyMap<string, PlayerInfo>;
  /** Player id to the team they play for in this game. */
  teamOf: ReadonlyMap<string, string>;
  /** Player id to batting order slot. */
  orderOf: ReadonlyMap<string, number>;
};

export function sumBatting(lines: readonly BattingLine[]): BattingTotals {
  return lines.reduce<BattingTotals>(
    (total, line) => ({
      ab: total.ab + line.ab,
      h: total.h + line.h,
      rbi: total.rbi + line.rbi,
      bb: total.bb + line.bb,
      k: total.k + line.k,
    }),
    { ab: 0, h: 0, rbi: 0, bb: 0, k: 0 }
  );
}

/** Batting order first (players without a slot last), then name. */
function byOrder(a: BattingLine, b: BattingLine): number {
  const ao = a.order ?? Number.POSITIVE_INFINITY;
  const bo = b.order ?? Number.POSITIVE_INFINITY;
  if (ao !== bo) return ao < bo ? -1 : 1;
  return a.name.localeCompare(b.name);
}

/** Most pitches first (the starter, usually), then name. */
function byWorkload(a: PitchingLine, b: PitchingLine): number {
  return b.pitches - a.pitches || a.name.localeCompare(b.name);
}

/**
 * Splits the per-player stat rows into the two teams using each player's team in this
 * game (starting lineup or the team that substituted them in). Rows with no player id are
 * dropped; players with no team go to `unassigned` rather than crashing or vanishing.
 */
export function buildBoxScore(input: BoxScoreInput): BoxScore {
  const { teams, players, teamOf, orderOf } = input;
  const identity = (playerId: string) => {
    const info = players.get(playerId);
    return { playerId, name: info?.name ?? 'Unknown player', jersey: info?.jersey ?? null };
  };
  const isPlaying = (teamId: string | undefined): teamId is string =>
    teamId === teams.homeTeamId || teamId === teams.awayTeamId;

  const battingFor = new Map<string, BattingLine[]>();
  const pitchingFor = new Map<string, PitchingLine[]>();
  const unassigned: BoxScore['unassigned'] = { batting: [], pitching: [] };

  for (const row of input.batting) {
    if (!row.player_id) continue;
    const line: BattingLine = {
      ...identity(row.player_id),
      order: orderOf.get(row.player_id) ?? null,
      ab: row.ab ?? 0,
      h: row.h ?? 0,
      rbi: row.rbi ?? 0,
      bb: row.bb ?? 0,
      k: row.k ?? 0,
      sb: row.sb ?? 0,
      cs: row.cs ?? 0,
    };
    const teamId = teamOf.get(row.player_id);
    if (isPlaying(teamId)) battingFor.set(teamId, [...(battingFor.get(teamId) ?? []), line]);
    else unassigned.batting.push(line);
  }

  for (const row of input.pitching) {
    if (!row.player_id) continue;
    const line: PitchingLine = {
      ...identity(row.player_id),
      outs: row.outs_recorded ?? 0,
      h: row.h ?? 0,
      r: row.r ?? 0,
      er: row.er ?? 0,
      bb: row.bb ?? 0,
      k: row.k ?? 0,
      pitches: row.pitches ?? 0,
      wp: row.wp ?? 0,
      bk: row.bk ?? 0,
    };
    const teamId = teamOf.get(row.player_id);
    if (isPlaying(teamId)) pitchingFor.set(teamId, [...(pitchingFor.get(teamId) ?? []), line]);
    else unassigned.pitching.push(line);
  }

  const section = (teamId: string, name: string): TeamBoxScore => {
    const batting = [...(battingFor.get(teamId) ?? [])].sort(byOrder);
    return {
      teamId,
      name,
      batting,
      battingTotals: batting.length > 0 ? sumBatting(batting) : null,
      pitching: [...(pitchingFor.get(teamId) ?? [])].sort(byWorkload),
    };
  };

  unassigned.batting.sort(byOrder);
  unassigned.pitching.sort(byWorkload);
  return {
    away: section(teams.awayTeamId, teams.awayName),
    home: section(teams.homeTeamId, teams.homeName),
    unassigned,
  };
}

/** A line that may carry baserunning counts: a batting line (sb, cs) or a pitching line (wp, bk). */
export type BaserunningLine = { name: string; sb?: number; cs?: number; wp?: number; bk?: number };

export type BaserunningNotes = { sb: string | null; cs: string | null; wp: string | null; bk: string | null };

function note(label: string, lines: readonly BaserunningLine[], key: 'sb' | 'cs' | 'wp' | 'bk'): string | null {
  const parts = lines
    .filter((line) => (line[key] ?? 0) > 0)
    .map((line) => (line[key]! > 1 ? `${line.name} ${line[key]}` : line.name));
  return parts.length > 0 ? `${label}: ${parts.join(', ')}` : null;
}

/**
 * The baserunning notes shown under a team's tables, for example "SB: Ruiz 2, Kim": who stole,
 * who was caught, whose wild pitches and balks. Each is null when nobody earned one, so the box
 * score shows only what happened and the tables get no wider.
 */
export function baserunningNotes(lines: readonly BaserunningLine[]): BaserunningNotes {
  return {
    sb: note('SB', lines, 'sb'),
    cs: note('CS', lines, 'cs'),
    wp: note('WP', lines, 'wp'),
    bk: note('BK', lines, 'bk'),
  };
}
