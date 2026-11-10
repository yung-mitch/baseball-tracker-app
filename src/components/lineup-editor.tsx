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
  SecondaryButton,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useDefaultLineup } from '@/lib/default-lineup-api';
import { applyDefaultLineup, MIN_LINEUP_SLOTS, validateDraft, type DraftSlot } from '@/lib/lineup';
import { eligiblePlayerIds, lineupCandidates } from '@/lib/lineup-candidates';
import { choiceOf, MAX_BATTERS, MIN_BATTERS, useNewGame, type Side } from '@/lib/new-game-store';
import { usePermissions } from '@/lib/permissions';
import { POSITIONS, usePlayers, useTeams, type RosterPlayer } from '@/lib/roster-api';
import { NO_SEASON_MESSAGE, useCurrentSeason } from '@/lib/season';
import { sideIsNameOnly, sideLabel, type SideChoice } from '@/lib/team-pick';

export function playerLabel(p: RosterPlayer): string {
  const name = `${p.firstName} ${p.lastName}`;
  return p.jerseyNumber ? `#${p.jerseyNumber} ${name}` : name;
}

function isPosition(value: string | null): value is (typeof POSITIONS)[number] {
  return POSITIONS.some((p) => p === value);
}

/**
 * The new-game flow's lineup step for one side: the gate, then either the lineup builder for a
 * rostered team (the roster of the current season, the season an ad-hoc game goes in) or, for a
 * name-only side (a typed name, or a `name_only` team), just the Batters stepper. The slots
 * themselves are `LineupBuilder`.
 */
export function LineupEditor({ side, nextHref }: { side: Side; nextHref: Href }) {
  const store = useNewGame();
  const { homeTeamId, awayTeamId } = store;
  const choice = choiceOf(store, side);
  const teams = useTeams();
  const { canEditLineup, canManageRoster } = usePermissions();

  // Reached without picking teams (a deep link or a reload): send them back to step one.
  const picked = (c: SideChoice) => c.teamId !== null || c.name.trim() !== '';
  if (!picked(choice)) return <PickTeamsFirst />;

  if (teams.isPending) return <LoadingState />;
  if (teams.isError) {
    return <ListError message="Could not load the teams." onRetry={() => void teams.refetch()} />;
  }
  if (sideIsNameOnly(choice, teams.data)) {
    return (
      <NameOnlyBatters
        side={side}
        label={sideLabel(choice, teams.data) ?? 'Team'}
        slots={side === 'home' ? store.homeSlots : store.awaySlots}
        onChange={(n) => store.setSlots(side, n)}
        nextHref={nextHref}
      />
    );
  }
  const teamId = choice.teamId;
  if (!teamId) return <PickTeamsFirst />;

  // There is no game row yet, so describe the draft game. Owners and scorers may edit either
  // lineup; the database checks it again when the game starts.
  const draft = {
    homeTeamId: homeTeamId ?? teamId,
    awayTeamId: awayTeamId ?? teamId,
  };
  if (!canEditLineup(draft, teamId)) {
    return (
      <NoAccess
        title="You can't edit this lineup"
        body="Only owners and scorers can set a lineup."
      />
    );
  }
  // Only owners put players on a roster, so "Add player" is theirs alone.
  return (
    <NewGameLineup
      side={side}
      teamId={teamId}
      nextHref={nextHref}
      canAddPlayer={canManageRoster(teamId)}
    />
  );
}

function PickTeamsFirst() {
  const router = useRouter();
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

/** A name-only side has no roster: the only choice is how many batters it sends up. */
function NameOnlyBatters({
  side,
  label,
  slots,
  onChange,
  nextHref,
}: {
  side: Side;
  label: string;
  slots: number;
  onChange: (slots: number) => void;
  nextHref: Href;
}) {
  const router = useRouter();
  return (
    <FormScreen>
      <View style={styles.heading}>
        <ThemedText type="subtitle">{label}</ThemedText>
        <ThemedText themeColor="onSurfaceVariant">{side === 'home' ? 'Home' : 'Away'} batting order</ThemedText>
      </View>
      <View style={styles.stepper}>
        <ThemedText type="smallBold">Batters</ThemedText>
        <View style={styles.stepperRow}>
          <SecondaryButton
            label="-"
            accessibilityLabel="Fewer batters"
            disabled={slots <= MIN_BATTERS}
            onPress={() => onChange(slots - 1)}
          />
          <View accessibilityLabel="Batters count" accessibilityValue={{ text: String(slots) }}>
            <ThemedText type="subtitle">{slots}</ThemedText>
          </View>
          <SecondaryButton
            label="+"
            accessibilityLabel="More batters"
            disabled={slots >= MAX_BATTERS}
            onPress={() => onChange(slots + 1)}
          />
        </View>
      </View>
      <PrimaryButton label="Next" onPress={() => router.push(nextHref)} />
    </FormScreen>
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
  // Counts uses of the default lineup: the builder starts over each time (see `openFirstUnfilled`).
  const [applied, setApplied] = useState(0);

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
            : 'This team has no players yet. Ask an owner to add some.'}
        </ThemedText>
      ) : null}

      <UseDefaultLineupButton
        teamId={teamId}
        value={lineup}
        onChange={(next) => {
          store.setLineup(side, next);
          setApplied((n) => n + 1);
        }}
        eligible={eligiblePlayerIds(candidates, undefined)}
      />
      <LineupBuilder
        key={applied}
        openFirstUnfilled={applied > 0}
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
 * "Use default lineup": shown only when the team has a default (D-112). Pressing it fills the
 * empty slots from it (`applyDefaultLineup`: filled slots and players already placed stay as they
 * are, anyone not in `eligible` is skipped). It never runs on its own.
 */
