import { Alert, Platform } from 'react-native';

type ConfirmOptions = { title: string; message: string; confirmLabel: string };

/**
 * Native shows an alert with Cancel and the confirm button; react-native-web's Alert is a
 * no-op, so the web build falls back to the browser's confirm dialog.
 */
function ask(
  { title, message, confirmLabel }: ConfirmOptions,
  style: 'default' | 'destructive',
  onConfirm: () => void
): void {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: confirmLabel, style, onPress: onConfirm },
  ]);
}

/** Asks the user to confirm a destructive action (the confirm button is styled destructive). */
export function confirmDestructive(options: ConfirmOptions, onConfirm: () => void): void {
  ask(options, 'destructive', onConfirm);
}

/** Asks the user to confirm a weighty but not destructive action, e.g. changing the current season. */
export function confirmAction(options: ConfirmOptions, onConfirm: () => void): void {
  ask(options, 'default', onConfirm);
}
