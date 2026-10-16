import type { GestureResponderEvent } from 'react-native';

/** Tap position inside the pressable, from a native touch or a web click. */
export function tapPoint(event: GestureResponderEvent): { x: number; y: number } | null {
  const native = event.nativeEvent as unknown as {
    locationX?: number;
    locationY?: number;
    offsetX?: number;
    offsetY?: number;
  };
  const x = native.locationX ?? native.offsetX;
  const y = native.locationY ?? native.offsetY;
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
    ? { x, y }
    : null;
}
