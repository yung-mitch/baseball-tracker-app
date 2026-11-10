import { Stack, useLocalSearchParams, type Href } from 'expo-router';
import { useRef, useState } from 'react';

import { LineupBuilder } from '@/components/lineup-editor';
import { NoAccess } from '@/components/role-ui';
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
import { confirmDestructive } from '@/lib/confirm';
import {
  useClearDefaultLineup,
  useDefaultLineup,
  useSaveDefaultLineup,
} from '@/lib/default-lineup-api';
import {
  CLEAR_DEFAULT_LINEUP_FALLBACK,
  defaultLineupErrorMessage,
  emptyDraft,
  MIN_LINEUP_SLOTS,
  SMALL_ROSTER_MESSAGE,
  validateDraft,
  type DraftSlot,
} from '@/lib/lineup';
import { lineupCandidates } from '@/lib/lineup-candidates';
import { useGoBackOr } from '@/lib/nav';
import { usePermissions } from '@/lib/permissions';
import { usePlayers, useTeams, type RosterPlayer } from '@/lib/roster-api';
import { NO_SEASON_MESSAGE, useCurrentSeason } from '@/lib/season';

/**
 * A rostered team's default lineup (D-112): the batting order a scorer can drop into a game with
 * one tap. Owners and scorers (`canEditDefaultLineup`) build it from the team's current-season
 * roster and save or clear it; the database checks again. A name-only team has none.
 */
export default function DefaultLineupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { canEditDefaultLineup } = usePermissions();
  const teams = useTeams();
  const season = useCurrentSeason();
  const team = teams.data?.find((t) => t.id === id);
  const saved = useDefaultLineup(canEditDefaultLineup && team && team.kind !== 'name_only' ? id : null);
  const players = usePlayers(team && team.kind !== 'name_only' ? id : null, season.data?.id);

  let body;
  if (!canEditDefaultLineup) {
    body = (
      <NoAccess
        title="You can't set the default lineup"
        body="Only owners and scorers can set a team's default lineup."
      />
    );
  } else if (teams.isPending || season.isPending) {
    body = <LoadingState />;
  } else if (teams.isError) {
    body = <ListError message="Could not load the team." onRetry={() => void teams.refetch()} />;
  } else if (!team) {
    body = <EmptyState title="Team not found" body="This team is not in the league you are working in." />;
  } else if (team.kind === 'name_only') {
    body = (
      <EmptyState title="No default lineup" body="A team without a roster has no default lineup." />
    );
  } else if (saved.isPending) {
    body = <LoadingState />;
  } else if (season.isError || saved.isError) {
    body = (
      <ListError
        message="Could not load the default lineup."
        onRetry={() => {
          void season.refetch();
          void saved.refetch();
        }}
      />
    );
  } else if (!season.data) {
    body = <EmptyState title="No current season" body={NO_SEASON_MESSAGE} />;
  } else if (players.isPending) {
    body = <LoadingState />;
  } else if (players.isError) {
    body = <ListError message="Could not load the roster." onRetry={() => void players.refetch()} />;
  } else {
    const candidates = lineupCandidates(players.data, season.data.id);
    body =
      candidates.length < MIN_LINEUP_SLOTS ? (
        <EmptyState title="Roster too small" body={SMALL_ROSTER_MESSAGE} />
      ) : (
        <DefaultLineupForm teamId={id} saved={saved.data ?? null} candidates={candidates} />
      );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Default lineup' }} />
      {body}
    </>
  );
}

/** The saved slots as a draft: a player no longer on the roster leaves the slot empty, keeping its position. */
function startingDraft(saved: DraftSlot[] | null, offered: ReadonlySet<string>): DraftSlot[] {
  if (!saved) return emptyDraft();
  const draft = saved.map((slot) => ({
    player_id: slot.player_id && offered.has(slot.player_id) ? slot.player_id : null,
    fielding_position: slot.fielding_position,
  }));
  if (draft.length < MIN_LINEUP_SLOTS) draft.push(...emptyDraft(MIN_LINEUP_SLOTS - draft.length));
  return draft;
}

function DefaultLineupForm({
  teamId,
  saved,
  candidates,
}: {
  teamId: string;
  saved: DraftSlot[] | null;
  candidates: RosterPlayer[];
}) {
  const save = useSaveDefaultLineup();
  const clear = useClearDefaultLineup();
  const inFlight = useRef(false);
  const [draft, setDraft] = useState(() =>
    startingDraft(saved, new Set(candidates.map((p) => p.playerId)))
  );
  // Counted once, from what was saved against who is offered, so a slot cleared by hand is not miscounted.
  const [dropped] = useState(() => {
    const offered = new Set(candidates.map((p) => p.playerId));
    return (saved ?? []).filter((slot) => slot.player_id !== null && !offered.has(slot.player_id)).length;
  });
  // A default follows the same rule as a game lineup (D-116): all nine fielding positions, once each.
  const valid = validateDraft(draft).errors.length === 0;
  const busy = save.isPending || clear.isPending;

  const done = useGoBackOr(`/rosters/team/${teamId}` as Href);
  const run = (start: (options: { onSuccess: () => void; onSettled: () => void }) => void) => {
    if (inFlight.current) return;
    inFlight.current = true;
    start({
      onSuccess: done,
      onSettled: () => {
        inFlight.current = false;
      },
    });
  };

  return (
    <FormScreen>
      <ThemedText themeColor="onSurfaceVariant">
        Pick the usual batting order, with a player at each fielding position. Using it in a game fills
        only empty slots, and skips anyone who is not available.
      </ThemedText>
      {candidates.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">
          This team has no active players this season. Add some in the Rosters tab first.
        </ThemedText>
      ) : null}

      {dropped > 0 ? (
        <ThemedText themeColor="onSurfaceVariant">
          {dropped === 1
            ? "1 saved player is no longer on this team's roster. Pick someone for that slot."
            : `${dropped} saved players are no longer on this team's roster. Pick someone for those slots.`}
        </ThemedText>
      ) : null}

      <LineupBuilder candidates={candidates} value={draft} onChange={setDraft} />

      {save.isError ? <ErrorText>{defaultLineupErrorMessage(save.error)}</ErrorText> : null}
      {clear.isError ? (
        <ErrorText>{defaultLineupErrorMessage(clear.error, CLEAR_DEFAULT_LINEUP_FALLBACK)}</ErrorText>
      ) : null}
      <PrimaryButton
        label="Save"
        disabled={!valid || clear.isPending}
        loading={save.isPending}
        onPress={() => run((options) => save.mutate({ teamId, slots: draft }, options))}
      />
      {saved ? (
        <SecondaryButton
          label="Clear"
          destructive
          disabled={busy}
          onPress={() =>
            confirmDestructive(
              {
                title: 'Clear the default lineup?',
                message: 'The team will have no default lineup until you save one again.',
                confirmLabel: 'Clear',
              },
              () => run((options) => clear.mutate({ teamId }, options))
            )
          }
        />
      ) : null}
    </FormScreen>
  );
}
