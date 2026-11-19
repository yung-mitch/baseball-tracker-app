import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, PrimaryButton, Sheet } from '@/components/ui';
import { Radius } from '@/constants/theme';
import { inviteCodeFromScan } from '@/lib/invite-links';

export const NOT_AN_INVITE_MESSAGE = "That QR code isn't an MLLB invite. Try another, or type the code.";
export const CAMERA_DENIED_MESSAGE =
  'The camera is blocked for MLLB. Allow it in your browser or phone settings, or type the code instead.';

/**
 * A sheet with the camera, reading QR codes until one holds an invite (D-145). It hands back the
 * code; it does not join, so the person still sees which league they are joining. Asks for the
 * camera only when opened.
 */
export function QrScanner({
  visible,
  onClose,
  onCode,
}: {
  visible: boolean;
  onClose: () => void;
  onCode: (code: string) => void;
}) {
  const [permission, requestPermission] = useCameraPermissions();
  const [notInvite, setNotInvite] = useState(false);
  // The camera reports the same code many times a second: take the first invite only.
  const done = useRef(false);

  function onScanned({ data }: BarcodeScanningResult) {
    if (done.current) return;
    const code = inviteCodeFromScan(data);
    if (!code) {
      setNotInvite(true);
      return;
    }
    done.current = true;
    onCode(code);
  }

  let body;
  if (!permission) {
    body = <ThemedText themeColor="onSurfaceVariant">Getting the camera ready…</ThemedText>;
  } else if (!permission.granted) {
    body = (
      <>
        <ThemedText themeColor="onSurfaceVariant">
          MLLB needs the camera to read the QR code. Nothing is recorded or kept.
        </ThemedText>
        {!permission.canAskAgain ? <ErrorText>{CAMERA_DENIED_MESSAGE}</ErrorText> : null}
        <PrimaryButton label="Allow camera" onPress={() => void requestPermission()} />
      </>
    );
  } else {
    body = (
      <>
        <View style={styles.frame}>
          <CameraView
            testID="qr-camera"
            style={StyleSheet.absoluteFill}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={onScanned}
          />
        </View>
        <ThemedText type="small" themeColor="onSurfaceVariant">
          Point the camera at the invite&apos;s QR code.
        </ThemedText>
        {notInvite ? <ErrorText>{NOT_AN_INVITE_MESSAGE}</ErrorText> : null}
      </>
    );
  }

  return (
    <Sheet
      visible={visible}
      title="Scan QR code"
      onClose={() => {
        done.current = false;
        setNotInvite(false);
        onClose();
      }}>
      {visible ? body : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  frame: { width: '100%', aspectRatio: 1, maxHeight: 360, borderRadius: Radius.default, overflow: 'hidden' },
});
