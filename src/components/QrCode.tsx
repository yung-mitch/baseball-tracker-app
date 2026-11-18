import QRCode from 'qrcode';
import { useMemo } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

/** Quiet zone around the code, in modules (the standard asks for 4). */
const MARGIN = 4;

/**
 * The dark modules of a QR code as one SVG path, one 1×1 square per module, offset by the quiet
 * zone. Returns the path and the side length in modules, quiet zone included.
 */
export function qrPath(text: string): { d: string; size: number } {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const parts: string[] = [];
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      if (qr.modules.get(x, y)) parts.push(`M${x + MARGIN} ${y + MARGIN}h1v1h-1z`);
    }
  }
  return { d: parts.join(''), size: n + MARGIN * 2 };
}

/**
 * A scannable QR code for `value` (a join link, D-143). Always black on white whatever the theme,
 * so every camera reads it.
 */
export function QrCode({ value, size = 220, label }: { value: string; size?: number; label: string }) {
  const { d, size: modules } = useMemo(() => qrPath(value), [value]);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={label} style={{ alignSelf: 'center' }}>
      <Svg width={size} height={size} viewBox={`0 0 ${modules} ${modules}`}>
        <Rect x={0} y={0} width={modules} height={modules} fill="#FFFFFF" />
        <Path d={d} fill="#000000" />
      </Svg>
    </View>
  );
}
