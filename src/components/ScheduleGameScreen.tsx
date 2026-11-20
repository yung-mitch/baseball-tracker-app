import { Stack, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { MonthGrid } from '@/components/MonthGrid';
import { NoAccess, OTHER_LEAGUE_BODY, OTHER_LEAGUE_TITLE } from '@/components/role-ui';
import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import {
  ChipGroup,
  EmptyState,
  ErrorText,
  FormScreen,
  HeaderButton,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  SelectField,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useGameTeams, type GameTeams } from '@/lib/game-api';
import { quarterHourTimes } from '@/lib/calendar';
import { newId } from '@/lib/ids';
import { useLeagueDetails } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { usePermissions } from '@/lib/permissions';
import { useTeams, type Team } from '@/lib/roster-api';
import {
  canChangeTeams,
  fromUtcIso,
  isUsableTimeZone,
  MAX_VENUE_LENGTH,
  scheduleErrorMessage,
  timeLabel,
  unusableTimeZoneMessage,
  validateScheduleInput,
  type ScheduleInput,
  type ScheduleInputErrors,
} from '@/lib/schedule';
import { useScheduleGame, useUpdateScheduledGame } from '@/lib/schedule-api';
import { MAX_TEAM_NAME_LENGTH, useCreateNameOnlyTeam } from '@/lib/team-api';
import { useSeasons } from '@/lib/seasons-api';
import { useGoBackOr } from '@/lib/nav';

/** The modal's Cancel button, on every state of the screen (a modal has no other way out on web). */
function CancelHeader({ gameId }: { gameId?: string }) {
  const goBack = useGoBackOr(gameId ? (`/game/${gameId}` as Href) : '/games');
  return (
    <Stack.Screen options={{ headerLeft: () => <HeaderButton label="Cancel" onPress={() => goBack()} /> }} />
  );
}

/**
 * Adds a name-only team (an opponent with no roster) from the form and hands back its id to pick.
 * Owners only, like the rest of the screen.
 */
function NewNameOnlyTeam({
  side,
  onCreated,
  onCancel,
}: {
  side: string;
  onCreated: (teamId: string) => void;
  onCancel: () => void;
}) {
  const create = useCreateNameOnlyTeam();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const add = async () => {
    setError(null);
    try {
      const id = await create.mutateAsync({ name });
      onCreated(id);
    } catch (e) {
      setError(scheduleErrorMessage(e, 'Could not add the team.'));
    }
  };
  return (
    <View style={styles.field}>
      <ThemedText type="smallBold">{`New name-only team for ${side}`}</ThemedText>
      <TextField
        label="Team name"
        value={name}
        onChangeText={(text) => {
          setName(text);
          setError(null);
        }}
        placeholder="Visitors"
        maxLength={MAX_TEAM_NAME_LENGTH}
        autoCapitalize="words"
        autoCorrect={false}
        error={error}
      />
      <PrimaryButton label="Add team" loading={create.isPending} disabled={name.trim() === ''} onPress={() => void add()} />
      <SecondaryButton label="Cancel" accessibilityLabel="Cancel new team" onPress={onCancel} />
    </View>
  );
}

type PickTeam = Pick<Team, 'id' | 'name' | 'abbreviation' | 'primaryColor'> & { kind?: Team['kind'] };

/** The dropdown option that opens the new name-only team form instead of picking a team. */
const NEW_TEAM = '__new_team__';

/** One side of the matchup: its badge, a dropdown of the league's teams, and its error. */
function MatchupSide({
  label,
  teams,
  value,
  onChange,
  onNewTeam,
  error,
}: {
  label: string;
  teams: readonly PickTeam[];
  value: string;
  onChange: (teamId: string) => void;
  onNewTeam?: () => void;
  error?: string;
}) {
  const theme = useTheme();
  const team = teams.find((t) => t.id === value);
  const names = new Map(teams.map((t) => [t.id, t.name]));
  const options = [...teams.map((t) => t.id), ...(onNewTeam ? [NEW_TEAM] : [])];
  return (
    <View style={styles.side}>
      <View style={[styles.sideBadge, { backgroundColor: theme.surfaceContainer }]}>
        {team ? (
          <TeamBadge team={team} size="lg" />
        ) : (
          <ThemedText type="headlineSm" themeColor="onSurfaceVariant" aria-hidden>
            ?
          </ThemedText>
        )}
      </View>
      <SelectField
        label={label}
        options={options}
        value={team ? team.id : null}
        onChange={(next) => {
          if (next === NEW_TEAM) onNewTeam?.();
          else if (next) onChange(next);
        }}
        formatLabel={(id) => (id === NEW_TEAM ? 'New name-only team…' : (names.get(id) ?? 'Team'))}
        placeholder="Pick a team"
      />
      {team?.kind === 'name_only' ? (
        <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.centered}>
          Name only
        </ThemedText>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

/**
 * The matchup head to head (D-159): away on the left, home on the right, "@" between them. Each
 * side is a dropdown; with `allowNewTeam` its last option adds a name-only team and picks it there.
 */
function MatchupPicker({
  teams,
  awayTeamId,
  homeTeamId,
  onChange,
  errors,
  allowNewTeam = false,
}: {
  teams: readonly PickTeam[];
  awayTeamId: string;
  homeTeamId: string;
  onChange: (next: { awayTeamId?: string; homeTeamId?: string }) => void;
  errors: { awayTeamId?: string; homeTeamId?: string };
  allowNewTeam?: boolean;
}) {
  const [adding, setAdding] = useState<'away' | 'home' | null>(null);
  return (
    <View style={styles.field}>
      <View style={styles.matchup}>
        <MatchupSide
          label="Away team"
          teams={teams}
          value={awayTeamId}
          onChange={(id) => onChange({ awayTeamId: id })}
          onNewTeam={allowNewTeam ? () => setAdding('away') : undefined}
          error={errors.awayTeamId}
        />
        <ThemedText type="headlineSm" themeColor="onSurfaceVariant" style={styles.at} aria-hidden>
          @
        </ThemedText>
        <MatchupSide
          label="Home team"
          teams={teams}
          value={homeTeamId}
          onChange={(id) => onChange({ homeTeamId: id })}
          onNewTeam={allowNewTeam ? () => setAdding('home') : undefined}
          error={errors.homeTeamId}
        />
      </View>
      {adding ? (
        <NewNameOnlyTeam
          key={adding}
          side={adding}
          onCreated={(id) => {
            onChange(adding === 'away' ? { awayTeamId: id } : { homeTeamId: id });
            setAdding(null);
          }}
          onCancel={() => setAdding(null)}
        />
      ) : null}
    </View>
  );
}

/** The time list opens here when no time is picked yet: early evening, when most games start. */
const SUGGESTED_TIME = '17:00';

type Mode =
  | { kind: 'create' }
  | { kind: 'edit'; game: GameTeams & { id: string } }
  | { kind: 'reschedule'; game: GameTeams & { id: string } };

/** The form for a new game, an edit, or rescheduling a postponed game. */
function ScheduleForm({ mode, timeZone, teams }: { mode: Mode; timeZone: string; teams: Team[] }) {
  const seasons = useSeasons();
  const schedule = useScheduleGame();
  const update = useUpdateScheduledGame();
  // One id per form, so pressing "Schedule game" again after a lost response cannot add a second game.
  const [gameId] = useState(newId);
  const goBack = useGoBackOr(mode.kind === 'create' ? '/games' : (`/game/${mode.game.id}` as Href));

  const game = mode.kind === 'create' ? null : mode.game;
  const teamsEditable = game === null || canChangeTeams(game.status);
  const local = game?.scheduledAt ? fromUtcIso(game.scheduledAt, timeZone) : null;
  // Only an edit may leave the date and time blank: the game then stays (or becomes) unscheduled.
  const allowUnscheduled = mode.kind === 'edit';

  const [form, setForm] = useState<ScheduleInput>(() => ({
    // A new game opens on today's date in the league's zone; an unscheduled game opens blank.
    date: local?.date ?? (game ? '' : fromUtcIso(new Date().toISOString(), timeZone).date),
    time: local?.time ?? '',
    homeTeamId: game?.homeTeamId ?? '',
    awayTeamId: game?.awayTeamId ?? '',
    venue: game?.venue ?? '',
  }));
  // The picker's month. The time is one dropdown of quarter hours (D-151); an existing game's
  // time off the quarter hour stays on offer.
  const [timeOptions] = useState(() => quarterHourTimes(local?.time));
  const [view, setView] = useState(() => {
    const [year, month] = (form.date || fromUtcIso(new Date().toISOString(), timeZone).date).split('-').map(Number);
    return { year, month };
  });
  /** null: the game's season (an edit) or the league's current season (a new game). */
  const [seasonPick, setSeasonPick] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const errors: ScheduleInputErrors = checked ? (validateScheduleInput(form, { allowUnscheduled }).errors ?? {}) : {};
  const edit = (patch: Partial<ScheduleInput>) => {
    setSaveError(null);
    setForm((f) => ({ ...f, ...patch }));
  };

  const clearWhen = () => edit({ date: '', time: '' });

  const liveSeasons = (seasons.data ?? []).filter((s) => !s.archivedAt);
  const currentSeasonId = liveSeasons.find((s) => s.isCurrent)?.id ?? null;
  const shownSeason = seasonPick ?? game?.seasonId ?? currentSeasonId;
  const seasonNames = new Map(
    (seasons.data ?? []).map((s) => [s.id, s.archivedAt ? `${s.name} (archived)` : s.name])
  );
  const seasonOptions = liveSeasons.map((s) => s.id);
  // An edited game keeps its own season on offer even if it was archived since (leaving it there
  // is allowed; moving a game into an archived season is not).
  if (game && !seasonOptions.includes(game.seasonId)) seasonOptions.push(game.seasonId);

  const pending = schedule.isPending || update.isPending;

  async function onSave() {
    setChecked(true);
    setSaveError(null);
    if (validateScheduleInput(form, { allowUnscheduled }).errors || pending) return;
    try {
      if (game === null) {
        await schedule.mutateAsync({ id: gameId, ...form, timeZone, seasonId: seasonPick });
      } else {
        await update.mutateAsync({
          ...form,
          gameId: game.id,
          status: game.status,
          timeZone,
          seasonId: seasonPick ?? game.seasonId,
          reschedule: mode.kind === 'reschedule',
        });
      }
      goBack();
    } catch (e) {
      setSaveError(scheduleErrorMessage(e, 'Could not save the game.'));
    }
  }

  const label = mode.kind === 'create' ? 'Schedule game' : mode.kind === 'reschedule' ? 'Reschedule' : 'Save';
  const title = mode.kind === 'create' ? 'Schedule a game' : mode.kind === 'reschedule' ? 'Reschedule game' : 'Edit game';

  return (
    <FormScreen>
      <Stack.Screen options={{ title }} />
      {mode.kind === 'reschedule' ? (
        <ThemedText themeColor="onSurfaceVariant">
          Pick the new date and time. The game goes back on the schedule as Scheduled.
        </ThemedText>
      ) : null}
      {teamsEditable ? (
        <>
          {seasonOptions.length > 0 ? (
            <ChipGroup
              label="Season"
              options={seasonOptions}
              value={shownSeason}
              onChange={(id) => id && setSeasonPick(id)}
              allowClear={false}
              formatLabel={(id) => seasonNames.get(id) ?? 'This season'}
            />
          ) : null}
          <MatchupPicker
            teams={teams}
            awayTeamId={form.awayTeamId}
            homeTeamId={form.homeTeamId}
            onChange={edit}
            errors={errors}
            allowNewTeam
          />
        </>
      ) : game ? (
        <View style={styles.field}>
          <ThemedText type="smallBold">
            {game.awayName} at {game.homeName}
          </ThemedText>
          <ThemedText type="small" themeColor="onSurfaceVariant">
            The game is under way or over, so only its date, time and venue can be corrected.
          </ThemedText>
        </View>
      ) : null}
      <View style={styles.field}>
        <ThemedText type="labelSm" themeColor="onSurfaceVariant">
          Date
        </ThemedText>
        <MonthGrid
          year={view.year}
          month={view.month}
          selected={form.date || null}
          onSelect={(date) => edit({ date })}
          onMonthChange={setView}
        />
        {errors.date ? <ErrorText>{errors.date}</ErrorText> : null}
      </View>
      <SelectField
        label="Time"
        options={timeOptions}
        value={form.time || null}
        onChange={(time) => edit({ time: time ?? '' })}
        formatLabel={timeLabel}
        placeholder="Pick a time"
        scrollToWhenEmpty={SUGGESTED_TIME}
      />
      {errors.time ? <ErrorText>{errors.time}</ErrorText> : null}
      <ThemedText type="small" themeColor="onSurfaceVariant">
        In the league&apos;s time zone, {timeZone}.
        {allowUnscheduled ? ' To keep the game unscheduled, clear the date and time.' : ''}
      </ThemedText>
      {allowUnscheduled ? <SecondaryButton label="Clear date and time" onPress={clearWhen} /> : null}
      <TextField
        label="Venue (optional)"
        value={form.venue}
        onChangeText={(venue) => edit({ venue })}
        placeholder="Memorial Field"
        maxLength={MAX_VENUE_LENGTH}
        error={errors.venue}
      />
      {saveError ? <ErrorText>{saveError}</ErrorText> : null}
      <PrimaryButton label={label} loading={pending} onPress={() => void onSave()} />
    </FormScreen>
  );
}

/** Loads the game to edit or reschedule, and refuses one that this screen can't change. */
function EditGame({ gameId, reschedule, timeZone, teams }: { gameId: string; reschedule: boolean; timeZone: string; teams: Team[] }) {
  const game = useGameTeams(gameId);
  const { activeLeague } = useLeague();
  if (game.isPending) return <LoadingState />;
  if (!game.data) return <ListError message="Couldn't load the game." onRetry={() => void game.refetch()} />;
  if (activeLeague && game.data.leagueId !== activeLeague.id) {
    return <EmptyState title={OTHER_LEAGUE_TITLE} body={OTHER_LEAGUE_BODY} />;
  }
  if (reschedule && game.data.status !== 'postponed') {
    return (
      <EmptyState
        title="This game is no longer postponed"
        body="Someone has changed it since. Go back to the game to see where it stands."
      />
    );
  }
  const data = { ...game.data, id: gameId };
  return (
    <ScheduleForm
      mode={reschedule ? { kind: 'reschedule', game: data } : { kind: 'edit', game: data }}
      timeZone={timeZone}
      teams={teams}
    />
  );
}

/**
 * Schedules a game, edits one (`gameId`), or reschedules a postponed one (`reschedule`). League
 * staff only (`canManageLeague`, mirroring `games_insert` and `games_update_guard`); anyone else
 * who lands here (a deep link) gets a notice. Dates and times are typed in the league's time zone
 * with a month grid and 12-hour controls (D-37, D-110) and stored as UTC.
 */
export function ScheduleGameScreen({ gameId, reschedule = false }: { gameId?: string; reschedule?: boolean }) {
  const router = useRouter();
  const { canManageLeague } = usePermissions();
  const league = useLeagueDetails();
  const teams = useTeams();

  if (!canManageLeague) {
    return (
      <>
        <CancelHeader gameId={gameId} />
        <NoAccess
          title="You can't schedule games"
          body="Only owners can schedule games and change their dates, times and venues."
          backLabel="Back to games"
          fallbackHref={'/games' as Href}
        />
      </>
    );
  }
  let body;
  if (league.isPending || teams.isPending) {
    body = <LoadingState />;
  } else if (!league.data) {
    body = <ListError message="Couldn't load the league's time zone." onRetry={() => void league.refetch()} />;
  } else if (!teams.data) {
    body = <ListError message="Couldn't load the teams." onRetry={() => void teams.refetch()} />;
  } else if (!isUsableTimeZone(league.data.timezone)) {
    body = <EmptyState title="Times can't be shown" body={unusableTimeZoneMessage(league.data.timezone)} />;
  } else if (gameId) {
    body = <EditGame gameId={gameId} reschedule={reschedule} timeZone={league.data.timezone} teams={teams.data} />;
  } else if (teams.data.length < 2) {
    body = (
      <EmptyState
        title="Add teams first"
        body={
          teams.data.length === 0
            ? 'A game needs two teams. Create them here, then add players on the Rosters tab.'
            : 'A game needs two teams. Create one more to schedule a game.'
        }
        actionLabel="Create a team"
        onAction={() => router.push('/games/new-team' as Href)}
      />
    );
  } else {
    body = <ScheduleForm mode={{ kind: 'create' }} timeZone={league.data.timezone} teams={teams.data} />;
  }
  return (
    <>
      <CancelHeader gameId={gameId} />
      {body}
    </>
  );
}

const styles = StyleSheet.create({
  field: { gap: Spacing.sm },
  matchup: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  side: { flex: 1, minWidth: 0, gap: Spacing.sm },
  sideBadge: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  at: { marginTop: 18 },
  centered: { textAlign: 'center' },
});
