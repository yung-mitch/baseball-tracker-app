import { useState } from 'react';

import { Card, Pill, PillRow, SectionTitle } from '@/components/league/settings-ui';
import { NoAccess } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
  TextField,
} from '@/components/ui';
import { useLeagueAccount, useUpdateLeagueAccount, type LeagueAccount } from '@/lib/league-api';
import { adminErrorMessage, normalizeAccountForm, type AccountForm } from '@/lib/league-settings';
import { usePermissions } from '@/lib/permissions';

const toForm = (account: LeagueAccount): AccountForm => ({
  contactName: account.billing_contact_name ?? '',
  email: account.billing_email ?? '',
  notes: account.notes ?? '',
});

/** League account: billing contact (commissioner or super admin), plan and status read-only. */
export default function AccountScreen() {
  const { canManageAccount } = usePermissions();
  const account = useLeagueAccount({ enabled: canManageAccount });
  const update = useUpdateLeagueAccount();
  // null until the user edits a field; until then the form shows the saved values.
  const [draft, setDraft] = useState<AccountForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (!canManageAccount) {
    return (
      <NoAccess
        title="You can't manage the league account"
        body="Only the commissioner can manage the league account."
        backLabel="Back to settings"
        fallbackHref="/settings"
      />
    );
  }
  if (account.isPending) return <LoadingState />;
  if (account.isError) {
    return (
      <ListError
        message={adminErrorMessage(account.error, 'Could not load the league account.')}
        onRetry={() => void account.refetch()}
      />
    );
  }
  if (!account.data) {
    return (
      <NoAccess
        title="No league account yet"
        body="This league has no account record yet."
        backLabel="Back to settings"
        fallbackHref="/settings"
      />
    );
  }

  const form = draft ?? toForm(account.data);
  const edit = (patch: Partial<AccountForm>) => {
    setDraft({ ...form, ...patch });
    setSaved(false);
  };

  async function onSave() {
    const result = normalizeAccountForm(form);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError(null);
    try {
      await update.mutateAsync(result.values);
      setDraft(null);
      setSaved(true);
    } catch (e) {
      setError(adminErrorMessage(e, 'Could not save the account.'));
    }
  }

  return (
    <FormScreen>
      <SectionTitle>Plan</SectionTitle>
      <Card>
        <PillRow>
          <Pill label={`Plan: ${account.data.plan}`} />
          <Pill label={`Status: ${account.data.status}`} />
        </PillRow>
        <ThemedText type="small" themeColor="textSecondary">
          Billing isn&apos;t connected yet
        </ThemedText>
      </Card>

      <SectionTitle>Billing contact</SectionTitle>
      <TextField
        label="Billing contact name"
        value={form.contactName}
        onChangeText={(contactName) => edit({ contactName })}
        autoComplete="name"
      />
      <TextField
        label="Billing email"
        value={form.email}
        onChangeText={(email) => edit({ email })}
        keyboardType="email-address"
        autoCapitalize="none"
        autoComplete="email"
      />
      <TextField
        label="Notes"
        value={form.notes}
        onChangeText={(notes) => edit({ notes })}
        multiline
      />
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
