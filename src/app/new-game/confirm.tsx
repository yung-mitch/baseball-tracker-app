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
import { validateDraft, type DraftSlot, type LineupSlot } from '@/lib/lineup';
import { useNewGame } from '@/lib/new-game-store';
import { usePlayers, useTeams } from '@/lib/roster-api';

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
      onStart={async (lineups) => {
        if (inFlight.current) return;
        inFlight.current = true;
        setStartError(null);
        try {
          const gameId = await startGame.mutateAsync({
            homeTeamId,
            awayTeamId,
            homeLineup: lineups.home,
            awayLineup: lineups.away,
          });
          // `/game/[id]` arrives with the scoring screen; replace closes the modal.
          router.replace(`/game/${gameId}` as Href);
          store.reset();
        } catch (e) {
          setStartError(e instanceof Error ? e.message : 'Could not start the game.');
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
  onStart: (lineups: { home: LineupSlot[]; away: LineupSlot[] }) => Promise<void>;
}) {
  const awayPlayers = usePlayers(away.teamId);
  const homePlayers = usePlayers(home.teamId);

  if (awayPlayers.isPending || homePlayers.isPending) return <LoadingState />;
  const failed = awayPlayers.isError ? awayPlayers : homePlayers.isError ? homePlayers : null;
  if (failed?.isError) {
    return (
      <ListError
        message={failed.error.message}
        onRetry={() => {
          void awayPlayers.refetch();
          void homePlayers.refetch();
        }}
      />
    );
  }

  const names = new Map<string, string>();
  for (const p of [...(awayPlayers.data ?? []), ...(homePlayers.data ?? [])]) {
    names.set(p.playerId, `${p.firstName} ${p.lastName}`);
  }

  const awayResult = validateDraft(away.draft);
  const homeResult = validateDraft(home.draft);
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
        onPress={() => void onStart({ home: homeResult.slots, away: awayResult.slots })}
      />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: Spacing.two, padding: Spacing.three, gap: Spacing.one },
});
