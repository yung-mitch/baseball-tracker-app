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
import { adminErrorMessage, normalizeAccountForm, type AccountForm } from '@/lib/league-settings';
import {
  useOrganizationAccount,
  useUpdateOrganizationAccount,
  type OrganizationAccount,
} from '@/lib/organization-api';
import { usePermissions } from '@/lib/permissions';

const toForm = (account: OrganizationAccount): AccountForm => ({
  contactName: account.contactName ?? '',
  email: account.email ?? '',
  notes: account.notes ?? '',
});

/**
 * Organization billing: the billing contact, for owners and super admins (it replaced the league
 * Account screen, G7). Plan and status are shown read-only.
 */
export default function OrganizationBillingScreen() {
  const { canManageBilling } = usePermissions();
  const account = useOrganizationAccount({ enabled: canManageBilling });
  const update = useUpdateOrganizationAccount();
  // null until the user edits a field; until then the form shows the saved values.
  const [draft, setDraft] = useState<AccountForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (!canManageBilling) {
    return (
      <NoAccess
        title="You can't manage billing"
        body="Only the organization's owners can manage its billing."
        backLabel="Back to settings"
        fallbackHref="/settings"
      />
    );
  }
  if (account.isPending) return <LoadingState />;
  if (account.isError) {
    return (
      <ListError
        message={adminErrorMessage(account.error, 'Could not load the billing details.')}
        onRetry={() => void account.refetch()}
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
      setError(adminErrorMessage(e, 'Could not save the billing details.'));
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
        <ThemedText type="small" themeColor="onSurfaceVariant">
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
        <ThemedText type="small" themeColor="onSurfaceVariant" accessibilityLiveRegion="polite">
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
