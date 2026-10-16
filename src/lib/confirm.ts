import { Alert, Platform } from 'react-native';

/**
 * Asks the user to confirm a destructive action. Native shows an alert with
 * Cancel and a destructive button; react-native-web's Alert is a no-op, so the
 * web build falls back to the browser's confirm dialog.
 */
export function confirmDestructive(
  { title, message, confirmLabel }: { title: string; message: string; confirmLabel: string },
  onConfirm: () => void
): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: onConfirm },
  ]);
}
