import { useRouter, type Href } from 'expo-router';
import { useState } from 'react';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, FormScreen, PrimaryButton, TextField } from '@/components/ui';
import { useLeague } from '@/lib/league-context';
import {
  createOrganizationErrorMessage,
  LEAGUE_RELOAD_FAILED_MESSAGE,
  MAX_ORGANIZATION_NAME_LENGTH,
  validateOrganizationName,
} from '@/lib/league-onboarding';
import { createOrganization } from '@/lib/organization-api';

/**
 * Creates another organization (any signed-in user may, G4). The user owns it and it becomes the
 * active organization; it has no league yet, so the empty-organization state offers "Add your
 * first league".
 */
export default function CreateOrganizationScreen() {
  const router = useRouter();
  const { refresh, setActiveOrganization } = useLeague();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // The organization already created when reloading the memberships afterwards failed.
  const [createdId, setCreatedId] = useState<string | null>(null);

  async function onSubmit() {
    if (submitting) return;
    if (createdId) {
      await activate(createdId);
      return;
    }
    const problem = validateOrganizationName(name);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    setSubmitting(true);
    let organizationId: string;
    try {
      organizationId = await createOrganization(name);
    } catch (e) {
      setError(createOrganizationErrorMessage(e as { code?: unknown; message?: unknown }));
      setSubmitting(false);
      return;
    }
    setCreatedId(organizationId);
    await activate(organizationId);
  }

  // Opens the new organization once the memberships list it. A failed reload stops here and a
  // retry only reloads, so an organization is never created twice.
  async function activate(organizationId: string) {
    setError(null);
    setSubmitting(true);
    try {
      await refresh();
    } catch {
      setError(LEAGUE_RELOAD_FAILED_MESSAGE);
      setSubmitting(false);
      return;
    }
    await setActiveOrganization(organizationId);
    setCreatedId(null);
    setSubmitting(false);
    router.dismissTo('/settings/organization' as Href);
  }

  return (
    <FormScreen>
      <ThemedText themeColor="onSurfaceVariant">
        An organization holds leagues and the people who run them. You will be its owner. Add its
        first league afterwards.
      </ThemedText>
      <TextField
        label="Organization name"
        autoCapitalize="words"
        maxLength={MAX_ORGANIZATION_NAME_LENGTH}
        value={name}
        onChangeText={setName}
        onSubmitEditing={onSubmit}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
      <PrimaryButton
        label={createdId ? 'Try again' : 'Create organization'}
        onPress={onSubmit}
        loading={submitting}
      />
    </FormScreen>
  );
}
