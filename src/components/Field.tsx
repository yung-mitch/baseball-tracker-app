import { useState } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, Line, Path, Polygon, Text as SvgText } from 'react-native-svg';

import { tapPoint } from '@/components/tap-point';
import { FontFamily, fontFor } from '@/constants/theme';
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

/**
 * Where the ball went, in words for the play summary: "right field", "the infield", "over the
 * left field fence", "foul territory". Null with no spot marked.
 */
export function landingWords(value: FieldPoint | null): string | null {
  if (!value) return null;
  const dx = value.landing_x * FIELD_VIEW.width - HOME.x;
  const dy = HOME.y - value.landing_y * FIELD_VIEW.height;
  if (!(dy > 0 && Math.abs(dx) <= dy)) return 'foul territory';
  const angle = (Math.atan2(dx, dy) * 180) / Math.PI;
  const field = angle < -15 ? 'left field' : angle > 15 ? 'right field' : 'center field';
  const distance = Math.hypot(dx, dy);
  if (distance > FENCE) return `over the ${field} fence`;
  if (distance < BASE_OFFSET * 1.8) return 'the infield';
  return field;
}

/** A runner where the play leaves them: a base (1-3), with a short label such as "#7". */
export type FieldRunner = { base: 1 | 2 | 3; label: string };

const diamond = (cx: number, cy: number, r: number) =>
  `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;

/**
 * Where the ball landed: a top-down field with chalk foul lines, an outfield arc and the
 * infield, and a shaded band beyond the fence. Tapping places or moves the marker, with a dashed
 * line from home plate to it. `runners` fills the bases where the play leaves runners (gold, with
 * their label), so the field doubles as the after-the-play diamond (D-84). It scales to whatever
 * space its parent gives it.
 */
export function Field({
  value,
  onChange,
  runners = [],
}: {
  value: FieldPoint | null;
  /** Leave out to draw the field read-only (a player's at-bat, D-154). */
  onChange?: (next: FieldPoint) => void;
  runners?: readonly FieldRunner[];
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
    if (!point || !onChange) return;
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
        accessible
        accessibilityRole={onChange ? 'button' : 'image'}
        accessibilityLabel={onChange ? FIELD_LABEL : `Where the ball went: ${describeField(value)}`}
        accessibilityValue={onChange ? { text: describeField(value) } : undefined}
        disabled={!onChange}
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
            opacity={0.6}
          />
          {/* Fair territory: wedge between the foul lines, closed by the outfield arc. */}
          <Path
            d={`M ${HOME.x} ${HOME.y} L ${leftEnd.x} ${leftEnd.y} A ${FENCE} ${FENCE} 0 0 1 ${rightEnd.x} ${rightEnd.y} Z`}
            fill={theme.surfaceTint}
            fillOpacity={0.22}
            stroke={theme.outline}
            strokeWidth={1}
          />
          {/* Chalk foul lines. */}
          <Line x1={HOME.x} y1={HOME.y} x2={leftEnd.x} y2={leftEnd.y} stroke={theme.surfaceContainerLowest} strokeWidth={2.5} />
          <Line x1={HOME.x} y1={HOME.y} x2={rightEnd.x} y2={rightEnd.y} stroke={theme.surfaceContainerLowest} strokeWidth={2.5} />
          <Polygon
            points={`${HOME.x},${HOME.y} ${first.x},${first.y} ${second.x},${second.y} ${third.x},${third.y}`}
            fill={theme.tertiaryFixedDim}
            fillOpacity={0.55}
          />
          {marker ? (
            <Path
              d={`M ${HOME.x} ${HOME.y} L ${marker.cx} ${marker.cy}`}
              stroke={theme.secondary}
              strokeWidth={2}
              strokeDasharray="5 5"
              fill="none"
            />
          ) : null}
          {([first, second, third] as const).map((b, i) => {
            const runner = runners.find((r) => r.base === i + 1);
            return runner ? (
              <Polygon key={i} points={diamond(b.x, b.y, 9)} fill={theme.trophyGold} />
            ) : (
              <Polygon
                key={i}
                points={diamond(b.x, b.y, 6)}
                fill={theme.surfaceContainerLowest}
                stroke={theme.outline}
                strokeWidth={1}
                strokeDasharray="3 2"
              />
            );
          })}
          {([first, second, third] as const).map((b, i) => {
            const runner = runners.find((r) => r.base === i + 1);
            if (!runner) return null;
            // Labels sit outside the diamond: right of first, left of third, beside second.
            const dx = i === 0 ? 14 : i === 2 ? -14 : 14;
            return (
              <SvgText
                key={`l${i}`}
                x={b.x + dx}
                y={b.y + 4}
                textAnchor={i === 2 ? 'end' : 'start'}
                fontSize={11}
                fontFamily={fontFor(FontFamily.body, '700')}
                fontWeight="700"
                fill={theme.onSurface}>
                {runner.label}
              </SvgText>
            );
          })}
          <Polygon
            points={`${HOME.x},${HOME.y - 6} ${HOME.x + 6},${HOME.y} ${HOME.x + 4},${HOME.y + 6} ${HOME.x - 4},${HOME.y + 6} ${HOME.x - 6},${HOME.y}`}
            fill={theme.surfaceContainerLowest}
            stroke={theme.outline}
            strokeWidth={1}
          />
          {marker ? (
            <>
              <Circle cx={marker.cx} cy={marker.cy} r={MARKER_RADIUS + 5} fill="none" stroke={theme.secondary} strokeOpacity={0.3} strokeWidth={4} />
              <Circle cx={marker.cx} cy={marker.cy} r={MARKER_RADIUS} fill={theme.secondary} />
            </>
          ) : null}
        </Svg>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  area: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', minHeight: 0 },
});
