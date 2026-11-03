import { StyleSheet, View } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';

import { useTheme } from '@/hooks/use-theme';
import { runnersLabel, type Runners } from '@/lib/game-state';

/** Width and height of each size; the bases sit on a 56x40 grid scaled to fit. */
const SIZES = { sm: { w: 40, h: 28 }, md: { w: 56, h: 40 }, lg: { w: 84, h: 60 } } as const;

// Base centres on the 56x40 grid: second at the top, third left, first right (catcher's view).
const CENTRES = { second: [28, 9], third: [10, 27], first: [46, 27] } as const;

/** A base: a square rotated 45°, `r` from centre to corner. */
function base([cx, cy]: readonly [number, number], r: number): string {
  return `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;
}

/**
 * The three bases as the design system draws them: an occupied base is a filled `trophy-gold`
 * diamond, an empty one a dashed outline, so the state reads by shape as well as color. `onPine`
 * draws the empty outlines in sage, for the pine score card.
 */
export function Diamond({
  runners,
  size = 'md',
  onPine,
}: {
  runners: Runners;
  size?: keyof typeof SIZES;
  onPine?: boolean;
}) {
  const theme = useTheme();
  const { w, h } = SIZES[size];
  const empty = onPine ? theme.onPrimaryContainer : theme.outline;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={runnersLabel(runners)}
      style={[styles.box, { width: w, height: h }]}>
      <Svg width={w} height={h} viewBox="0 0 56 40">
        {(['first', 'second', 'third'] as const).map((name) => {
          const occupied = runners[name] !== null;
          return occupied ? (
            <Polygon key={name} points={base(CENTRES[name], 9)} fill={theme.trophyGold} />
          ) : (
            <Polygon
              key={name}
              points={base(CENTRES[name], 7.5)}
              fill="none"
              stroke={empty}
              strokeWidth={1.5}
              strokeDasharray="3 2"
            />
          );
        })}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center' },
});
