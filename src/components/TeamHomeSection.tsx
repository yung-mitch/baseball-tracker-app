import { Pressable, StyleSheet, View } from 'react-native';

import { TeamBadge, type BadgeTeam } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ChipGroup, EmptyState, ListError, LoadingState, MIN_TOUCH, SecondaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { STATUS_LABELS } from '@/lib/games-api';
import type { HomeGame, LeaderRow, TeamHome } from '@/lib/home';
import { fromUtcIso, localDateTitle, timeLabel } from '@/lib/schedule';
import { fmtEra, fmtRate } from '@/lib/stat-format';

/** One side of a game: badge, name, and its runs, or W or L for a forfeit. */
function Side({ team, name, value }: { team: HomeGame['game']['homeTeam']; name: string; value: string | null }) {
  return (
    <View style={styles.side}>
      <TeamBadge team={team} />
      <ThemedText type="small" style={styles.flexShrink} numberOfLines={1}>
        {name}
      </ThemedText>
      {value !== null ? <ThemedText type="smallBold">{value}</ThemedText> : null}
    </View>
  );
}

/** "W", "L" or "T" for `teamId` in a finished game; null when there is no result to read. */
function outcomeFor({ game, score, forfeit }: HomeGame, teamId: string): string | null {
  const home = game.homeTeamId === teamId;
  if (forfeit) {
    const text = home ? forfeit.home : forfeit.away;
    return text === 'W' || text === 'L' ? text : null;
  }
  if (!score) return null;
  const [mine, theirs] = home ? [score.home, score.away] : [score.away, score.home];
  return mine > theirs ? 'W' : mine < theirs ? 'L' : 'T';
}

function whenText(scheduledAt: string | null, timeZone: string | null): string | null {
  if (!scheduledAt || !timeZone) return null;
  const { date, time } = fromUtcIso(scheduledAt, timeZone);
  return `${localDateTitle(date)} · ${timeLabel(time)}`;
}

/** A game as a tappable card: both sides with their runs, then status, time and venue. */
export function HomeRow({
  item,
  timeZone,
  onPress,
  resultFor,
}: {
  item: HomeGame;
  timeZone: string | null;
  onPress: () => void;
  /** A team's id: the row then starts its detail with that team's W, L or T. */
  resultFor?: string;
}) {
  const theme = useTheme();
  const { game, score, forfeit } = item;
  const status = STATUS_LABELS[game.status] ?? game.status;
  const outcome = resultFor ? outcomeFor(item, resultFor) : null;
  const detail = [outcome, status, whenText(game.scheduledAt, timeZone), game.venue].filter(Boolean).join(' · ');
  const awayValue = forfeit ? forfeit.away : score ? String(score.away) : null;
  const homeValue = forfeit ? forfeit.home : score ? String(score.home) : null;
  let result = `${game.awayName} at ${game.homeName}`;
  if (forfeit) result = `${game.awayName} ${forfeit.away}, ${game.homeName} ${forfeit.home}`;
  else if (score) result = `${game.awayName} ${score.away}, ${game.homeName} ${score.home}`;
  const live = game.status === 'in_progress';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${result}, ${detail}`}
      onPress={onPress}
      style={({ pressed }) => [styles.row, { backgroundColor: theme.backgroundElement }, pressed && styles.pressed]}>
      <Side team={game.awayTeam} name={game.awayName} value={awayValue} />
      <Side team={game.homeTeam} name={game.homeName} value={homeValue} />
      <ThemedText
        type="small"
        numberOfLines={2}
        style={live ? { color: theme.success } : undefined}
        themeColor={live ? undefined : 'textSecondary'}>
        {detail}
      </ThemedText>
    </Pressable>
  );
}

function GameList({
  title,
  items,
  timeZone,
  onOpen,
  resultFor,
}: {
  title: string;
  items: HomeGame[];
  timeZone: string | null;
  onOpen: (id: string) => void;
  resultFor?: string;
}) {
  if (items.length === 0) return null;
  return (
    <View style={styles.section}>
      <View accessible accessibilityRole="header">
        <ThemedText type="smallBold" themeColor="textSecondary">
          {title}
        </ThemedText>
      </View>
      {items.map((item) => (
        <HomeRow
          key={item.game.id}
          item={item}
          timeZone={timeZone}
          resultFor={resultFor}
          onPress={() => onOpen(item.game.id)}
        />
      ))}
    </View>
  );
}

const LEADER_GROUPS: { key: keyof TeamHome['leaders']; label: string; format: (v: number | null) => string }[] = [
  { key: 'avg', label: 'AVG', format: fmtRate },
  { key: 'hr', label: 'HR', format: (v) => String(v ?? 0) },
  { key: 'rbi', label: 'RBI', format: (v) => String(v ?? 0) },
  { key: 'era', label: 'ERA', format: fmtEra },
  { key: 'k', label: 'K', format: (v) => String(v ?? 0) },
];

function LeaderLine({
  label,
  row,
  value,
  approximate,
  onPress,
}: {
  label: string;
  row: LeaderRow;
  value: string;
  approximate: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} leader ${row.name}, ${value}${approximate ? ', approximate' : ''}`}
      onPress={onPress}
      style={({ pressed }) => [styles.leaderRow, pressed && styles.pressed]}>
      <ThemedText type="small" style={styles.flexShrink} numberOfLines={1}>
        {row.name}
      </ThemedText>
      <ThemedText type="smallBold">{value}</ThemedText>
    </Pressable>
  );
}

