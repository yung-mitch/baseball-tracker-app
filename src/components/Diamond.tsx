import { StyleSheet, View } from 'react-native';
import Svg, { Polygon } from 'react-native-svg';

import { useTheme } from '@/hooks/use-theme';
import { runnersLabel, type Runners } from '@/lib/game-state';

const SIZE = 96;

// Each base is a small diamond centred on its corner of a 100x100 field.
function base(cx: number, cy: number, r = 11): string {
  return `${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}`;
}

const BASES = {
  second: base(50, 14),
  third: base(14, 50),
  first: base(86, 50),
} as const;
const HOME = '50,76 62,88 62,94 38,94 38,88';

/** The base diamond with a filled base wherever a runner stands. */
export function Diamond({ runners }: { runners: Runners }) {
  const theme = useTheme();
  const fillFor = (occupied: boolean) => (occupied ? theme.primaryContainer : theme.surfaceContainerHighest);

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={runnersLabel(runners)}
      style={styles.box}>
      <Svg width={SIZE} height={SIZE} viewBox="0 0 100 100">
        <Polygon
          points="50,14 86,50 50,86 14,50"
          fill="none"
          stroke={theme.onSurfaceVariant}
          strokeWidth={2}
        />
        {(['first', 'second', 'third'] as const).map((name) => (
          <Polygon
            key={name}
            points={BASES[name]}
            fill={fillFor(runners[name] !== null)}
            stroke={theme.onSurfaceVariant}
            strokeWidth={2}
          />
        ))}
        <Polygon points={HOME} fill={theme.surface} stroke={theme.onSurfaceVariant} strokeWidth={2} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { width: SIZE, height: SIZE },
});
