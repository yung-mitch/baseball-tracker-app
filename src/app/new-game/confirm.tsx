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
import { lineupCandidates } from '@/lib/lineup-candidates';
import { useNewGame } from '@/lib/new-game-store';
import { usePlayers, useTeams } from '@/lib/roster-api';
import { NO_SEASON_MESSAGE, useCurrentSeason } from '@/lib/season';

const NOT_ON_ROSTER = "A player in this lineup is no longer on the team's roster. Go back and pick again.";

type SideSummary = { teamId: string; label: string; draft: DraftSlot[] };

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
    <View style={[styles.card, { backgroundColor: theme.backgroundElement }]}>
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

export default function ConfirmScreen() {
  const router = useRouter();
  const store = useNewGame();
  const startGame = useStartGame();
  const [startError, setStartError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const { homeTeamId, awayTeamId, homeLineup, awayLineup } = store;
  const teams = useTeams();

  if (!homeTeamId || !awayTeamId) {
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
  return (
    <ConfirmBody
      away={{ teamId: awayTeamId, label: 'Away', draft: awayLineup }}
      home={{ teamId: homeTeamId, label: 'Home', draft: homeLineup }}
      teamNames={new Map((teams.data ?? []).map((t) => [t.id, t.name]))}
      startError={startError}
      pending={startGame.isPending}
      onStart={async (lineups, seasonId) => {
        if (inFlight.current) return;
        inFlight.current = true;
        setStartError(null);
        try {
          const gameId = await startGame.mutateAsync({
            homeTeamId,
            awayTeamId,
            homeLineup: lineups.home,
            awayLineup: lineups.away,
            // The season the lineups were checked against; useStartGame refuses if it changed.
            seasonId,
          });
          // `/game/[id]` arrives with the scoring screen; replace closes the modal.
          router.replace(`/game/${gameId}` as Href);
          store.reset();
        } catch (e) {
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
  teamNames,
  startError,
  pending,
  onStart,
}: {
  away: SideSummary;
  home: SideSummary;
  teamNames: Map<string, string>;
  startError: string | null;
  pending: boolean;
  onStart: (lineups: { home: LineupSlot[]; away: LineupSlot[] }, seasonId: string) => Promise<void>;
}) {
  // An ad-hoc game goes in the current season, so its lineups are checked against that season's
  // rosters; createGameAndStart re-reads the season and refuses if it has changed since.
  const season = useCurrentSeason();
  const seasonId = season.data?.id ?? null;
  const awayPlayers = usePlayers(away.teamId, seasonId ?? undefined);
  const homePlayers = usePlayers(home.teamId, seasonId ?? undefined);

  if (season.isPending) return <LoadingState />;
  if (season.isError) {
    return (
      <ListError message="Could not load the current season." onRetry={() => void season.refetch()} />
    );
  }
  if (!seasonId) return <EmptyState title="No current season" body={NO_SEASON_MESSAGE} />;
  if (awayPlayers.isPending || homePlayers.isPending) return <LoadingState />;
  const failed = awayPlayers.isError ? awayPlayers : homePlayers.isError ? homePlayers : null;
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

  const awayOffered = lineupCandidates(awayPlayers.data, seasonId);
  const homeOffered = lineupCandidates(homePlayers.data, seasonId);
  const names = new Map<string, string>();
  for (const p of [...awayOffered, ...homeOffered]) {
    names.set(p.playerId, `${p.firstName} ${p.lastName}`);
  }

  const check = (draft: DraftSlot[], offered: typeof awayOffered) => {
    const result = validateDraft(draft);
    const ids = new Set(offered.map((p) => p.playerId));
    const missing = result.slots.some((s) => !ids.has(s.player_id));
    return { ...result, errors: missing ? [...result.errors, NOT_ON_ROSTER] : result.errors };
  };
  const awayResult = check(away.draft, awayOffered);
  const homeResult = check(home.draft, homeOffered);
  const awayErrors = awayResult.errors.map((e) => `Away: ${e}`);
  const homeErrors = homeResult.errors.map((e) => `Home: ${e}`);
  const blockers = [...awayErrors, ...homeErrors];
  const valid = blockers.length === 0;

  return (
    <FormScreen>
      <LineupSummary
        label="Away"
        teamName={teamNames.get(away.teamId) ?? 'Away team'}
        slots={awayResult.slots}
        errors={awayErrors}
        names={names}
      />
      <LineupSummary
        label="Home"
        teamName={teamNames.get(home.teamId) ?? 'Home team'}
        slots={homeResult.slots}
        errors={homeErrors}
        names={names}
      />
      {!valid ? (
        <ThemedText type="small" themeColor="textSecondary">
          Fix the lineup problems above to start the game.
        </ThemedText>
      ) : null}
      {startError ? <ErrorText>{startError}</ErrorText> : null}
      <PrimaryButton
        label="Start game"
        disabled={!valid}
        loading={pending}
        onPress={() => void onStart({ home: homeResult.slots, away: awayResult.slots }, seasonId)}
      />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Spacing.two, padding: Spacing.three, gap: Spacing.one },
});
