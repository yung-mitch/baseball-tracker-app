import { StyleSheet, View } from 'react-native';

import { BaserunningNotes, BattingTable, PitchingTable } from '@/components/BoxScoreTables';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import type { BattingLine, BattingTotals, BoxScore, PitchingLine } from '@/lib/box-score';
import { sumBatting } from '@/lib/box-score';

function Section({
  title,
  batting,
  battingTotals,
  pitching,
}: {
  title: string;
  batting: BattingLine[];
  battingTotals: BattingTotals | null;
  pitching: PitchingLine[];
}) {
  return (
    <View style={styles.section}>
      <ThemedText type="subtitle" accessibilityRole="header">
        {title}
      </ThemedText>
      <BattingTable lines={batting} totals={battingTotals} />
      <PitchingTable lines={pitching} />
      <BaserunningNotes batting={batting} pitching={pitching} />
    </View>
  );
}

/** Both teams' box scores (and anyone the rosters do not account for), shared by the box-score and results screens. */
export function BoxScoreSections({ box }: { box: BoxScore }) {
  const { away, home, unassigned } = box;
  const hasOthers = unassigned.batting.length > 0 || unassigned.pitching.length > 0;
  return (
    <>
      <Section
        title={`${away.name} (away)`}
        batting={away.batting}
        battingTotals={away.battingTotals}
        pitching={away.pitching}
      />
      <Section
        title={`${home.name} (home)`}
        batting={home.batting}
        battingTotals={home.battingTotals}
        pitching={home.pitching}
      />
      {hasOthers ? (
        <Section
          title="Other players"
          batting={unassigned.batting}
          battingTotals={unassigned.batting.length > 0 ? sumBatting(unassigned.batting) : null}
          pitching={unassigned.pitching}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  section: { gap: Spacing.sm },
});
