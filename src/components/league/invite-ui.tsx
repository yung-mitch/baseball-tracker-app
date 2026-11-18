import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Share, StyleSheet, View } from 'react-native';

import { Card, Pill, PillRow } from '@/components/league/settings-ui';
import { QrCode } from '@/components/QrCode';
import { ThemedText } from '@/components/themed-text';
import { ErrorText, SecondaryButton } from '@/components/ui';
import { Fonts, Spacing } from '@/constants/theme';
import { joinUrl } from '@/lib/invite-links';
import {
  inviteExpiryText,
  inviteStatus,
  inviteUsesText,
  type InviteRow,
} from '@/lib/invites';
import { roleLabel } from '@/lib/league-settings';

export const COPY_FAILED_TEXT = "Couldn't copy. Long-press the code to select it.";

/**
 * A just-created code invite (D-143): its QR code (the join link, for someone in the room), the
 * code in big type, and Copy link, Copy code, Share and Done. Without a known web address (a
 * native build with no EXPO_PUBLIC_WEB_URL) there is no link, so only the code is offered.
 */
export function NewInviteCodeCard({
  code,
  shareMessage,
  onDone,
}: {
  code: string;
  shareMessage: string;
  onDone: () => void;
}) {
  const link = joinUrl(code);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [copyError, setCopyError] = useState<string | null>(null);

  async function onCopy(what: 'code' | 'link') {
    setCopyError(null);
    try {
      await Clipboard.setStringAsync(what === 'link' && link ? link : code);
      setCopied(what);
    } catch {
      setCopied(null);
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
      <ThemedText type="smallBold">New invite</ThemedText>
      {link ? (
        <>
          <QrCode value={link} label={`QR code that opens the invite to join, code ${code}`} />
          <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.center}>
            Scan to join. Anyone without an account creates one first.
          </ThemedText>
        </>
      ) : null}
      <ThemedText style={styles.bigCode} selectable accessibilityLabel={`Invite code ${code}`}>
        {code}
      </ThemedText>
      <View style={styles.buttons}>
        {link ? (
          <View style={styles.flex}>
            <SecondaryButton
              label={copied === 'link' ? 'Copied' : 'Copy link'}
              accessibilityLabel={copied === 'link' ? 'Link copied' : 'Copy link'}
              onPress={() => void onCopy('link')}
            />
          </View>
        ) : null}
        <View style={styles.flex}>
          <SecondaryButton label={copied === 'code' ? 'Copied' : 'Copy'} onPress={() => void onCopy('code')} />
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

/**
 * One row of an invite list: code (or the address it was emailed to), status, role, uses,
 * expiry, creator, Revoke, and the QR code of an open code invite on demand.
 */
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
  const emailed = !!invite.email;
  // An emailed invite only works for its address, so there is nothing to scan.
  const link = status === 'active' && !emailed ? joinUrl(invite.code) : null;
  const [qrOpen, setQrOpen] = useState(false);
  return (
    <Card>
      {emailed ? (
        <ThemedText type="smallBold" selectable>
          {invite.email}
        </ThemedText>
      ) : null}
      <ThemedText style={styles.listCode} selectable>
        {invite.code}
      </ThemedText>
      <PillRow>
        <Pill label={status} tone={status === 'active' ? 'good' : 'muted'} />
        <Pill label={roleLabel(invite.role)} />
        {emailed ? <Pill label="Emailed" /> : null}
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
      {link ? (
        <SecondaryButton
          label={qrOpen ? 'Hide QR code' : 'Show QR code'}
          accessibilityLabel={`${qrOpen ? 'Hide' : 'Show'} QR code for ${invite.code}`}
          onPress={() => setQrOpen((open) => !open)}
        />
      ) : null}
      {link && qrOpen ? (
        <QrCode value={link} size={200} label={`QR code that opens the invite to join, code ${invite.code}`} />
      ) : null}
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
  center: { textAlign: 'center' },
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