export type TeamHomeState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string; onRetry: () => void }
  | { kind: 'ready'; home: TeamHome };

/**
 * The "My team" part of Home (spec 7.1): a chip row when the user has two or more teams, the team's
 * header card (record, rank, streak, runs), its live or next game, upcoming games, recent results,
 * its leaders and a link to pitcher availability. Data and the picked team belong to the screen.
 */
export function TeamHomeSection({
  teams,
  selectedId,
  onSelect,
  team,
  state,
  timeZone,
  onOpenGame,
  onOpenTeam,
  onOpenPlayer,
  onOpenPitchers,
}: {
  teams: { id: string; name: string }[];
  selectedId: string;
  onSelect: (id: string) => void;
  /** How the picked team looks (badge); name only when nothing shows its colours yet. */
  team: BadgeTeam;
  state: TeamHomeState;
  timeZone: string | null;
  onOpenGame: (id: string) => void;
  onOpenTeam: () => void;
  onOpenPlayer: (id: string) => void;
  onOpenPitchers: () => void;
}) {
  const theme = useTheme();
  const nameOf = (id: string) => teams.find((t) => t.id === id)?.name ?? '';

  let content;
  if (state.kind === 'loading') {
    content = <LoadingState />;
  } else if (state.kind === 'error') {
    content = <ListError message={state.message} onRetry={state.onRetry} />;
  } else {
    const { home } = state;
    const r = home.record;
    const record = r ? `${r.w}-${r.l}-${r.t}` : '—';
    const facts = r
      ? [r.rank !== null ? `Rank ${r.rank}` : null, r.streak ? `Streak ${r.streak}` : null, `RS ${r.rs}`, `RA ${r.ra}`]
          .filter(Boolean)
          .join(' · ')
      : 'No games played yet';
    const leaderGroups = LEADER_GROUPS.filter((g) => home.leaders[g.key].length > 0);
    const nothingToShow = !home.live && !home.next && home.upcoming.length === 0 && home.recent.length === 0;
    content = (
      <>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${team.name}, record ${record}, ${facts}`}
          onPress={onOpenTeam}
          style={({ pressed }) => [styles.card, { backgroundColor: theme.backgroundElement }, pressed && styles.pressed]}>
          <View style={styles.cardTop}>
            <TeamBadge team={team} size="md" />
            <ThemedText type="subtitle" style={styles.flexShrink} numberOfLines={1}>
              {team.name}
            </ThemedText>
          </View>
          <ThemedText type="smallBold">{record}</ThemedText>
          <ThemedText type="small" themeColor="textSecondary">
            {facts}
          </ThemedText>
        </Pressable>
        <GameList title="Live now" items={home.live ? [home.live] : []} timeZone={timeZone} onOpen={onOpenGame} />
        <GameList title="Next game" items={home.next ? [home.next] : []} timeZone={timeZone} onOpen={onOpenGame} />
        <GameList title="Upcoming" items={home.upcoming} timeZone={timeZone} onOpen={onOpenGame} />
        <GameList
          title="Recent results"
          items={home.recent}
          timeZone={timeZone}
          onOpen={onOpenGame}
          resultFor={home.teamId}
        />
        {nothingToShow ? (
          <EmptyState title="No games yet" body="This team's games and results show up here." />
        ) : null}
        {leaderGroups.length > 0 ? (
          <View style={styles.section}>
            <View accessible accessibilityRole="header">
              <ThemedText type="smallBold" themeColor="textSecondary">
                Team leaders
              </ThemedText>
            </View>
            {leaderGroups.map((g) => (
              <View key={g.key} style={[styles.leaderGroup, { backgroundColor: theme.backgroundElement }]}>
                <ThemedText type="smallBold">{g.label}</ThemedText>
                {home.leaders[g.key].map((row) => (
                  <LeaderLine
                    key={row.playerId}
                    label={g.label}
                    row={row}
                    value={g.format(row.value)}
                    approximate={g.key === 'era'}
                    onPress={() => onOpenPlayer(row.playerId)}
                  />
                ))}
                {g.key === 'era' ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    * Earned runs are approximate.
                  </ThemedText>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}
        <SecondaryButton label="Pitcher availability" onPress={onOpenPitchers} />
      </>
    );
  }

  return (
    <View style={styles.section}>
      {teams.length >= 2 ? (
        <ChipGroup
          label="My team"
          options={teams.map((t) => t.id)}
          value={selectedId}
          onChange={(id) => id && onSelect(id)}
          allowClear={false}
          formatLabel={nameOf}
        />
      ) : null}
      {content}
    </View>
  );
}

const styles = StyleSheet.create({
  flexShrink: { flexShrink: 1 },
  section: { gap: Spacing.two },
  card: { borderRadius: Spacing.two, padding: Spacing.three, gap: Spacing.two, minHeight: MIN_TOUCH },
  cardTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  row: { minHeight: MIN_TOUCH, borderRadius: Spacing.two, padding: Spacing.three, gap: Spacing.two },
  pressed: { opacity: 0.6 },
  side: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, justifyContent: 'space-between' },
  leaderGroup: { borderRadius: Spacing.two, padding: Spacing.three, gap: Spacing.one },
  leaderRow: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
});
