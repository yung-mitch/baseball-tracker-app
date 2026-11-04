import { useRouter, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import {
  EmptyState,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useStartGame } from '@/lib/game-api';
import { startGameErrorMessage, validateDraft, type DraftSlot, type LineupSlot } from '@/lib/lineup';
import { GameSetupError, type NewGameDraft, type NewGameSide } from '@/lib/game-api';
import { lineupCandidates } from '@/lib/lineup-candidates';
import { choiceOf, useNewGame, type Side } from '@/lib/new-game-store';
import { usePlayers, useTeams } from '@/lib/roster-api';
import { NO_SEASON_MESSAGE, useCurrentSeason } from '@/lib/season';
import { sideIsNameOnly, sideLabel, type SideChoice } from '@/lib/team-pick';

const NOT_ON_ROSTER = "A player in this lineup is no longer on the team's roster. Go back and pick again.";

/** One side of the draft, resolved against the league's teams. */
type SideSummary = {
  side: Side;
  label: string;
  /** The existing team, or null for a typed name. */
  teamId: string | null;
  /** The team name, or the trimmed typed name. */
  name: string;
  nameOnly: boolean;
  draft: DraftSlot[];
  slots: number;
};

function LineupSummary({
  label,
  teamName,
  slots,
  errors,
  names,
}: {
  label: string;
  teamName: string;
  slots: LineupSlot[];
  errors: string[];
  names: Map<string, string>;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.surfaceContainer }]}>
      <ThemedText type="smallBold">
        {label}: {teamName}
      </ThemedText>
      {slots.map((slot) => (
        <ThemedText key={slot.batting_order}>
          {slot.batting_order}. {names.get(slot.player_id) ?? 'Unknown player'} · {slot.fielding_position}
        </ThemedText>
      ))}
      {errors.map((message) => (
        <ErrorText key={message}>{message}</ErrorText>
      ))}
    </View>
  );
}

/** A name-only side: its name and how many batters, nothing to check. */
function NameOnlySummary({ label, teamName, slots }: { label: string; teamName: string; slots: number }) {
  const theme = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: theme.surfaceContainer }]}>
      <ThemedText type="smallBold">
        {label}: {teamName}
      </ThemedText>
      <ThemedText>{slots === 1 ? '1 batter' : `${slots} batters`}</ThemedText>
    </View>
  );
}

