import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ChipGroup,
  EmptyState,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  MIN_TOUCH,
  PrimaryButton,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { MIN_LINEUP_SLOTS, validateDraft, type DraftSlot } from '@/lib/lineup';
import { useNewGame, type Side } from '@/lib/new-game-store';
import { usePermissions } from '@/lib/permissions';
import { POSITIONS, usePlayers, useTeams, type RosterPlayer } from '@/lib/roster-api';

export function playerLabel(p: RosterPlayer): string {
  const name = `${p.firstName} ${p.lastName}`;
  return p.jerseyNumber ? `#${p.jerseyNumber} ${name}` : name;
}

function isPosition(value: string | null): value is (typeof POSITIONS)[number] {
  return POSITIONS.some((p) => p === value);
}

/** One side's batting order builder: numbered slots, each with a roster player and a position. */
export function LineupEditor({ side, nextHref }: { side: Side; nextHref: Href }) {
  const router = useRouter();
  const { homeTeamId, awayTeamId } = useNewGame();
  const teamId = side === 'home' ? homeTeamId : awayTeamId;
  const { canEditLineup, canManageRoster } = usePermissions();

  // Reached without picking teams (a deep link or a reload): send them back to step one.
  if (!teamId) {
    return (
      <EmptyState
        title="Pick your teams first"
        body="Choose the home and away teams before building a lineup."
        actionLabel="Choose teams"
        onAction={() => router.replace('/new-game/teams')}
      />
    );
  }
  // There is no game row yet, so describe the draft game: home is the default scorer. League
  // staff create games, so this normally holds; the database checks it again when the game starts.
  const draft = {
    scorerTeamId: homeTeamId ?? teamId,
    homeTeamId: homeTeamId ?? teamId,
    awayTeamId: awayTeamId ?? teamId,
  };
  if (!canEditLineup(draft, teamId)) {
    return (
      <NoAccess
        title="You can't edit this lineup"
        body="Only league staff and the team's own staff can set a lineup."
      />
    );
  }
  return (
    <LineupBuilder
      side={side}
      teamId={teamId}
      nextHref={nextHref}
      canAddPlayer={canManageRoster(teamId)}
    />
  );
}

