import { Pressable, StyleSheet, View } from 'react-native';
import Svg, { Line, Path, Polygon } from 'react-native-svg';

import { ThemedText } from '@/components/themed-text';
import { MIN_TOUCH } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { FIELD_POSITIONS } from '@/lib/fielding';

type Props = {
  /** "Fielded by" / "Put out by": tap order is the sequence. "Error by": one choice. */
  title: 'Fielded by' | 'Put out by' | 'Error by';
  mode: 'sequence' | 'single';
  value: readonly number[];
  onChange: (next: number[]) => void;
  disabled?: boolean;
};

/** Drawing space: home plate at the bottom centre, the outfield arc near the top. */
const VIEW = { width: 120, height: 100 };
const HOME = { x: 60, y: 94 };
const FENCE = 80;
const REACH = FENCE * Math.SQRT1_2;
const LEFT_END = { x: HOME.x - REACH, y: HOME.y - REACH };
const RIGHT_END = { x: HOME.x + REACH, y: HOME.y - REACH };
const BASE = 22;

/** Where each position's button sits on the drawing (D-156). */
export const POSITION_SPOTS: Record<number, { x: number; y: number }> = {
  1: { x: 60, y: 70 },
  2: { x: 60, y: 89 },
  3: { x: 85, y: 64 },
  4: { x: 72, y: 47 },
  5: { x: 35, y: 64 },
  6: { x: 48, y: 47 },
  7: { x: 24, y: 28 },
  8: { x: 60, y: 14 },
  9: { x: 96, y: 28 },
};

/** The tap numbers a position holds in a sequence: 6-4-6 gives SS "1, 3". */
export function tapOrder(value: readonly number[], position: number): number[] {
  return value.flatMap((p, i) => (p === position ? [i + 1] : []));
}

/**
 * The fielders on a drawn field (D-156): tap the positions in the order the ball went and each
 * shows its place in the sequence (6-4-3 numbers SS 1, 2B 2, 1B 3). A position can be tapped
 * again, for a rundown. In single mode ("Error by") a tap picks or clears one position. Undo
 * drops the last tap; Clear empties the sequence.
 */
export function FieldingPicker({ title, mode, value, onChange, disabled = false }: Props) {
  const theme = useTheme();
  const press = (position: number) => {
    if (mode === 'single') onChange(value[0] === position ? [] : [position]);
    else onChange([...value, position]);
  };
  const link = (label: string, accessibilityLabel: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={styles.link}>
      <ThemedText type="smallBold" style={{ color: theme.primary }}>
        {label}
      </ThemedText>
    </Pressable>
  );

  return (
    <View style={styles.group}>
      <View style={styles.header}>
        <ThemedText type="smallBold" themeColor="onSurfaceVariant" style={styles.flex}>
          {title}
          {value.length > 0 ? `: ${value.join('-')}` : mode === 'single' ? '' : ' (optional)'}
        </ThemedText>
        {mode === 'sequence' && value.length > 0 ? (
          <>
            {link('Undo', 'Remove the last fielder', () => onChange(value.slice(0, -1)))}
            {link('Clear', 'Clear fielders', () => onChange([]))}
          </>
        ) : null}
      </View>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        {mode === 'single' ? 'Tap the fielder who made the error.' : 'Tap the fielders in the order the ball went.'}
      </ThemedText>
      <View style={styles.field}>
        <Svg
          width="100%"
          height="100%"
          viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}
          pointerEvents="none"
          aria-hidden>
          <Path
            d={`M ${HOME.x} ${HOME.y} L ${LEFT_END.x} ${LEFT_END.y} A ${FENCE} ${FENCE} 0 0 1 ${RIGHT_END.x} ${RIGHT_END.y} Z`}
            fill={theme.surfaceTint}
            fillOpacity={0.22}
            stroke={theme.outline}
            strokeWidth={0.5}
          />
          <Line x1={HOME.x} y1={HOME.y} x2={LEFT_END.x} y2={LEFT_END.y} stroke={theme.surfaceContainerLowest} strokeWidth={1.2} />
          <Line x1={HOME.x} y1={HOME.y} x2={RIGHT_END.x} y2={RIGHT_END.y} stroke={theme.surfaceContainerLowest} strokeWidth={1.2} />
          <Polygon
            points={`${HOME.x},${HOME.y} ${HOME.x + BASE},${HOME.y - BASE} ${HOME.x},${HOME.y - 2 * BASE} ${HOME.x - BASE},${HOME.y - BASE}`}
            fill={theme.tertiaryFixedDim}
            fillOpacity={0.55}
          />
        </Svg>
        {FIELD_POSITIONS.map((p) => {
          const spot = POSITION_SPOTS[p.position];
          const order = tapOrder(value, p.position);
          const selected = order.length > 0;
          const where = selected ? (mode === 'single' ? ', chosen' : `, number ${order.join(' and ')}`) : '';
          return (
            <Pressable
              key={p.position}
              accessibilityRole={mode === 'single' ? 'radio' : 'button'}
              accessibilityLabel={`${title} ${p.position} ${p.label}`}
              accessibilityHint={selected ? `Selected${where}` : undefined}
              accessibilityState={{ selected, disabled }}
              disabled={disabled}
              onPress={() => press(p.position)}
              style={({ pressed }) => [
                styles.spot,
                {
                  left: `${(spot.x / VIEW.width) * 100}%`,
                  top: `${(spot.y / VIEW.height) * 100}%`,
                  backgroundColor: selected ? theme.primaryContainer : theme.surfaceContainerLowest,
                  borderColor: selected ? theme.primaryContainer : theme.outline,
                },
                (pressed || disabled) && styles.dim,
              ]}>
              <ThemedText
                type="smallBold"
                style={{ color: selected ? theme.onPrimaryFill : theme.onSurface }}>
                {p.label}
              </ThemedText>
              {selected && mode === 'sequence' ? (
                <View style={[styles.badge, { backgroundColor: theme.secondary }]}>
                  <ThemedText type="smallBold" style={[styles.badgeText, { color: theme.onPrimaryFill }]}>
                    {order.join(',')}
                  </ThemedText>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const HALF = MIN_TOUCH / 2;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  group: { gap: Spacing.xs },
  header: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  link: { minHeight: 28, justifyContent: 'center' },
  field: {
    width: '100%',
    maxWidth: 360,
    alignSelf: 'center',
    aspectRatio: VIEW.width / VIEW.height,
  },
  spot: {
    position: 'absolute',
    width: MIN_TOUCH,
    height: MIN_TOUCH,
    marginLeft: -HALF,
    marginTop: -HALF,
    borderRadius: HALF,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -6,
    right: -6,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 11, lineHeight: 14 },
  dim: { opacity: 0.5 },
});
