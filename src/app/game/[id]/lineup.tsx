import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { LineupBuilder, UseDefaultLineupButton } from '@/components/lineup-editor';
import { OTHER_LEAGUE_BODY, OTHER_LEAGUE_TITLE, ViewOnlyBadge } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  EmptyState,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { confirmDestructive } from '@/lib/confirm';
import {
  useGameRoster,
  useGameTeams,
  useLineupSlots,
  useSaveLineup,
  type GameTeams,
} from '@/lib/game-api';
import { saveLineupErrorMessage, validateDraft, type LineupSlot } from '@/lib/lineup';
import { draftFromSlots, eligiblePlayerIds, lineupCandidates } from '@/lib/lineup-candidates';
import { useLeague } from '@/lib/league-context';
import { usePermissions } from '@/lib/permissions';
import { usePlayers, type RosterPlayer } from '@/lib/roster-api';
import { goBackOr } from '@/lib/nav';

const NO_SLOTS: LineupSlot[] = [];
const LINEUP_LOCKED_TEXT = 'Lineups can be changed only while the game is scheduled.';
const POSTPONED_TEXT =
  'This game is postponed: its lineup can be cleared (to change its teams, say), but not set until it is rescheduled.';

/**
 * One team's starting lineup for a game (`?teamId=`). Whoever `canEditLineup` allows edits it
 * while the game is `scheduled`, from the team's roster in the game's own season, and saves it
 * with `save_lineup`; on a `postponed` game they may only clear it. Everyone else, and everyone
 * once the game is under way, sees the saved lineup read-only. The database decides in the end.
 */
export default function LineupScreen() {
  const { id, teamId } = useLocalSearchParams<{ id: string; teamId?: string }>();
  const game = useGameTeams(id);
  const saved = useLineupSlots(id);
  const { canEditLineup } = usePermissions();

  let title = 'Lineup';
  let body;
  if (game.isPending || saved.isPending) {
    body = <LoadingState />;
  } else if (!game.data || !saved.data) {
    const failed = [game, saved].filter((q) => q.isError);
    body = (
      <ListError
        message="Could not load the lineup."
        onRetry={() => failed.forEach((q) => void q.refetch())}
      />
    );
  } else if (!teamId || (teamId !== game.data.homeTeamId && teamId !== game.data.awayTeamId)) {
    body = <EmptyState title="Team not in this game" body="Open the lineup from the game's page." />;
  } else {
    const teamName = teamId === game.data.homeTeamId ? game.data.homeName : game.data.awayName;
    title = `${teamName} lineup`;
    const slots = saved.data[teamId] ?? NO_SLOTS;
    const mayEdit = canEditLineup(game.data, teamId);
    body =
      mayEdit && game.data.status === 'scheduled' ? (
        <EditLineup
          gameId={id}
          game={game.data}
          teamId={teamId}
          saved={slots}
          otherSaved={saved.data[teamId === game.data.homeTeamId ? game.data.awayTeamId : game.data.homeTeamId]}
        />
      ) : (
        <ReadOnlyLineup gameId={id} game={game.data} teamId={teamId} saved={slots} mayEdit={mayEdit} />
      );
  }

  return (
    <>
      <Stack.Screen options={{ title }} />
      {body}
    </>
  );
}

function EditLineup({
  gameId,
  game,
  teamId,
  saved,
  otherSaved,
}: {
  gameId: string;
  game: GameTeams;
  teamId: string;
  saved: LineupSlot[];
  otherSaved: LineupSlot[] | undefined;
}) {
  // The game's own season, never the current one: a game of another season picks from the
  // roster it is played with.
  const players = usePlayers(teamId, game.seasonId);
  if (players.isPending) return <LoadingState />;
  if (players.isError) {
    return <ListError message="Could not load the roster." onRetry={() => void players.refetch()} />;
  }
  return (
    <LineupForm
      gameId={gameId}
      teamId={teamId}
      saved={saved}
      candidates={lineupCandidates(players.data, game.seasonId)}
      otherSaved={otherSaved}
    />
  );
}

