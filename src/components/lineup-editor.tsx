import { useRouter, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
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
import { lineupCandidates } from '@/lib/lineup-candidates';
import { useNewGame, type Side } from '@/lib/new-game-store';
import { usePermissions } from '@/lib/permissions';
import { POSITIONS, usePlayers, useTeams, type RosterPlayer } from '@/lib/roster-api';
import { NO_SEASON_MESSAGE, useCurrentSeason } from '@/lib/season';

export function playerLabel(p: RosterPlayer): string {
  const name = `${p.firstName} ${p.lastName}`;
  return p.jerseyNumber ? `#${p.jerseyNumber} ${name}` : name;
}

function isPosition(value: string | null): value is (typeof POSITIONS)[number] {
  return POSITIONS.some((p) => p === value);
}

/**
 * The new-game flow's lineup step for one side: the gate, the team's roster in the current
 * season (the season an ad-hoc game goes in), and Next. The slots themselves are `LineupBuilder`.
 */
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
        // The lineup has nothing to build on without teams; replace so Back does not return to the dead end.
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
    <NewGameLineup
      side={side}
      teamId={teamId}
      nextHref={nextHref}
      canAddPlayer={canManageRoster(teamId)}
    />
  );
}

function NewGameLineup({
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
  const store = useNewGame();
  const lineup = side === 'home' ? store.homeLineup : store.awayLineup;

  const teams = useTeams();
  const season = useCurrentSeason();
  const seasonId = season.data?.id ?? null;
  // An ad-hoc game goes in the current season, so its lineups pick from that season's roster;
  // the confirm step and `useStartGame` check the season has not changed since.
  const players = usePlayers(teamId, seasonId ?? undefined);

  if (season.isPending) return <LoadingState />;
  if (season.isError) {
    return (
      <ListError message="Could not load the current season." onRetry={() => void season.refetch()} />
    );
  }
  if (!seasonId) {
    return <EmptyState title="No current season" body={NO_SEASON_MESSAGE} />;
  }
  if (players.isPending) return <LoadingState />;
  if (players.isError) {
    return <ListError message="Could not load the roster." onRetry={() => void players.refetch()} />;
  }

  const candidates = lineupCandidates(players.data, seasonId);
  const teamName = teams.data?.find((t) => t.id === teamId)?.name ?? 'Team';
  const sideLabel = side === 'home' ? 'Home' : 'Away';
  const { errors } = validateDraft(lineup);

  const addPlayer = () =>
    router.push({ pathname: '/new-game/new-player', params: { teamId } } as unknown as Href);

  return (
    <FormScreen>
      <View style={styles.heading}>
        <ThemedText type="subtitle">{teamName}</ThemedText>
        <ThemedText themeColor="onSurfaceVariant">{sideLabel} batting order</ThemedText>
      </View>

      {candidates.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">
          {canAddPlayer
            ? 'This team has no players yet. Add one to start the lineup.'
            : 'This team has no players yet. Ask a league admin or the team manager to add some.'}
        </ThemedText>
      ) : null}

      <LineupBuilder
        candidates={candidates}
        value={lineup}
        onChange={(next) => store.setLineup(side, next)}
        extraActions={canAddPlayer ? <PrimaryButton label="Add player" onPress={addPlayer} /> : null}
      />
      <PrimaryButton label="Next" disabled={errors.length > 0} onPress={() => router.push(nextHref)} />
    </FormScreen>
  );
}

/**
 * A batting order builder, with no data of its own: numbered slots, each a player from
 * `candidates` and a position, plus adding and removing slots and the lineup's problems
 * (`validateDraft`). Used by the new-game flow and by a scheduled game's lineup screen, each of
 * which passes the candidates of the game's own season (`lineupCandidates`). `extraActions` sit
 * in the same row as Add slot and Remove last slot (the new-game flow's Add player).
 */
export function LineupBuilder({
  candidates,
  value,
  onChange,
  extraActions,
}: {
  candidates: readonly RosterPlayer[];
  value: DraftSlot[];
  onChange: (next: DraftSlot[]) => void;
  extraActions?: ReactNode;
}) {
  const theme = useTheme();
  const [activeIndex, setActiveIndex] = useState<number | null>(0);

  const byId = new Map(candidates.map((p) => [p.playerId, p]));
  const { errors } = validateDraft(value);

  const patch = (index: number, change: Partial<DraftSlot>) =>
    onChange(value.map((slot, i) => (i === index ? { ...slot, ...change } : slot)));

  const usedElsewhere = (index: number) =>
    new Set(value.flatMap((s, i) => (i !== index && s.player_id ? [s.player_id] : [])));

  const choosePlayer = (index: number, player: RosterPlayer) => {
    const slot = value[index];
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
    onChange([...value, { player_id: null, fielding_position: null }]);
    setActiveIndex(value.length);
  };
  const removeLastSlot = () => {
    onChange(value.slice(0, -1));
    setActiveIndex((current) => (current !== null && current >= value.length - 1 ? null : current));
  };

  return (
    <>
      {value.map((slot, index) => {
        const player = slot.player_id ? byId.get(slot.player_id) : undefined;
        const open = activeIndex === index;
        const summary = player
          ? `${index + 1}. ${player.firstName} ${player.lastName} · ${slot.fielding_position ?? 'position needed'}`
          : `${index + 1}. Choose a player`;
        const taken = usedElsewhere(index);
        const available = candidates.filter((p) => !taken.has(p.playerId));

        return (
          <View key={index} style={[styles.slot, { backgroundColor: theme.surfaceContainer }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Batting slot ${index + 1}`}
              accessibilityHint={open ? 'Collapse this slot' : 'Edit this slot'}
              accessibilityState={{ expanded: open }}
              onPress={() => setActiveIndex(open ? null : index)}
              style={styles.slotHeader}>
              <ThemedText style={{ fontWeight: '600' }}>{summary}</ThemedText>
              <ThemedText themeColor="onSurfaceVariant">{open ? 'Done' : 'Edit'}</ThemedText>
            </Pressable>

            {open ? (
              <View style={styles.slotBody}>
                <ThemedText type="smallBold">Player</ThemedText>
                {available.length === 0 ? (
                  <ThemedText type="small" themeColor="onSurfaceVariant">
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
                          { backgroundColor: selected ? theme.primaryContainer : theme.surface },
                          pressed && styles.dim,
                        ]}>
                        <ThemedText style={{ color: selected ? theme.onPrimaryFill : theme.onSurface }}>
                          {playerLabel(p)}
                        </ThemedText>
                        {p.primaryPosition ? (
                          <ThemedText
                            type="small"
                            style={{ color: selected ? theme.onPrimaryFill : theme.onSurfaceVariant }}>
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
          disabled={value.length <= MIN_LINEUP_SLOTS}
          onPress={removeLastSlot}
        />
        {extraActions}
      </View>

      {errors.length > 0 ? (
        <View style={styles.errors}>
          {errors.map((message) => (
            <ErrorText key={message}>{message}</ErrorText>
          ))}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  heading: { gap: Spacing.xs },
  slot: { borderRadius: Spacing.sm, overflow: 'hidden' },
  slotHeader: {
    minHeight: MIN_TOUCH,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  slotBody: { padding: Spacing.md, paddingTop: Spacing.xs, gap: Spacing.sm },
  playerRow: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  actions: { gap: Spacing.sm },
  errors: { gap: Spacing.xs },
  dim: { opacity: 0.5 },
});
