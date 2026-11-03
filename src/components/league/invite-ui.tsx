import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Share, StyleSheet, View } from 'react-native';

import { Card, Pill, PillRow } from '@/components/league/settings-ui';
import { ThemedText } from '@/components/themed-text';
import { ErrorText, SecondaryButton } from '@/components/ui';
import { Fonts, Spacing } from '@/constants/theme';
import {
  inviteExpiryText,
  inviteScopeLabel,
  inviteStatus,
  inviteUsesText,
  type InviteRow,
} from '@/lib/invites';
import { roleLabel } from '@/lib/league-settings';
import { organizationRoleLabel } from '@/lib/league-switcher';
import type { OrgRole } from '@/lib/memberships';

export const COPY_FAILED_TEXT = "Couldn't copy. Long-press the code to select it.";

/** The code of a just-created invite, big, with Copy, Share and Done. */
export function NewInviteCodeCard({
  code,
  shareMessage,
  onDone,
}: {
  code: string;
  shareMessage: string;
  onDone: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  async function onCopy() {
    setCopyError(null);
    try {
      await Clipboard.setStringAsync(code);
      setCopied(true);
    } catch {
      setCopied(false);
      setCopyError(COPY_FAILED_TEXT);
    }
  }

  async function onShare() {
    setShareError(null);
    try {
      await Share.share({ message: shareMessage });
    } catch {
      setShareError('Could not share the code.');
    }
  }

  return (
    <Card>
      <ThemedText type="smallBold">New invite code</ThemedText>
      <ThemedText style={styles.bigCode} selectable accessibilityLabel={`Invite code ${code}`}>
        {code}
      </ThemedText>
      <View style={styles.buttons}>
        <View style={styles.flex}>
          <SecondaryButton label={copied ? 'Copied' : 'Copy'} onPress={() => void onCopy()} />
        </View>
        <View style={styles.flex}>
          <SecondaryButton label="Share" onPress={() => void onShare()} />
        </View>
      </View>
      {copyError ? <ErrorText>{copyError}</ErrorText> : null}
      {shareError ? <ErrorText>{shareError}</ErrorText> : null}
      <SecondaryButton label="Done" onPress={onDone} />
    </Card>
  );
}

/** One row of an invite list: code, status, scope, role, uses, expiry, creator and Revoke. */
export function InviteCard({
  invite,
  now,
  canRevoke,
  revoking,
  onRevoke,
}: {
  invite: InviteRow;
  now: Date;
  canRevoke: boolean;
  revoking: boolean;
  onRevoke: (invite: InviteRow) => void;
}) {
  const status = inviteStatus(invite, now);
  const revocable = status === 'active' && canRevoke;
  return (
    <Card>
      <ThemedText style={styles.listCode} selectable>
        {invite.code}
      </ThemedText>
      <PillRow>
        <Pill label={status} tone={status === 'active' ? 'good' : 'muted'} />
        <Pill label={inviteScopeLabel(invite)} />
        <Pill
          label={
            invite.organization_id
              ? organizationRoleLabel(invite.role as OrgRole)
              : roleLabel(invite.role)
          }
        />
      </PillRow>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        {[
          inviteUsesText(invite),
          status === 'active' ? inviteExpiryText(invite, now) : null,
          invite.created_by_name ? `Created by ${invite.created_by_name}` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </ThemedText>
      {revocable ? (
        <SecondaryButton
          label="Revoke"
          accessibilityLabel={`Revoke ${invite.code}`}
          destructive
          disabled={revoking}
          onPress={() => onRevoke(invite)}
        />
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  buttons: { flexDirection: 'row', gap: Spacing.sm },
  bigCode: {
    fontFamily: Fonts?.mono,
    fontSize: 40,
    lineHeight: 48,
    fontWeight: '700',
    letterSpacing: 4,
    textAlign: 'center',
  },
  listCode: { fontFamily: Fonts?.mono, fontSize: 18, fontWeight: '600', letterSpacing: 2 },
});