function LineupForm({
  gameId,
  teamId,
  saved,
  candidates,
  otherSaved,
}: {
  gameId: string;
  teamId: string;
  saved: LineupSlot[];
  candidates: RosterPlayer[];
  otherSaved: LineupSlot[] | undefined;
}) {
  const router = useRouter();
  const save = useSaveLineup(gameId, teamId);
  const inFlight = useRef(false);
  // The draft starts from the saved lineup once; players no longer offered leave their slot empty.
  const [start] = useState(() =>
    draftFromSlots(saved, new Set(candidates.map((p) => p.playerId)))
  );
  const [draft, setDraft] = useState(start.draft);
  // Counts uses of the default lineup: the builder starts over each time (see `openFirstUnfilled`).
  const [applied, setApplied] = useState(0);
  // The lineup this edit began from; the database refuses the save if it has changed since.
  const [expectedSlots] = useState(saved);
  const { slots, errors } = validateDraft(draft);

  const done = () => {
    goBackOr(router, `/game/${gameId}` as Href);
  };
  const send = (next: LineupSlot[]) => {
    if (inFlight.current) return;
    inFlight.current = true;
    save.mutate(
      { slots: next, expectedSlots },
      {
        onSuccess: done,
        onSettled: () => {
          inFlight.current = false;
        },
      }
    );
  };
  const clear = () => confirmClear(() => send([]));

  return (
    <FormScreen>
      {candidates.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">
          This team has no active players this season. Add some in the Rosters tab first.
        </ThemedText>
      ) : null}
      {start.dropped > 0 ? (
        <ThemedText themeColor="onSurfaceVariant">
          {start.dropped === 1
            ? "1 saved player is no longer on this team's roster. Pick someone for that slot."
            : `${start.dropped} saved players are no longer on this team's roster. Pick someone for those slots.`}
        </ThemedText>
      ) : null}

      <UseDefaultLineupButton
        teamId={teamId}
        value={draft}
        onChange={(next) => {
          setDraft(next);
          setApplied((n) => n + 1);
        }}
        eligible={eligiblePlayerIds(candidates, otherSaved)}
      />
      <LineupBuilder
        key={applied}
        openFirstUnfilled={applied > 0}
        candidates={candidates}
        value={draft}
        onChange={setDraft}
      />

      {save.isError ? <ErrorText>{saveLineupErrorMessage(save.error)}</ErrorText> : null}
      <PrimaryButton
        label="Save lineup"
        disabled={errors.length > 0}
        loading={save.isPending}
        onPress={() => send(slots)}
      />
      {saved.length > 0 ? (
        <SecondaryButton
          label="Clear lineup"
          destructive
          disabled={save.isPending}
          onPress={clear}
        />
      ) : null}
    </FormScreen>
  );
}

/** Asks before clearing a lineup, then calls `onConfirm`. */
function confirmClear(onConfirm: () => void) {
  confirmDestructive(
    {
      title: 'Clear this lineup?',
      message: 'Every batting slot is removed. You can set the lineup again until the game starts.',
      confirmLabel: 'Clear lineup',
    },
    onConfirm
  );
}

function ReadOnlyLineup({
  gameId,
  game,
  teamId,
  saved,
  mayEdit,
}: {
  gameId: string;
  game: GameTeams;
  teamId: string;
  saved: LineupSlot[];
  mayEdit: boolean;
}) {
  const theme = useTheme();
  const save = useSaveLineup(gameId, teamId);
  const mayClear = mayEdit && game.status === 'postponed' && saved.length > 0;
  // Names and jerseys of the players in the game, whoever has left the roster since.
  const roster = useGameRoster(gameId);
  const { activeLeague } = useLeague();
  const otherLeague = activeLeague !== null && game.leagueId !== activeLeague.id;

  return (
    <FormScreen>
      {!mayEdit ? <ViewOnlyBadge /> : null}
      {otherLeague ? (
        <View style={styles.note}>
          <ThemedText type="smallBold">{OTHER_LEAGUE_TITLE}</ThemedText>
          <ThemedText type="small" themeColor="onSurfaceVariant">
            {OTHER_LEAGUE_BODY}
          </ThemedText>
        </View>
      ) : null}
      {mayEdit && game.status !== 'scheduled' ? (
        <ThemedText themeColor="onSurfaceVariant">
          {game.status === 'postponed' ? POSTPONED_TEXT : LINEUP_LOCKED_TEXT}
        </ThemedText>
      ) : null}
      {saved.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">No lineup yet.</ThemedText>
      ) : (
        <View style={[styles.card, { backgroundColor: theme.surfaceContainer }]}>
          {saved.map((slot) => {
            const info = roster.data?.players.get(slot.player_id);
            const name = info?.name ?? 'Unknown player';
            const jersey = info?.jersey ? ` #${info.jersey}` : '';
            return (
              <ThemedText key={slot.batting_order}>
                {slot.batting_order}. {name}
                {jersey} · {slot.fielding_position}
              </ThemedText>
            );
          })}
        </View>
      )}
      {mayClear ? (
        <>
          {save.isError ? <ErrorText>{saveLineupErrorMessage(save.error)}</ErrorText> : null}
          <SecondaryButton
            label="Clear lineup"
            destructive
            loading={save.isPending}
            onPress={() => {
              if (!save.isPending) confirmClear(() => save.mutate({ slots: [], expectedSlots: saved }));
            }}
          />
        </>
      ) : null}
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  note: { gap: Spacing.xs },
  card: { borderRadius: Spacing.sm, padding: Spacing.md, gap: Spacing.xs },
});
