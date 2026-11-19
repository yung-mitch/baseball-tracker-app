import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Rect } from 'react-native-svg';

import { ZONE_RECT, ZONE_VIEW } from '@/components/StrikeZone';
import { ThemedText } from '@/components/themed-text';
import { ChipGroup } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { PITCH_FILTERS, PITCH_FILTER_LABEL, pitchChart, type PitchFilter } from '@/lib/pitch-chart';
import type { PitchLocation } from '@/lib/stats-api';

const DOT = 4.5;
const MAX_WIDTH = 220;

/**
 * Where a pitcher's marked pitches crossed the plate, catcher's view (D-148): strikes filled,
 * balls hollow, balls in play as squares, over the same zone the scorer taps. A chip row picks
 * which results show.
 */
export function PitchChart({ pitches }: { pitches: readonly PitchLocation[] }) {
  const theme = useTheme();
  const [filter, setFilter] = useState<PitchFilter>('all');
  const chart = pitchChart(pitches, filter);

  if (chart.total === 0) {
    return (
      <ThemedText themeColor="onSurfaceVariant">
        No pitch locations yet. They appear when the scorer marks where pitches cross the plate.
      </ThemedText>
    );
  }

  const third = ZONE_RECT.width / 3;
  const rowHeight = ZONE_RECT.height / 3;
  const at = (x: number, y: number) => ({
    cx: ZONE_RECT.x + x * ZONE_RECT.width,
    cy: ZONE_RECT.y + y * ZONE_RECT.height,
  });
  const share = chart.inZoneShare === null ? '–' : `${Math.round(chart.inZoneShare * 100)}%`;
  const summary = `${chart.points.length} of ${chart.total} marked pitches shown. ${share} in the strike zone. ${chart.counts.strike} strikes, ${chart.counts.ball} balls, ${chart.counts.in_play} in play.`;
  const width = MAX_WIDTH;
  const height = (MAX_WIDTH * ZONE_VIEW.height) / ZONE_VIEW.width;

  return (
    <View style={styles.wrap}>
      <ChipGroup
        label="Show"
        options={PITCH_FILTERS}
        value={filter}
        allowClear={false}
        onChange={(next) => next && setFilter(next)}
        formatLabel={(f) => PITCH_FILTER_LABEL[f]}
      />
      <View accessible accessibilityRole="image" accessibilityLabel={`Pitch locations. ${summary}`} style={styles.center}>
        <Svg width={width} height={height} viewBox={`0 0 ${ZONE_VIEW.width} ${ZONE_VIEW.height}`}>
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
          {chart.points.map((p) => {
            const { cx, cy } = at(p.x, p.y);
            if (p.group === 'in_play') {
              return (
                <Rect
                  key={p.id}
                  x={cx - DOT}
                  y={cy - DOT}
                  width={DOT * 2}
                  height={DOT * 2}
                  fill={theme.surfaceTint}
                  opacity={0.85}
                />
              );
            }
            return p.group === 'strike' ? (
              <Circle key={p.id} cx={cx} cy={cy} r={DOT} fill={theme.secondary} opacity={0.8} />
            ) : (
              <Circle key={p.id} cx={cx} cy={cy} r={DOT} fill="none" stroke={theme.onSurfaceVariant} strokeWidth={1.5} />
            );
          })}
        </Svg>
      </View>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        {`${share} in the zone · ${chart.counts.strike} strikes (filled) · ${chart.counts.ball} balls (hollow) · ${chart.counts.in_play} in play (squares). Catcher's view.`}
      </ThemedText>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.sm },
  center: { alignItems: 'center' },
});
