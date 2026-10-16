import { useState } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Rect } from 'react-native-svg';

import { useTheme } from '@/hooks/use-theme';
import { zoneFromTap, type Rect as RectBox, type Size, type ZonePoint } from '@/lib/coords';

/**
 * Drawing space of the control. The same numbers feed the SVG and `zoneFromTap`, so
 * what is drawn as the strike zone is exactly what the coordinates are relative to.
 */
export const ZONE_VIEW: Size = { width: 260, height: 230 };
export const ZONE_RECT: RectBox = { x: 55, y: 40, width: 150, height: 150 };
/** The dashed "ball area" box that surrounds the strike zone. */
const BALL_AREA: RectBox = { x: 10, y: 8, width: 240, height: 214 };
const MARKER_RADIUS = 8;

export const ZONE_LABEL = 'Pitch location. Tap to mark where the pitch crossed the plate.';

/** Spoken description of a marked location. Left and right are as drawn: no batter handedness is known. */
export function describeZone(value: ZonePoint | null): string {
  if (!value) return 'No location marked';
  const { zone_x: x, zone_y: y } = value;
  const col = x < 1 / 3 ? 'left' : x > 2 / 3 ? 'right' : 'middle';
  const row = y < 1 / 3 ? 'high' : y > 2 / 3 ? 'low' : 'middle';
  const inside = x >= 0 && x <= 1 && y >= 0 && y <= 1;
  if (inside) {
    return col === 'middle' && row === 'middle'
      ? 'Marked in the middle of the strike zone'
      : `Marked in the strike zone, ${row} ${col}`;
  }
  const where = [
    y < 0 ? 'high' : y > 1 ? 'low' : null,
    x < 0 ? 'left' : x > 1 ? 'right' : null,
  ]
    .filter(Boolean)
    .join(' ');
  return `Marked outside the strike zone, ${where}`;
}

/** Tap position inside the pressable, from a native touch or a web click. */
function tapPoint(event: GestureResponderEvent): { x: number; y: number } | null {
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

/**
 * Where the pitch crossed the plate: a 3x3 strike zone inside a dashed ball area.
 * Tapping places or moves the marker. It scales to whatever space its parent gives it.
 */
export function StrikeZone({
  value,
  onChange,
}: {
  value: ZonePoint | null;
  onChange: (next: ZonePoint) => void;
}) {
  const theme = useTheme();
  const [avail, setAvail] = useState<Size | null>(null);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setAvail({ width, height });
  };

  const scale = avail
    ? Math.max(0.1, Math.min(avail.width / ZONE_VIEW.width, avail.height / ZONE_VIEW.height))
    : 1;
  const width = ZONE_VIEW.width * scale;
  const height = ZONE_VIEW.height * scale;

  const onPress = (event: GestureResponderEvent) => {
    const point = tapPoint(event);
    if (!point) return;
    onChange(zoneFromTap(point.x / scale, point.y / scale, ZONE_VIEW, ZONE_RECT));
  };

  const third = ZONE_RECT.width / 3;
  const marker = value
    ? {
        cx: Math.min(
          ZONE_VIEW.width - MARKER_RADIUS,
          Math.max(MARKER_RADIUS, ZONE_RECT.x + value.zone_x * ZONE_RECT.width)
        ),
        cy: Math.min(
          ZONE_VIEW.height - MARKER_RADIUS,
          Math.max(MARKER_RADIUS, ZONE_RECT.y + value.zone_y * ZONE_RECT.height)
        ),
      }
    : null;

  return (
    <View testID="strike-zone-area" style={styles.area} onLayout={onLayout}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={ZONE_LABEL}
        accessibilityValue={{ text: describeZone(value) }}
        onPress={onPress}
        style={{ width, height }}>
        <Svg
          width={width}
          height={height}
          viewBox={`0 0 ${ZONE_VIEW.width} ${ZONE_VIEW.height}`}
          pointerEvents="none">
          <Rect
            x={BALL_AREA.x}
            y={BALL_AREA.y}
            width={BALL_AREA.width}
            height={BALL_AREA.height}
            rx={10}
            fill={theme.backgroundElement}
            stroke={theme.textSecondary}
            strokeWidth={2}
            strokeDasharray="8 6"
          />
          <Rect
            x={ZONE_RECT.x}
            y={ZONE_RECT.y}
            width={ZONE_RECT.width}
            height={ZONE_RECT.height}
            fill={theme.background}
            stroke={theme.text}
            strokeWidth={3}
          />
          {[1, 2].map((i) => (
            <Line
              key={`v${i}`}
              x1={ZONE_RECT.x + third * i}
              y1={ZONE_RECT.y}
              x2={ZONE_RECT.x + third * i}
              y2={ZONE_RECT.y + ZONE_RECT.height}
              stroke={theme.textSecondary}
              strokeWidth={1.5}
            />
          ))}
          {[1, 2].map((i) => (
            <Line
              key={`h${i}`}
              x1={ZONE_RECT.x}
              y1={ZONE_RECT.y + third * i}
              x2={ZONE_RECT.x + ZONE_RECT.width}
              y2={ZONE_RECT.y + third * i}
              stroke={theme.textSecondary}
              strokeWidth={1.5}
            />
          ))}
          {marker ? (
            <Circle
              cx={marker.cx}
              cy={marker.cy}
              r={MARKER_RADIUS}
              fill={theme.accent}
              stroke="#ffffff"
              strokeWidth={2.5}
            />
          ) : null}
        </Svg>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  area: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
});