export default function ConfirmScreen() {
  const router = useRouter();
  const store = useNewGame();
  const startGame = useStartGame();
  const [startError, setStartError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const teams = useTeams();

  const home = choiceOf(store, 'home');
  const away = choiceOf(store, 'away');
  const chosen = (c: SideChoice) => c.teamId !== null || c.name.trim() !== '';
  if (!chosen(home) || !chosen(away)) {
    return (
      <EmptyState
        title="Pick your teams first"
        body="Choose the home and away teams before reviewing the game."
        actionLabel="Choose teams"
        // The lineup has nothing to build on without teams; replace so Back does not return to the dead end.
        onAction={() => router.replace('/new-game/teams')}
      />
    );
  }
  // A team's kind decides whether it has a lineup to check, so wait for the teams.
  if (teams.isPending) return <LoadingState />;
  if (teams.isError) {
    return <ListError message="Could not load the teams." onRetry={() => void teams.refetch()} />;
  }
  const known = teams.data;
  const summarize = (side: Side, label: string, choice: SideChoice): SideSummary => ({
    side,
    label,
    teamId: choice.teamId,
    name: sideLabel(choice, known) ?? (side === 'home' ? 'Home team' : 'Away team'),
    nameOnly: sideIsNameOnly(choice, known),
    draft: side === 'home' ? store.homeLineup : store.awayLineup,
    slots: side === 'home' ? store.homeSlots : store.awaySlots,
  });
  return (
    <ConfirmBody
      away={summarize('away', 'Away', away)}
      home={summarize('home', 'Home', home)}
      startError={startError}
      pending={startGame.isPending}
      retry={Boolean(store.gameId)}
      onStart={async (draft) => {
        if (inFlight.current) return;
        inFlight.current = true;
        setStartError(null);
        try {
          const gameId = await startGame.mutateAsync({ ...draft, resumeGameId: store.gameId ?? undefined });
          // `/game/[id]` arrives with the scoring screen; replace closes the modal.
          router.replace(`/game/${gameId}` as Href);
          store.reset();
        } catch (e) {
          // The game exists: keep its id so Retry resumes it instead of creating a second game.
          if (e instanceof GameSetupError) store.setGameId(e.gameId);
          setStartError(startGameErrorMessage(e));
        } finally {
          inFlight.current = false;
        }
      }}
    />
  );
}

function ConfirmBody({
  away,
  home,
  startError,
  pending,
  retry,
  onStart,
}: {
  away: SideSummary;
  home: SideSummary;
  startError: string | null;
  pending: boolean;
  /** A game was created by an earlier attempt: the button retries it. */
  retry: boolean;
  onStart: (draft: NewGameDraft) => Promise<void>;
}) {
  // An ad-hoc game goes in the current season, so its lineups are checked against that season's
  // rosters; createGameAndStart re-reads the season and refuses if it has changed since.
  const season = useCurrentSeason();
  const seasonId = season.data?.id ?? null;
  // A name-only side has no roster to load (null leaves the query idle).
  const awayPlayers = usePlayers(away.nameOnly ? null : away.teamId, seasonId ?? undefined);
  const homePlayers = usePlayers(home.nameOnly ? null : home.teamId, seasonId ?? undefined);

  if (season.isPending) return <LoadingState />;
  if (season.isError) {
    return (
      <ListError message="Could not load the current season." onRetry={() => void season.refetch()} />
    );
  }
  if (!seasonId) return <EmptyState title="No current season" body={NO_SEASON_MESSAGE} />;
  if ((!away.nameOnly && awayPlayers.isPending) || (!home.nameOnly && homePlayers.isPending)) {
    return <LoadingState />;
  }
  const failed =
    !away.nameOnly && awayPlayers.isError ? awayPlayers : !home.nameOnly && homePlayers.isError ? homePlayers : null;
  if (failed?.isError) {
    return (
      <ListError
        message="Could not load the rosters."
        onRetry={() => {
          void awayPlayers.refetch();
          void homePlayers.refetch();
        }}
      />
    );
  }

  const awayOffered = lineupCandidates(away.nameOnly ? undefined : awayPlayers.data, seasonId);
  const homeOffered = lineupCandidates(home.nameOnly ? undefined : homePlayers.data, seasonId);
  const names = new Map<string, string>();
  for (const p of [...awayOffered, ...homeOffered]) {
    names.set(p.playerId, `${p.firstName} ${p.lastName}`);
  }

  const check = (side: SideSummary, offered: typeof awayOffered) => {
    // A name-only side has no lineup to check: the database makes its placeholders.
    if (side.nameOnly) return { slots: [] as LineupSlot[], errors: [] as string[] };
    const result = validateDraft(side.draft);
    const ids = new Set(offered.map((p) => p.playerId));
    const missing = result.slots.some((s) => !ids.has(s.player_id));
    return { ...result, errors: missing ? [...result.errors, NOT_ON_ROSTER] : result.errors };
  };
  const awayResult = check(away, awayOffered);
  const homeResult = check(home, homeOffered);
  const awayErrors = awayResult.errors.map((e) => `Away: ${e}`);
  const homeErrors = homeResult.errors.map((e) => `Home: ${e}`);
  const blockers = [...awayErrors, ...homeErrors];
  const valid = blockers.length === 0;

  const toSide = (side: SideSummary, slots: LineupSlot[]): NewGameSide => ({
    ...(side.teamId ? { teamId: side.teamId } : { name: side.name }),
    nameOnly: side.nameOnly,
    lineup: slots,
    slots: side.slots,
  });

  const summary = (side: SideSummary, result: { slots: LineupSlot[] }, errors: string[]) =>
    side.nameOnly ? (
      <NameOnlySummary label={side.label} teamName={side.name} slots={side.slots} />
    ) : (
      <LineupSummary label={side.label} teamName={side.name} slots={result.slots} errors={errors} names={names} />
    );

  return (
    <FormScreen>
      {summary(away, awayResult, awayErrors)}
      {summary(home, homeResult, homeErrors)}
      {!valid ? (
        <ThemedText type="small" themeColor="onSurfaceVariant">
          Fix the lineup problems above to start the game.
        </ThemedText>
      ) : null}
      {startError ? <ErrorText>{startError}</ErrorText> : null}
      <PrimaryButton
        label={retry ? 'Retry' : 'Start game'}
        disabled={!valid}
        loading={pending}
        onPress={() =>
          void onStart({
            away: toSide(away, awayResult.slots),
            home: toSide(home, homeResult.slots),
            // The season the lineups were checked against; useStartGame refuses if it changed.
            seasonId,
          })
        }
      />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Spacing.sm, padding: Spacing.md, gap: Spacing.xs },
});
