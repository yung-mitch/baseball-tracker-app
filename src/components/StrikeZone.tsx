import { useState } from 'react';
import { Pressable, StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Svg, { Circle, G, Line, Rect, Text as SvgText } from 'react-native-svg';

import { tapPoint } from '@/components/tap-point';
import { FontFamily, fontFor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { zoneFromTap, type Rect as RectBox, type Size, type ZonePoint } from '@/lib/coords';

/**
 * Drawing space of the control: the ball area, with the strike zone inside it. The same numbers
 * feed the SVG and `zoneFromTap`, so what is drawn as the strike zone is exactly what the
 * coordinates are relative to. The zone is taller than wide, as a batter's zone is.
 */
export const ZONE_VIEW: Size = { width: 168, height: 236 };
export const ZONE_RECT: RectBox = { x: 12, y: 28, width: 144, height: 180 };
/** Room on each side of the ball area for the batter, in the same units. */
export const SIDE_WIDTH = 84;
const MARKER_RADIUS = 9;
/** The batter figure's drawing (64 x 160), shown at 84 x 210 beside the 236-tall ball area. */
const BATTER_VIEW: Size = { width: 64, height: 160 };
const BATTER_HEIGHT = 210;

export const ZONE_LABEL = 'Pitch location. Tap to mark where the pitch crossed the plate.';

/** Spoken description of a marked location. Left and right are as drawn, the catcher's view. */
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

/** Where a batter stands in the catcher's view: a right-handed batter left of the plate. */
export function batterSide(bats: 'L' | 'R' | 'S' | null | undefined): 'left' | 'right' | null {
  if (bats === 'R') return 'left';
  if (bats === 'L') return 'right';
  // Switch hitters (and an unknown side) get no figure for now.
  return null;
}

/** A plain batter silhouette with the bat raised, facing the plate from the left. */
function Batter({ height, mirrored }: { height: number; mirrored: boolean }) {
  const theme = useTheme();
  const width = (height * BATTER_VIEW.width) / BATTER_VIEW.height;
  const body = theme.onSurfaceVariant;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={
        mirrored ? 'Left-handed batter, on the right of the plate' : 'Right-handed batter, on the left of the plate'
      }
      style={mirrored ? styles.mirrored : undefined}>
      <Svg width={width} height={height} viewBox={`0 0 ${BATTER_VIEW.width} ${BATTER_VIEW.height}`}>
        <Line x1={40} y1={40} x2={14} y2={4} stroke={theme.tertiaryContainer} strokeWidth={5} strokeLinecap="round" />
        <G opacity={0.55}>
          <Circle cx={32} cy={26} r={11} fill={body} />
          <Rect x={22} y={40} width={20} height={50} rx={9} fill={body} />
          <Line x1={27} y1={88} x2={16} y2={150} stroke={body} strokeWidth={10} strokeLinecap="round" />
          <Line x1={37} y1={88} x2={48} y2={150} stroke={body} strokeWidth={10} strokeLinecap="round" />
          <Line x1={40} y1={48} x2={42} y2={40} stroke={body} strokeWidth={8} strokeLinecap="round" />
        </G>
      </Svg>
    </View>
  );
}

/**
 * Where the pitch crossed the plate, in the catcher's view: a 3x3 strike zone inside a dashed
 * ball area, with the batter drawn on their side of the plate from the player's Bats field (D-84).
 * Tapping the ball area places or moves the marker. It scales to whatever space its parent gives
 * it, keeping room for a batter on either side so the zone never moves.
 */
export function StrikeZone({
  value,
  onChange,
  bats,
}: {
  value: ZonePoint | null;
  onChange: (next: ZonePoint) => void;
  bats?: 'L' | 'R' | 'S' | null;
}) {
  const theme = useTheme();
  const [avail, setAvail] = useState<Size | null>(null);
  const side = batterSide(bats);

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setAvail({ width, height });
  };

  const fullWidth = ZONE_VIEW.width + SIDE_WIDTH * 2;
  const scale = avail
    ? Math.max(0.1, Math.min(avail.width / fullWidth, avail.height / ZONE_VIEW.height))
    : 1;
  const width = ZONE_VIEW.width * scale;
  const height = ZONE_VIEW.height * scale;

  const onPress = (event: GestureResponderEvent) => {
    const point = tapPoint(event);
    if (!point) return;
    onChange(zoneFromTap(point.x / scale, point.y / scale, ZONE_VIEW, ZONE_RECT));
  };

  const third = ZONE_RECT.width / 3;
  const rowHeight = ZONE_RECT.height / 3;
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

  const slot = (where: 'left' | 'right') => (
    <View style={[styles.slot, { width: SIDE_WIDTH * scale, height }]}>
      {side === where ? <Batter height={BATTER_HEIGHT * scale} mirrored={where === 'right'} /> : null}
    </View>
  );

  return (
    <View testID="strike-zone-area" style={styles.area} onLayout={onLayout}>
      <View style={styles.row}>
        {slot('left')}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={ZONE_LABEL}
          accessibilityValue={{ text: describeZone(value) }}
          onPress={onPress}
          style={{ width, height }}>
          <Svg width={width} height={height} viewBox={`0 0 ${ZONE_VIEW.width} ${ZONE_VIEW.height}`} pointerEvents="none">
            <Rect
              x={1}
              y={1}
              width={ZONE_VIEW.width - 2}
              height={ZONE_VIEW.height - 2}
              rx={12}
              fill={theme.surfaceContainer}
              stroke={theme.outline}
              strokeWidth={1}
              strokeDasharray="4 3"
            />
            <SvgText
              x={ZONE_VIEW.width / 2}
              y={17}
              textAnchor="middle"
              fontSize={10}
              fontFamily={fontFor(FontFamily.body, '700')}
              fontWeight="700"
              letterSpacing={0.6}
              fill={theme.onSurfaceVariant}>
              BALL
            </SvgText>
            <Rect
              x={ZONE_RECT.x}
              y={ZONE_RECT.y}
              width={ZONE_RECT.width}
              height={ZONE_RECT.height}
              rx={4}
              fill={theme.surfaceContainerLowest}
              stroke={theme.primaryContainer}
              strokeWidth={2.5}
            />
            {[1, 2].map((i) => (
              <Line
                key={`v${i}`}
                x1={ZONE_RECT.x + third * i}
                y1={ZONE_RECT.y}
                x2={ZONE_RECT.x + third * i}
                y2={ZONE_RECT.y + ZONE_RECT.height}
                stroke={theme.outlineVariant}
                strokeWidth={1}
              />
            ))}
            {[1, 2].map((i) => (
              <Line
                key={`h${i}`}
                x1={ZONE_RECT.x}
                y1={ZONE_RECT.y + rowHeight * i}
                x2={ZONE_RECT.x + ZONE_RECT.width}
                y2={ZONE_RECT.y + rowHeight * i}
                stroke={theme.outlineVariant}
                strokeWidth={1}
              />
            ))}
            {marker ? (
              <>
                <Circle cx={marker.cx} cy={marker.cy} r={MARKER_RADIUS + 3} fill={theme.secondary} opacity={0.25} />
                <Circle cx={marker.cx} cy={marker.cy} r={MARKER_RADIUS} fill={theme.secondary} />
              </>
            ) : null}
          </Svg>
        </Pressable>
        {slot('right')}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  area: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'flex-end' },
  slot: { alignItems: 'center', justifyContent: 'flex-end' },
  mirrored: { transform: [{ scaleX: -1 }] },
});
