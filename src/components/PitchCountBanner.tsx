import { StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { SecondaryButton } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import type { PitchBannerKind } from '@/lib/pitch-rules';

/**
 * The pitcher's count against the game's limit: amber as it nears (the warning), red at the limit
 * and when the next batter needs a new pitcher. With `onChangePitcher` set and a change required,
 * it offers the "Pitching change" shortcut. The text comes from `pitchBannerText`.
 */
export function PitchCountBanner({
  kind,
  text,
  onChangePitcher,
  disabled,
}: {
  kind: PitchBannerKind;
  text: string;
  /** Shown only while a change is required. */
  onChangePitcher?: () => void;
  disabled?: boolean;
}) {
  const theme = useTheme();
  // Gold as it nears the limit, error red at it; the text always says which.
  const color = kind === 'warning' ? theme.trophyGold : theme.error;
  return (
    <View
      testID="pitch-count-banner"
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={[styles.box, { backgroundColor: theme.surfaceContainerLowest, borderColor: color }]}>
      <ThemedText type="smallBold" style={styles.text}>
        {text}
      </ThemedText>
      {kind === 'change_required' && onChangePitcher ? (
        <SecondaryButton label="Pitching change" disabled={disabled} onPress={onChangePitcher} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: Radius.default, borderWidth: 2, padding: Spacing.sm, gap: Spacing.sm },
  text: { textAlign: 'center' },
});
