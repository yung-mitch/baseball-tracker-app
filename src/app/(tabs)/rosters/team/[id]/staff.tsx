import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Card } from '@/components/league/settings-ui';
import { ViewOnlyBadge } from '@/components/role-ui';
import { ThemedText } from '@/components/themed-text';
import {
  EmptyState,
  ErrorText,
  FormScreen,
  ListError,
  LoadingState,
  PrimaryButton,
  SecondaryButton,
  TextField,
} from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { confirmDestructive } from '@/lib/confirm';
import { usePermissions } from '@/lib/permissions';
import { useTeams } from '@/lib/roster-api';
import {
  MAX_STAFF_EMAIL_LENGTH,
  MAX_STAFF_NAME_LENGTH,
  MAX_STAFF_PHONE_LENGTH,
  MAX_STAFF_TITLE_LENGTH,
  teamErrorMessage,
  validateStaffInput,
  type StaffInputErrors,
} from '@/lib/team';
import {
  useRemoveStaffMember,
  useSaveStaffMember,
  useTeamStaff,
  type StaffMember,
} from '@/lib/team-api';

type StaffForm = { id?: string; name: string; title: string; email: string; phone: string };

const EMPTY_FORM: StaffForm = { name: '', title: '', email: '', phone: '' };

const toForm = (m: StaffMember): StaffForm => ({
  id: m.id,
  name: m.name,
  title: m.title ?? '',
  email: m.email ?? '',
  phone: m.phone ?? '',
});

/** Add or edit one coaching staff member. */
function StaffEditor({
  teamId,
  initial,
  onDone,
}: {
  teamId: string;
  initial: StaffForm;
  onDone: () => void;
}) {
  const save = useSaveStaffMember();
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<StaffInputErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const edit = (patch: Partial<StaffForm>) => setForm({ ...form, ...patch });

  async function onSave() {
    const { id, ...input } = form;
    const checked = validateStaffInput(input);
    setErrors(checked.errors ?? {});
    setSaveError(null);
    if (checked.errors) return;
    try {
      await save.mutateAsync({ teamId, ...(id ? { id } : {}), ...input });
      onDone();
    } catch (e) {
      setSaveError(teamErrorMessage(e, 'Could not save the staff member.'));
    }
  }

  return (
    <Card>
      <TextField
        label="Name"
        value={form.name}
        onChangeText={(name) => edit({ name })}
        autoCapitalize="words"
        maxLength={MAX_STAFF_NAME_LENGTH}
        error={errors.name}
      />
      <TextField
        label="Title (optional)"
        value={form.title}
        onChangeText={(title) => edit({ title })}
        placeholder="Head Coach"
        autoCapitalize="words"
        maxLength={MAX_STAFF_TITLE_LENGTH}
        error={errors.title}
      />
      <TextField
        label="Email (optional)"
        value={form.email}
        onChangeText={(email) => edit({ email })}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        maxLength={MAX_STAFF_EMAIL_LENGTH}
        error={errors.email}
      />
      <TextField
        label="Phone (optional)"
        value={form.phone}
        onChangeText={(phone) => edit({ phone })}
        keyboardType="phone-pad"
        maxLength={MAX_STAFF_PHONE_LENGTH}
        error={errors.phone}
      />
      {saveError ? <ErrorText>{saveError}</ErrorText> : null}
      <View style={styles.row}>
        <PrimaryButton label="Save" loading={save.isPending} onPress={() => void onSave()} />
        <SecondaryButton label="Cancel" disabled={save.isPending} onPress={onDone} />
      </View>
    </Card>
  );
}

/**
 * A team's coaching staff (names, not user accounts). Every member of the league reads it; the
 * team's manager and league staff (`canManageTeam`) add, edit and remove people. Removing is a
 * soft delete.
 */
export default function TeamStaffScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const teams = useTeams();
  const staff = useTeamStaff(id);
  const remove = useRemoveStaffMember();
  const canEdit = usePermissions().canManageTeam(id);
  // The member being edited ('new' for the add form), or null when no form is open.
  const [editing, setEditing] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);

  if (teams.isPending || staff.isPending) return <LoadingState />;
  if (!teams.data) {
    return (
      <ListError
        message={teamErrorMessage(teams.error, 'Could not load the teams.')}
        onRetry={() => void teams.refetch()}
      />
    );
  }
  const team = teams.data.find((t) => t.id === id);
  if (!team) {
    return (
      <EmptyState
        title="Team not found"
        body="This team is not in the league you are working in. It may belong to another league, or it was removed."
      />
    );
  }
  if (!staff.data) {
    return (
      <ListError
        message={teamErrorMessage(staff.error, 'Could not load the coaching staff.')}
        onRetry={() => void staff.refetch()}
      />
    );
  }

  const onRemove = (member: StaffMember) =>
    confirmDestructive(
      {
        title: `Remove ${member.name}?`,
        message: `${member.name} will no longer be listed on the ${team.name} coaching staff.`,
        confirmLabel: 'Remove',
      },
      () => {
        setRemoveError(null);
        remove
          .mutateAsync({ teamId: id, id: member.id })
          .catch((e: unknown) => setRemoveError(teamErrorMessage(e, 'Could not remove the staff member.')));
      }
    );

  const close = () => setEditing(null);

  return (
    <FormScreen>
      <Stack.Screen options={{ title: `${team.name} staff` }} />
      {canEdit ? null : <ViewOnlyBadge />}
      {staff.data.length === 0 && editing !== 'new' ? (
        <View style={styles.empty}>
          <ThemedText type="subtitle">No coaching staff yet</ThemedText>
          <ThemedText themeColor="onSurfaceVariant">
            {canEdit
              ? `Add the ${team.name} coaches so everyone in the league can see who runs the team.`
              : `The ${team.name} coaching staff will show up here.`}
          </ThemedText>
        </View>
      ) : null}
      {staff.data.map((member) =>
        editing === member.id ? (
          <StaffEditor key={member.id} teamId={id} initial={toForm(member)} onDone={close} />
        ) : (
          <Card key={member.id}>
            <ThemedText type="smallBold">{member.name}</ThemedText>
            {member.title ? <ThemedText themeColor="onSurfaceVariant">{member.title}</ThemedText> : null}
            {member.email ? <ThemedText type="small">{member.email}</ThemedText> : null}
            {member.phone ? <ThemedText type="small">{member.phone}</ThemedText> : null}
            {canEdit ? (
              <View style={styles.row}>
                <SecondaryButton
                  label="Edit"
                  accessibilityLabel={`Edit ${member.name}`}
                  disabled={editing !== null}
                  onPress={() => setEditing(member.id)}
                />
                <SecondaryButton
                  label="Remove"
                  accessibilityLabel={`Remove ${member.name}`}
                  destructive
                  disabled={editing !== null || remove.isPending}
                  onPress={() => onRemove(member)}
                />
              </View>
            ) : null}
          </Card>
        )
      )}
      {removeError ? <ErrorText>{removeError}</ErrorText> : null}
      {canEdit && editing === 'new' ? (
        <StaffEditor teamId={id} initial={EMPTY_FORM} onDone={close} />
      ) : null}
      {canEdit && editing === null ? (
        <PrimaryButton label="Add staff member" onPress={() => setEditing('new')} />
      ) : null}
    </FormScreen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  empty: { gap: Spacing.sm, paddingVertical: Spacing.md },
});
