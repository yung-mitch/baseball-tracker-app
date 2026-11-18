import { Stack, useRouter, type Href } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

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
  MIN_TOUCH,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useGameTeams, type GameTeams } from '@/lib/game-api';
import { to12h, to24h } from '@/lib/calendar';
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
function NewNameOnlyTeam({ onCreated }: { onCreated: (teamId: string) => void }) {
  const create = useCreateNameOnlyTeam();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return <SecondaryButton label="New name-only team" onPress={() => setOpen(true)} />;
  }
  const add = async () => {
    setError(null);
    try {
      const id = await create.mutateAsync({ name });
      onCreated(id);
      setName('');
      setOpen(false);
    } catch (e) {
      setError(scheduleErrorMessage(e, 'Could not add the team.'));
    }
  };
  return (
    <View style={styles.field}>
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
      <SecondaryButton label="Cancel" accessibilityLabel="Cancel new team" onPress={() => setOpen(false)} />
    </View>
  );
}

/**
 * One team per chip, with its badge; a name-only team is marked. Each chip is announced as
 * "<label>: <team>". With `allowNewTeam` the owner can add a name-only team and pick it.
 */
function TeamPicker({
  label,
  teams,
  value,
  onChange,
  error,
  allowNewTeam = false,
}: {
  label: string;
  teams: readonly (Pick<Team, 'id' | 'name' | 'abbreviation' | 'primaryColor'> & { kind?: Team['kind'] })[];
  value: string;
  onChange: (teamId: string) => void;
  error?: string;
  allowNewTeam?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <ThemedText type="smallBold">{label}</ThemedText>
      <View style={styles.chips} accessibilityRole="radiogroup">
        {teams.map((team) => {
          const selected = team.id === value;
          return (
            <Pressable
              key={team.id}
              accessibilityRole="radio"
              accessibilityLabel={`${label}: ${team.name}`}
              accessibilityState={{ selected }}
              onPress={() => onChange(team.id)}
              style={({ pressed }) => [
                styles.teamChip,
                { backgroundColor: selected ? theme.surfaceContainerHighest : theme.surfaceContainer },
                { borderColor: selected ? theme.primaryContainer : 'transparent' },
                pressed && styles.pressed,
              ]}>
              <TeamBadge team={team} />
              <ThemedText style={styles.teamName}>{team.name}</ThemedText>
              {team.kind === 'name_only' ? (
                <ThemedText type="small" themeColor="onSurfaceVariant">
                  Name only
                </ThemedText>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {allowNewTeam ? <NewNameOnlyTeam onCreated={onChange} /> : null}
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

type ClockParts = { hour: number | null; minute: number; minuteText: string; meridiem: 'AM' | 'PM' };

const HOURS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'];
const QUARTER_MINUTES = ['00', '15', '30', '45'];
const MERIDIEMS = ['AM', 'PM'] as const;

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
  // The picker's month, and the clock's parts (the hour stays unpicked until chosen; `form.time` is
  // their `HH:MM` 24-hour form, or '' while no hour is picked).
  const [view, setView] = useState(() => {
    const [year, month] = (form.date || fromUtcIso(new Date().toISOString(), timeZone).date).split('-').map(Number);
    return { year, month };
  });
  const [clock, setClock] = useState<ClockParts>(() => {
    if (!local) return { hour: null, minute: 0, minuteText: '', meridiem: 'PM' };
    const t = to12h(local.time);
    return { hour: t.hour, minute: t.minute, minuteText: t.minute % 15 === 0 ? '' : String(t.minute), meridiem: t.meridiem };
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

  const setClockPart = (patch: Partial<ClockParts>) => {
    const next = { ...clock, ...patch };
    setClock(next);
    edit({ time: next.hour === null ? '' : to24h(next.hour, next.minute, next.meridiem) });
  };
  const clearWhen = () => {
    setClock({ hour: null, minute: 0, minuteText: '', meridiem: 'PM' });
    edit({ date: '', time: '' });
  };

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
          <TeamPicker
            label="Home team"
            teams={teams}
            value={form.homeTeamId}
            onChange={(homeTeamId) => edit({ homeTeamId })}
            error={errors.homeTeamId}
            allowNewTeam
          />
          <TeamPicker
            label="Away team"
            teams={teams}
            value={form.awayTeamId}
            onChange={(awayTeamId) => edit({ awayTeamId })}
            error={errors.awayTeamId}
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
      <ChipGroup
        label="Hour"
        options={HOURS}
        value={clock.hour === null ? null : String(clock.hour)}
        onChange={(h) => h && setClockPart({ hour: Number(h) })}
        allowClear={false}
      />
      <ChipGroup
        label="Minute"
        options={QUARTER_MINUTES}
        value={clock.minuteText === '' ? QUARTER_MINUTES.find((m) => Number(m) === clock.minute) ?? null : null}
        onChange={(m) => m && setClockPart({ minute: Number(m), minuteText: '' })}
        allowClear={false}
      />
      <TextField
        label="Other minute (0-59)"
        value={clock.minuteText}
        onChangeText={(text) => {
          const digits = text.replace(/\D/g, '').slice(0, 2);
          const n = Number(digits);
          setClockPart(digits === '' ? { minute: 0, minuteText: '' } : n <= 59 ? { minute: n, minuteText: digits } : {});
        }}
        keyboardType="number-pad"
        maxLength={2}
      />
      <ChipGroup
        label="Time of day"
        options={MERIDIEMS}
        value={clock.meridiem}
        onChange={(meridiem) => meridiem && setClockPart({ meridiem })}
        allowClear={false}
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  teamChip: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderRadius: Spacing.sm,
    borderWidth: 2,
    paddingHorizontal: Spacing.sm,
  },
  teamName: { fontWeight: '600' },
  pressed: { opacity: 0.6 },
});
