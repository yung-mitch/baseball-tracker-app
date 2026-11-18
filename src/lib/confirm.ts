import { Alert, Platform } from 'react-native';

type ConfirmOptions = { title: string; message: string; confirmLabel: string };

/** One confirmation waiting for an answer, as the in-app dialog (`ConfirmHost`) shows it. */
export type ConfirmRequest = ConfirmOptions & {
  style: 'default' | 'destructive';
  onConfirm: () => void;
};

type Host = (request: ConfirmRequest) => void;
let host: Host | null = null;

/**
 * Lets the in-app dialog take confirmations on web (D-136). Returns the function that unregisters
 * it. Only one host is live at a time: the last one registered.
 */
export function registerConfirmHost(next: Host): () => void {
  host = next;
  return () => {
    if (host === next) host = null;
  };
}

/**
 * Native shows an alert with Cancel and the confirm button. react-native-web's Alert is a no-op,
 * so on web the in-app dialog asks (`ConfirmHost`, mounted at the root). If no dialog is mounted
 * (a screen rendered on its own), the browser's confirm is the fallback.
 */
function ask(
  { title, message, confirmLabel }: ConfirmOptions,
  style: 'default' | 'destructive',
  onConfirm: () => void
): void {
  if (Platform.OS === 'web') {
    if (host) {
      host({ title, message, confirmLabel, style, onConfirm });
      return;
    }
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
