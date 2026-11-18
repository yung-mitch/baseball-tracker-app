/**
 * One-line meanings for the column abbreviations on the Stats tab (D-83): the standings columns
 * and the leader categories. Tapping an abbreviation shows its entry.
 */
export type StatDefinition = { name: string; text: string };

export const STAT_DEFINITIONS: Record<string, StatDefinition> = {
  W: { name: 'Wins', text: 'Games this team won.' },
  L: { name: 'Losses', text: 'Games this team lost.' },
  T: { name: 'Ties', text: 'Games that ended level.' },
  PCT: {
    name: 'Winning percentage',
    text: 'Wins plus half the ties, divided by games played. .500 means as many wins as losses.',
  },
  GB: {
    name: 'Games behind',
    text: 'How far this team trails the leader. Half the gap in wins plus half the gap in losses.',
  },
  RS: { name: 'Runs scored', text: 'Runs this team has scored this season.' },
  RA: { name: 'Runs allowed', text: 'Runs scored against this team this season.' },
  DIFF: {
    name: 'Run differential',
    text: 'Runs scored minus runs allowed. Above zero means the team outscores its opponents.',
  },
  STRK: { name: 'Streak', text: 'The current run of results. W3 is three wins in a row, L2 two losses.' },
  HOME: { name: 'Home record', text: 'Wins, losses and ties at home.' },
  AWAY: { name: 'Away record', text: 'Wins, losses and ties on the road.' },
  AVG: { name: 'Batting average', text: 'Hits divided by at-bats. .300 is a hit in three of every ten at-bats.' },
  OBP: {
    name: 'On-base percentage',
    text: 'Hits, walks and hit-by-pitches, divided by at-bats, walks, hit-by-pitches and sacrifice flies.',
  },
  OPS: { name: 'On-base plus slugging', text: 'On-base percentage plus slugging percentage. Higher is better.' },
  H: { name: 'Hits', text: 'Times the batter reached base on a hit.' },
  HR: { name: 'Home runs', text: 'Hits on which the batter rounded every base and scored.' },
  RBI: { name: 'Runs batted in', text: 'Runs that scored because of the batter’s plate appearance.' },
  SB: { name: 'Stolen bases', text: 'Bases taken by running while the pitcher threw, without a hit or an error.' },
  ERA: {
    name: 'Earned run average',
    text: 'Earned runs allowed per nine innings pitched. Approximate here: the app cannot always tell an earned run.',
  },
  WHIP: { name: 'Walks and hits per inning', text: 'Walks plus hits allowed, divided by innings pitched. Lower is better.' },
  K: { name: 'Strikeouts', text: 'Batters this pitcher struck out.' },
  IP: { name: 'Innings pitched', text: 'Outs recorded divided by three. 4.2 is four innings and two outs.' },
};

/** The standings column sets, shown one at a time beside the fixed rank and team columns. */
export const STANDINGS_GROUPS = [
  { id: 'record', label: 'Record', columns: ['W', 'L', 'T', 'PCT', 'GB'], widths: [36, 36, 36, 52, 44] },
  { id: 'runs', label: 'Runs', columns: ['RS', 'RA', 'DIFF'], widths: [60, 60, 68] },
  { id: 'splits', label: 'Streak & splits', columns: ['STRK', 'HOME', 'AWAY'], widths: [56, 66, 66] },
] as const;

export type StandingsGroupId = (typeof STANDINGS_GROUPS)[number]['id'];
export type StandingsColumn = (typeof STANDINGS_GROUPS)[number]['columns'][number];
