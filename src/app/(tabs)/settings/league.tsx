import { useState } from 'react';

import { Card, SectionTitle } from '@/components/league/settings-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ChipGroup,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
  TextField,
} from '@/components/ui';
import { useLeagueDetails, useUpdateLeague, type LeagueDetails } from '@/lib/league-api';
import {
  isKnownTimezone,
  MAX_LEAGUE_NAME_LENGTH,
  OTHER_TIMEZONE,
  resolveTimezone,
  TIMEZONE_LABELS,
  timezoneLabel,
  UNKNOWN_TIMEZONE_MESSAGE,
  validateLeagueName,
} from '@/lib/league-onboarding';
import { adminErrorMessage } from '@/lib/league-settings';
import { usePermissions } from '@/lib/permissions';

type LeagueForm = { name: string; zoneLabel: string; otherZone: string };

const toForm = (league: LeagueDetails): LeagueForm => {
  const zoneLabel = timezoneLabel(league.timezone);
  return {
    name: league.name,
    zoneLabel,
    otherZone: zoneLabel === OTHER_TIMEZONE ? league.timezone : '',
  };
};

/** "Central (America/Chicago)", or just the zone when it is not one of the listed ones. */
function zoneText(zone: string): string {
  const label = timezoneLabel(zone);
  return label === OTHER_TIMEZONE ? zone : `${label} (${zone})`;
}

/** League settings: name and time zone. League staff edit them; other members see them read-only. */
export default function LeagueSettingsScreen() {
  const { canManageLeague } = usePermissions();
  const league = useLeagueDetails();
  const update = useUpdateLeague();
  // null until the user edits a field; until then the form shows the saved values.
  const [draft, setDraft] = useState<LeagueForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (league.isPending) return <LoadingState />;
  if (league.isError) {
    return (
      <ListError
        message={adminErrorMessage(league.error, 'Could not load the league.')}
        onRetry={() => void league.refetch()}
      />
    );
  }

  if (!canManageLeague) {
    return (
      <FormScreen>
        <SectionTitle>League</SectionTitle>
        <Card>
          <ThemedText type="smallBold">Name</ThemedText>
          <ThemedText>{league.data.name}</ThemedText>
          <ThemedText type="smallBold">Time zone</ThemedText>
          <ThemedText>{zoneText(league.data.timezone)}</ThemedText>
        </Card>
        <ThemedText type="small" themeColor="textSecondary">
          Only league staff can change these.
        </ThemedText>
      </FormScreen>
    );
  }

  const form = draft ?? toForm(league.data);
  const edit = (patch: Partial<LeagueForm>) => {
    setDraft({ ...form, ...patch });
    setSaved(false);
  };

  async function onSave() {
    const invalidName = validateLeagueName(form.name);
    if (invalidName) {
      setError(invalidName);
      return;
    }
    const timezone = resolveTimezone(form.zoneLabel, form.otherZone);
    if (!timezone || !isKnownTimezone(timezone)) {
      setError(UNKNOWN_TIMEZONE_MESSAGE);
      return;
    }
    setError(null);
    try {
      await update.mutateAsync({ name: form.name, timezone });
      setDraft(null);
      setSaved(true);
    } catch (e) {
      setError(adminErrorMessage(e, 'Could not save the league.'));
    }
  }

  return (
    <FormScreen>
      <TextField
        label="League name"
        value={form.name}
        onChangeText={(name) => edit({ name })}
        autoCapitalize="words"
        maxLength={MAX_LEAGUE_NAME_LENGTH}
      />
      <ChipGroup
        label="Time zone"
        options={TIMEZONE_LABELS}
        value={form.zoneLabel}
        onChange={(next) => edit({ zoneLabel: next ?? form.zoneLabel })}
        allowClear={false}
      />
      {form.zoneLabel === OTHER_TIMEZONE ? (
        <TextField
          label="Time zone name"
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="Europe/London"
          value={form.otherZone}
          onChangeText={(otherZone) => edit({ otherZone })}
        />
      ) : null}
      <ThemedText type="small" themeColor="textSecondary">
        Game times are entered and shown in this time zone.
      </ThemedText>
      {error ? <ErrorText>{error}</ErrorText> : null}
      {saved ? (
        <ThemedText type="small" themeColor="textSecondary" accessibilityLiveRegion="polite">
          Saved.
        </ThemedText>
      ) : null}
      <PrimaryButton
        label="Save"
        loading={update.isPending}
        disabled={draft === null}
        onPress={() => void onSave()}
      />
    </FormScreen>
  );
}