function LineupBuilder({
  side,
  teamId,
  nextHref,
  canAddPlayer,
}: {
  side: Side;
  teamId: string;
  nextHref: Href;
  canAddPlayer: boolean;
}) {
  const router = useRouter();
  const theme = useTheme();
  const store = useNewGame();
  const lineup = side === 'home' ? store.homeLineup : store.awayLineup;
  const [activeIndex, setActiveIndex] = useState<number | null>(0);

  const teams = useTeams();
  const players = usePlayers(teamId);

  if (players.isPending) return <LoadingState />;
  if (players.isError) {
    return <ListError message={players.error.message} onRetry={() => void players.refetch()} />;
  }

  const roster = players.data;
  const teamName = teams.data?.find((t) => t.id === teamId)?.name ?? 'Team';
  const sideLabel = side === 'home' ? 'Home' : 'Away';
  const byId = new Map(roster.map((p) => [p.playerId, p]));
  const { errors } = validateDraft(lineup);

  const update = (next: DraftSlot[]) => store.setLineup(side, next);
  const patch = (index: number, change: Partial<DraftSlot>) =>
    update(lineup.map((slot, i) => (i === index ? { ...slot, ...change } : slot)));

  const usedElsewhere = (index: number) =>
    new Set(lineup.flatMap((s, i) => (i !== index && s.player_id ? [s.player_id] : [])));

  const choosePlayer = (index: number, player: RosterPlayer) => {
    const slot = lineup[index];
    if (slot.player_id === player.playerId) {
      patch(index, { player_id: null });
      return;
    }
    // Suggest the player's usual position, but never overwrite one already chosen.
    const suggested =
      !slot.fielding_position && isPosition(player.primaryPosition) ? player.primaryPosition : null;
    patch(index, {
      player_id: player.playerId,
      ...(suggested ? { fielding_position: suggested } : {}),
    });
  };

  const addSlot = () => {
    update([...lineup, { player_id: null, fielding_position: null }]);
    setActiveIndex(lineup.length);
  };
  const removeLastSlot = () => {
    update(lineup.slice(0, -1));
    setActiveIndex((current) => (current !== null && current >= lineup.length - 1 ? null : current));
  };

  const addPlayer = () =>
    router.push({ pathname: '/new-game/new-player', params: { teamId } } as unknown as Href);

  return (
    <FormScreen>
      <View style={styles.heading}>
        <ThemedText type="subtitle">{teamName}</ThemedText>
        <ThemedText themeColor="textSecondary">{sideLabel} batting order</ThemedText>
      </View>

      {roster.length === 0 ? (
        <ThemedText themeColor="textSecondary">
          {canAddPlayer
            ? 'This team has no players yet. Add one to start the lineup.'
            : 'This team has no players yet. Ask a league admin or the team manager to add some.'}
        </ThemedText>
      ) : null}

      {lineup.map((slot, index) => {
        const player = slot.player_id ? byId.get(slot.player_id) : undefined;
        const open = activeIndex === index;
        const summary = player
          ? `${index + 1}. ${player.firstName} ${player.lastName} · ${slot.fielding_position ?? 'position needed'}`
          : `${index + 1}. Choose a player`;
        const taken = usedElsewhere(index);
        const available = roster.filter((p) => !taken.has(p.playerId));

        return (
          <View key={index} style={[styles.slot, { backgroundColor: theme.backgroundElement }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Batting slot ${index + 1}`}
              accessibilityHint={open ? 'Collapse this slot' : 'Edit this slot'}
              accessibilityState={{ expanded: open }}
              onPress={() => setActiveIndex(open ? null : index)}
              style={styles.slotHeader}>
              <ThemedText style={{ fontWeight: '600' }}>{summary}</ThemedText>
              <ThemedText themeColor="textSecondary">{open ? 'Done' : 'Edit'}</ThemedText>
            </Pressable>

            {open ? (
              <View style={styles.slotBody}>
                <ThemedText type="smallBold">Player</ThemedText>
                {available.length === 0 ? (
                  <ThemedText type="small" themeColor="textSecondary">
                    Every player on this roster is already in the lineup.
                  </ThemedText>
                ) : (
                  available.map((p) => {
                    const selected = p.playerId === slot.player_id;
                    return (
                      <Pressable
                        key={p.playerId}
                        accessibilityRole="radio"
                        accessibilityLabel={`Slot ${index + 1} player ${playerLabel(p)}`}
                        accessibilityState={{ selected }}
                        onPress={() => choosePlayer(index, p)}
                        style={({ pressed }) => [
                          styles.playerRow,
                          { backgroundColor: selected ? theme.accent : theme.background },
                          pressed && styles.dim,
                        ]}>
                        <ThemedText style={{ color: selected ? '#ffffff' : theme.text }}>
                          {playerLabel(p)}
                        </ThemedText>
                        {p.primaryPosition ? (
                          <ThemedText
                            type="small"
                            style={{ color: selected ? '#ffffff' : theme.textSecondary }}>
                            {p.primaryPosition}
                          </ThemedText>
                        ) : null}
                      </Pressable>
                    );
                  })
                )}
                <ChipGroup
                  label={`Position for slot ${index + 1}`}
                  options={POSITIONS}
                  value={isPosition(slot.fielding_position) ? slot.fielding_position : null}
                  onChange={(next) => patch(index, { fielding_position: next })}
                />
              </View>
            ) : null}
          </View>
        );
      })}

      <View style={styles.actions}>
        <PrimaryButton label="Add slot" onPress={addSlot} />
        <PrimaryButton
          label="Remove last slot"
          disabled={lineup.length <= MIN_LINEUP_SLOTS}
          onPress={removeLastSlot}
        />
        {canAddPlayer ? <PrimaryButton label="Add player" onPress={addPlayer} /> : null}
      </View>

      {errors.length > 0 ? (
        <View style={styles.errors}>
          {errors.map((message) => (
            <ErrorText key={message}>{message}</ErrorText>
          ))}
        </View>
      ) : null}

      <PrimaryButton label="Next" disabled={errors.length > 0} onPress={() => router.push(nextHref)} />
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  heading: { gap: Spacing.one },
  slot: { borderRadius: Spacing.two, overflow: 'hidden' },
  slotHeader: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  slotBody: { padding: Spacing.three, paddingTop: Spacing.one, gap: Spacing.two },
  playerRow: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.two,
  },
  actions: { gap: Spacing.two },
  errors: { gap: Spacing.one },
  dim: { opacity: 0.5 },
});
