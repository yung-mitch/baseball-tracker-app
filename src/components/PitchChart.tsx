import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Rect, Text as SvgText } from 'react-native-svg';

import { ZONE_RECT, ZONE_VIEW } from '@/components/StrikeZone';
import { ThemedText } from '@/components/themed-text';
import { ChipGroup } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { PITCH_FILTERS, PITCH_FILTER_LABEL, pitchChart, pitchGroup, type PitchFilter } from '@/lib/pitch-chart';
import type { AtBatPitch } from '@/lib/player-game';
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

const OUTCOME_WORDS: Record<string, string> = {
  ball: 'ball',
  called_strike: 'called strike',
  swinging_strike: 'swinging strike',
  foul: 'foul',
  foul_tip: 'foul tip',
  in_play: 'in play',
  hit_by_pitch: 'hit by pitch',
};

/** "1 ball, 2 called strike, 3 in play": an at-bat's marked pitches in order. */
export function atBatPitchWords(pitches: readonly AtBatPitch[]): string {
  return pitches.map((p) => `${p.pitchNumber} ${OUTCOME_WORDS[p.outcome] ?? p.outcome}`).join(', ');
}

const SMALL_WIDTH = 150;
const NUMBERED_DOT = 8;

/** The key under an at-bat's pitch chart (D-161). Read aloud as one line. */
export const AT_BAT_LEGEND_LABEL = "Key: filled circle, strike. Hollow circle, ball. Square, in play. Numbers are the pitch order. Catcher's view.";

/** What each mark on an at-bat's pitch chart means: strike, ball, in play (D-161). */
export function AtBatPitchLegend() {
  const theme = useTheme();
  const item = (mark: React.ReactNode, word: string) => (
    <View style={styles.legendItem}>
      <Svg width={12} height={12} viewBox="0 0 12 12">
        {mark}
      </Svg>
      <ThemedText type="small" themeColor="onSurfaceVariant">
        {word}
      </ThemedText>
    </View>
  );
  return (
    <View accessible accessibilityLabel={AT_BAT_LEGEND_LABEL} style={styles.legend}>
      {item(<Circle cx={6} cy={6} r={5} fill={theme.secondary} />, 'Strike')}
      {item(<Circle cx={6} cy={6} r={4.5} fill="none" stroke={theme.onSurfaceVariant} strokeWidth={1.5} />, 'Ball')}
      {item(<Rect x={1} y={1} width={10} height={10} fill={theme.surfaceTint} />, 'In play')}
      <ThemedText type="small" themeColor="onSurfaceVariant" style={styles.legendNote}>
        {"Numbered in pitch order · catcher's view"}
      </ThemedText>
    </View>
  );
}

/**
 * One at-bat's marked pitches over the zone, catcher's view (D-154), each numbered as thrown:
 * strikes filled, balls hollow, the ball put in play a square.
 */
export function AtBatPitchChart({ pitches }: { pitches: readonly AtBatPitch[] }) {
  const theme = useTheme();
  const height = (SMALL_WIDTH * ZONE_VIEW.height) / ZONE_VIEW.width;
  const clamp = (v: number) => Math.min(1.5, Math.max(-0.5, v));
  const at = (x: number, y: number) => ({
    cx: ZONE_RECT.x + clamp(x) * ZONE_RECT.width,
    cy: ZONE_RECT.y + clamp(y) * ZONE_RECT.height,
  });
  return (
    <View style={styles.atBat}>
      <View accessible accessibilityRole="image" accessibilityLabel={`Pitches: ${atBatPitchWords(pitches)}`}>
        <Svg width={SMALL_WIDTH} height={height} viewBox={`0 0 ${ZONE_VIEW.width} ${ZONE_VIEW.height}`}>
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
          {pitches.map((p) => {
            const { cx, cy } = at(p.zoneX, p.zoneY);
            const group = pitchGroup(p.outcome);
            const filled = group !== 'ball';
            const fill = group === 'in_play' ? theme.surfaceTint : group === 'strike' ? theme.secondary : 'none';
            return (
              <G key={p.pitchNumber}>
                {group === 'in_play' ? (
                  <Rect x={cx - NUMBERED_DOT} y={cy - NUMBERED_DOT} width={NUMBERED_DOT * 2} height={NUMBERED_DOT * 2} fill={fill} />
                ) : (
                  <Circle
                    cx={cx}
                    cy={cy}
                    r={NUMBERED_DOT}
                    fill={fill}
                    stroke={filled ? 'none' : theme.onSurfaceVariant}
                    strokeWidth={filled ? 0 : 1.5}
                  />
                )}
                <SvgText
                  x={cx}
                  y={cy + 3.5}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight="700"
                  fill={filled ? theme.onSecondary : theme.onSurface}>
                  {String(p.pitchNumber)}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      </View>
      <AtBatPitchLegend />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: Spacing.sm },
  center: { alignItems: 'center' },
  atBat: { width: SMALL_WIDTH, gap: Spacing.xs },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: Spacing.sm, rowGap: 2 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  legendNote: { width: '100%' },
});
