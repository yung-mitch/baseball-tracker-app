import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Card, Pill, PillRow } from '@/components/league/settings-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { confirmAction } from '@/lib/confirm';
import { adminErrorMessage } from '@/lib/league-settings';
import { usePermissions } from '@/lib/permissions';
import {
  MAX_SEASON_NAME_LENGTH,
  seasonDatesLabel,
  seasonErrorMessage,
  seasonStatusLabel,
  validateSeasonInput,
  type SeasonAction,
  type SeasonRow,
} from '@/lib/seasons';
import {
  useArchiveSeason,
  useCreateSeason,
  useSeasons,
  useSetCurrentSeason,
} from '@/lib/seasons-api';

type NewSeasonForm = { name: string; startsOn: string; endsOn: string };
const EMPTY_FORM: NewSeasonForm = { name: '', startsOn: '', endsOn: '' };

/**
 * The league's seasons with their status. League staff add seasons, pick the current one and
 * archive or unarchive the others; everyone else sees the list.
 */
export default function SeasonsScreen() {
  const { canManageLeague } = usePermissions();
  const seasons = useSeasons();
  const create = useCreateSeason();
  const setCurrent = useSetCurrentSeason();
  const archive = useArchiveSeason();
  // null while the new-season form is closed.
  const [form, setForm] = useState<NewSeasonForm | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const busy = create.isPending || setCurrent.isPending || archive.isPending;

  if (seasons.isPending) return <LoadingState />;
  if (seasons.isError) {
    return (
      <ListError
        message={adminErrorMessage(seasons.error, 'Could not load the seasons.')}
        onRetry={() => void seasons.refetch()}
      />
    );
  }

  async function run(action: SeasonAction, write: () => Promise<unknown>) {
    setActionError(null);
    try {
      await write();
    } catch (e) {
      setActionError(seasonErrorMessage(e, action));
    }
  }

  function onMakeCurrent(season: SeasonRow) {
    confirmAction(
      {
        title: 'Change the current season',
        message: `Make ${season.name} the current season? Rosters and new games will use it.`,
        confirmLabel: 'Make current',
      },
      () => void run('make-current', () => setCurrent.mutateAsync(season.id))
    );
  }

  async function onCreate() {
    if (!form) return;
    const invalid = validateSeasonInput(form);
    if (invalid) {
      setFormError(invalid);
      return;
    }
    setFormError(null);
    try {
      await create.mutateAsync(form);
      setForm(null);
    } catch (e) {
      setFormError(seasonErrorMessage(e, 'create'));
    }
  }

  const edit = (patch: Partial<NewSeasonForm>) => setForm({ ...(form ?? EMPTY_FORM), ...patch });

  return (
    <FormScreen>
      {canManageLeague ? (
        form ? (
          <Card>
            <TextField
              label="Season name"
              value={form.name}
              onChangeText={(name) => edit({ name })}
              autoCapitalize="words"
              maxLength={MAX_SEASON_NAME_LENGTH}
            />
            <TextField
              label="Starts on"
              value={form.startsOn}
              onChangeText={(startsOn) => edit({ startsOn })}
              placeholder="YYYY-MM-DD"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <TextField
              label="Ends on"
              value={form.endsOn}
              onChangeText={(endsOn) => edit({ endsOn })}
              placeholder="YYYY-MM-DD"
              autoCapitalize="none"
              autoCorrect={false}
            />
            <ThemedText type="small" themeColor="onSurfaceVariant">
              A new season is not current until you make it current.
            </ThemedText>
            {formError ? <ErrorText>{formError}</ErrorText> : null}
            <PrimaryButton label="Create season" loading={create.isPending} onPress={() => void onCreate()} />
            <SecondaryButton
              label="Cancel"
              disabled={create.isPending}
              onPress={() => {
                setForm(null);
                setFormError(null);
              }}
            />
          </Card>
        ) : (
          <PrimaryButton label="New season" onPress={() => setForm(EMPTY_FORM)} />
        )
      ) : (
        <ThemedText type="small" themeColor="onSurfaceVariant">
          Only league staff can change seasons.
        </ThemedText>
      )}

      {actionError ? <ErrorText>{actionError}</ErrorText> : null}

      {seasons.data.length === 0 ? (
        <ThemedText themeColor="onSurfaceVariant">This league has no seasons yet.</ThemedText>
      ) : null}

      {seasons.data.map((season) => {
        const status = seasonStatusLabel(season);
        return (
          <Card key={season.id}>
            <View style={styles.header}>
              <ThemedText type="subtitle" style={styles.flex}>
                {season.name}
              </ThemedText>
              {status ? (
                <PillRow>
                  <Pill label={status} tone={status === 'Current' ? 'good' : 'muted'} />
                </PillRow>
              ) : null}
            </View>
            <ThemedText type="small" themeColor="onSurfaceVariant">
              {seasonDatesLabel(season)}
            </ThemedText>
            {canManageLeague && !season.isCurrent ? (
              <View style={styles.actions}>
                {season.archivedAt ? (
                  <SecondaryButton
                    label="Unarchive"
                    accessibilityLabel={`Unarchive ${season.name}`}
                    disabled={busy}
                    onPress={() =>
                      void run('unarchive', () =>
                        archive.mutateAsync({ seasonId: season.id, archived: false })
                      )
                    }
                  />
                ) : (
                  <>
                    <SecondaryButton
                      label="Make current"
                      accessibilityLabel={`Make ${season.name} current`}
                      disabled={busy}
                      onPress={() => onMakeCurrent(season)}
                    />
                    <SecondaryButton
                      label="Archive"
                      accessibilityLabel={`Archive ${season.name}`}
                      disabled={busy}
                      onPress={() =>
                        void run('archive', () =>
                          archive.mutateAsync({ seasonId: season.id, archived: true })
                        )
                      }
                    />
                  </>
                )}
              </View>
            ) : null}
          </Card>
        );
      })}
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  actions: { gap: Spacing.sm },
});