export function UseDefaultLineupButton({
  teamId,
  value,
  onChange,
  eligible,
}: {
  teamId: string;
  value: DraftSlot[];
  onChange: (next: DraftSlot[]) => void;
  eligible: ReadonlySet<string>;
}) {
  const defaults = useDefaultLineup(teamId);
  if (!defaults.data) return null;
  const slots = defaults.data;
  return (
    <SecondaryButton
      label="Use default lineup"
      onPress={() => onChange(applyDefaultLineup(value, slots, eligible))}
    />
  );
}

/**
 * A batting order builder, with no data of its own: numbered slots, each a player from
 * `candidates` and a position, plus adding and removing slots and the lineup's problems
 * (`validateDraft`). Used by the new-game flow and by a scheduled game's lineup screen, each of
 * which passes the candidates of the game's own season (`lineupCandidates`). `extraActions` sit
 * in the same row as Add extra hitter and Remove last extra hitter (the new-game flow's Add player).
 */
export function LineupBuilder({
  candidates,
  value,
  onChange,
  extraActions,
  showProblems = true,
  openFirstUnfilled = false,
}: {
  candidates: readonly RosterPlayer[];
  value: DraftSlot[];
  onChange: (next: DraftSlot[]) => void;
  extraActions?: ReactNode;
  /** Lists the lineup's problems under the slots. A default lineup may be partly filled, so its editor turns this off. */
  showProblems?: boolean;
  /**
   * Start with the first incomplete slot open (none when all are complete) instead of slot 1. The
   * caller remounts the builder (a `key`) after filling the lineup from outside, e.g. "Use default
   * lineup", so a slot that is now filled is not left open as if it had been empty.
   */
  openFirstUnfilled?: boolean;
}) {
  const theme = useTheme();
  const isFilled = (slot: DraftSlot) => Boolean(slot.player_id && slot.fielding_position);
  const [activeIndex, setActiveIndex] = useState<number | null>(() => {
    if (!openFirstUnfilled) return 0;
    const first = value.findIndex((slot) => !isFilled(slot));
    return first === -1 ? null : first;
  });
  // Whether the open slot already had a player and a position when it was opened. Only a slot
  // that was incomplete advances once it is complete; editing a filled slot never moves you on.
  const [openedFilled, setOpenedFilled] = useState(
    () => activeIndex !== null && isFilled(value[activeIndex])
  );

  const openSlot = (index: number | null) => {
    setActiveIndex(index);
    setOpenedFilled(index !== null && isFilled(value[index]));
  };

  const byId = new Map(candidates.map((p) => [p.playerId, p]));
  const { errors } = validateDraft(value);

  const patch = (index: number, change: Partial<DraftSlot>, advance = true) => {
    const next = value.map((slot, i) => (i === index ? { ...slot, ...change } : slot));
    onChange(next);
    if (!advance || openedFilled || !isFilled(next[index])) return;
    // Move to the first incomplete slot after this one, wrapping; close all when none is left.
    for (let step = 1; step < next.length; step++) {
      const candidate = (index + step) % next.length;
      if (!isFilled(next[candidate])) {
        openSlot(candidate);
        return;
      }
    }
    setActiveIndex(null);
  };

  const usedElsewhere = (index: number) =>
    new Set(value.flatMap((s, i) => (i !== index && s.player_id ? [s.player_id] : [])));

  const choosePlayer = (index: number, player: RosterPlayer) => {
    const slot = value[index];
    if (slot.player_id === player.playerId) {
      patch(index, { player_id: null }, false);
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
    setOpenedFilled(false);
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
              onPress={() => openSlot(open ? null : index)}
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
        <PrimaryButton label="Add extra hitter" onPress={addSlot} />
        {value.length > MIN_LINEUP_SLOTS ? (
          <PrimaryButton label="Remove last extra hitter" onPress={removeLastSlot} />
        ) : null}
        {extraActions}
      </View>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        Extra hitters bat but don&apos;t field (DH or EH).
      </ThemedText>

      {showProblems && errors.length > 0 ? (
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
  stepper: { gap: Spacing.sm },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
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
