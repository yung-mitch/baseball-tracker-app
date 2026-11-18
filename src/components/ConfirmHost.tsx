import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { PrimaryButton, SecondaryButton } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { registerConfirmHost, type ConfirmRequest } from '@/lib/confirm';

/**
 * The in-app confirmation dialog for web (D-136), mounted once at the root. `confirmAction` and
 * `confirmDestructive` hand it their request instead of using the browser's confirm. Cancel, the
 * scrim and Escape (the Modal's request to close) all dismiss without confirming.
 */
export function ConfirmHost() {
  const theme = useTheme();
  const [request, setRequest] = useState<ConfirmRequest | null>(null);

  useEffect(() => registerConfirmHost(setRequest), []);

  if (!request) return null;
  const close = () => setRequest(null);
  return (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View style={styles.root}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Cancel"
          onPress={close}
          style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(4, 8, 6, 0.5)' }]}
        />
        <View
          accessibilityViewIsModal
          accessibilityRole="alert"
          style={[styles.dialog, { backgroundColor: theme.surface, borderColor: theme.chalkLine }]}>
          <ThemedText type="headlineMd" accessibilityRole="header">
            {request.title}
          </ThemedText>
          <ThemedText themeColor="onSurfaceVariant">{request.message}</ThemedText>
          <View style={styles.actions}>
            <View style={styles.action}>
              <SecondaryButton label="Cancel" onPress={close} />
            </View>
            <View style={styles.action}>
              {request.style === 'destructive' ? (
                <SecondaryButton
                  destructive
                  label={request.confirmLabel}
                  onPress={() => {
                    close();
                    request.onConfirm();
                  }}
                />
              ) : (
                <PrimaryButton
                  label={request.confirmLabel}
                  onPress={() => {
                    close();
                    request.onConfirm();
                  }}
                />
              )}
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.md },
  dialog: {
    width: '100%',
    maxWidth: 420,
    borderRadius: Radius.lg,
    borderWidth: 1,
    padding: Spacing.lg,
    gap: Spacing.md,
    boxShadow: '0 8px 24px rgba(4, 8, 6, 0.25)',
  },
  actions: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.sm },
  action: { flex: 1 },
});
