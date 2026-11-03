import { useState } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path, Polygon } from 'react-native-svg';

import { tapPoint } from '@/components/tap-point';
import { useTheme } from '@/hooks/use-theme';
import { fieldFromTap, type FieldPoint, type Size } from '@/lib/coords';

/**
 * Drawing space of the control. The same numbers feed the SVG and `fieldFromTap`, so a
 * tap is converted with one scale value and the stored 0..1 position is exactly where
 * the marker is drawn. Home plate is at the bottom centre. The strip above the fence
 * arc, up to the top edge, is room to mark a ball hit over the fence.
 */
export const FIELD_VIEW: Size = { width: 260, height: 222 };
const HOME = { x: 130, y: 210 };
/** Fence radius, and how far the foul lines reach (45 degrees either side of straight up). */
const FENCE = 172;
const LINE_REACH = FENCE * Math.SQRT1_2;
const BASE_OFFSET = 44;
const MARKER_RADIUS = 7;

export const FIELD_LABEL = 'Hit location. Tap where the ball was hit. The shaded band above the fence is for a ball hit over it.';

/**
 * Spoken description of a marked spot. Left and right are as drawn from behind home plate.
 * Foul territory is outside the two foul lines.
 */
export function describeField(value: FieldPoint | null): string {
  if (!value) return 'No location marked';
  const dx = value.landing_x * FIELD_VIEW.width - HOME.x;
  const dy = HOME.y - value.landing_y * FIELD_VIEW.height;
  const side = dx < 0 ? 'left' : 'right';
  const fair = dy > 0 && Math.abs(dx) <= dy;
  if (!fair) return `Marked in foul territory, ${side}`;
  const distance = Math.hypot(dx, dy);
  const angle = (Math.atan2(dx, dy) * 180) / Math.PI;
  const lane = angle < -15 ? 'left' : angle > 15 ? 'right' : 'middle';
  if (distance > FENCE) return `Marked over the fence, ${lane === 'middle' ? 'center' : lane} field`;
  if (distance < BASE_OFFSET * 1.8) {
    return lane === 'middle' ? 'Marked in the infield, up the middle' : `Marked in the infield, ${lane} side`;
  }
  const field = lane === 'middle' ? 'center' : lane;
  return `Marked in the outfield, ${field} field`;
}

const diamond = (cx: number, cy: number, r: number) =>
  `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;

/**
 * Where the ball landed: a top-down field with foul lines, an outfield arc and the
 * infield, and a shaded band beyond the fence. Tapping places or moves the marker. It scales to whatever space its parent
 * gives it.
 */
export function Field({
  value,
  onChange,
}: {
  value: FieldPoint | null;
  onChange: (next: FieldPoint) => void;
}) {
  const theme = useTheme();
  const [avail, setAvail] = useState<Size | null>(null);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setAvail({ width, height });
  };

  const scale = avail
    ? Math.max(0.1, Math.min(avail.width / FIELD_VIEW.width, avail.height / FIELD_VIEW.height))
    : 1;
  const width = FIELD_VIEW.width * scale;
  const height = FIELD_VIEW.height * scale;

  const onPress = (event: GestureResponderEvent) => {
    const point = tapPoint(event);
    if (!point) return;
    onChange(fieldFromTap(point.x / scale, point.y / scale, FIELD_VIEW));
  };

  const marker = value
    ? {
        cx: Math.min(
          FIELD_VIEW.width - MARKER_RADIUS,
          Math.max(MARKER_RADIUS, value.landing_x * FIELD_VIEW.width)
        ),
        cy: Math.min(
          FIELD_VIEW.height - MARKER_RADIUS,
          Math.max(MARKER_RADIUS, value.landing_y * FIELD_VIEW.height)
        ),
      }
    : null;

  const leftEnd = { x: HOME.x - LINE_REACH, y: HOME.y - LINE_REACH };
  const rightEnd = { x: HOME.x + LINE_REACH, y: HOME.y - LINE_REACH };
  const first = { x: HOME.x + BASE_OFFSET, y: HOME.y - BASE_OFFSET };
  const second = { x: HOME.x, y: HOME.y - 2 * BASE_OFFSET };
  const third = { x: HOME.x - BASE_OFFSET, y: HOME.y - BASE_OFFSET };

  return (
    <View testID="field-area" style={styles.area} onLayout={onLayout}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={FIELD_LABEL}
        accessibilityValue={{ text: describeField(value) }}
        onPress={onPress}
        style={{ width, height }}>
        <Svg
          width={width}
          height={height}
          viewBox={`0 0 ${FIELD_VIEW.width} ${FIELD_VIEW.height}`}
          pointerEvents="none">
          {/* Over the fence: fair territory beyond the arc, up to the top edge. */}
          <Path
            d={`M ${leftEnd.x} ${leftEnd.y} A ${FENCE} ${FENCE} 0 0 1 ${rightEnd.x} ${rightEnd.y} L ${rightEnd.x + rightEnd.y} 0 L ${leftEnd.x - leftEnd.y} 0 Z`}
            fill={theme.surfaceContainerHighest}
            opacity={0.5}
          />
          {/* Fair territory: wedge between the foul lines, closed by the outfield arc. */}
          <Path
            d={`M ${HOME.x} ${HOME.y} L ${leftEnd.x} ${leftEnd.y} A ${FENCE} ${FENCE} 0 0 1 ${rightEnd.x} ${rightEnd.y} Z`}
            fill={theme.surfaceContainer}
            stroke={theme.onSurfaceVariant}
            strokeWidth={2}
          />
          <Line
            x1={HOME.x}
            y1={HOME.y}
            x2={leftEnd.x}
            y2={leftEnd.y}
            stroke={theme.onSurface}
            strokeWidth={2}
          />
          <Line
            x1={HOME.x}
            y1={HOME.y}
            x2={rightEnd.x}
            y2={rightEnd.y}
            stroke={theme.onSurface}
            strokeWidth={2}
          />
          <Polygon
            points={`${HOME.x},${HOME.y} ${first.x},${first.y} ${second.x},${second.y} ${third.x},${third.y}`}
            fill={theme.surfaceContainerHighest}
            stroke={theme.onSurfaceVariant}
            strokeWidth={1.5}
          />
          {[first, second, third].map((b, i) => (
            <Polygon
              key={i}
              points={diamond(b.x, b.y, 6)}
              fill={theme.surface}
              stroke={theme.onSurface}
              strokeWidth={1.5}
            />
          ))}
          <Polygon
            points={`${HOME.x},${HOME.y - 6} ${HOME.x + 6},${HOME.y} ${HOME.x + 4},${HOME.y + 6} ${HOME.x - 4},${HOME.y + 6} ${HOME.x - 6},${HOME.y}`}
            fill={theme.surface}
            stroke={theme.onSurface}
            strokeWidth={1.5}
          />
          {marker ? (
            <Circle
              cx={marker.cx}
              cy={marker.cy}
              r={MARKER_RADIUS}
              fill={theme.primaryContainer}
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
  area: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', minHeight: 0 },
});
