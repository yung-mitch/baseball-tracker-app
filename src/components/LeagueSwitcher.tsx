import { useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { Pill } from '@/components/league/settings-ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { MIN_TOUCH, SecondaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLeague } from '@/lib/league-context';
import { membershipRoleSummary } from '@/lib/league-settings';

/**
 * The header title of Home, Games and Stats: the active league's name with a ▾. It opens a
 * sheet of the active organization's leagues the user can reach, each with their role in it.
 * With one league it is plain text. Leagues of other organizations are never listed: switch
 * organization in Settings first.
 */
export function LeagueSwitcher({ fallbackTitle = '' }: { fallbackTitle?: string }) {
  const theme = useTheme();
  const { activeLeague, leaguesInActiveOrg, isSuperAdmin, setActiveLeague } = useLeague();
  const [open, setOpen] = useState(false);

  const title = activeLeague?.name ?? fallbackTitle;
  if (leaguesInActiveOrg.length < 2) {
    return (
      <ThemedText type="smallBold" numberOfLines={1} accessibilityRole="header">
        {title}
      </ThemedText>
    );
  }

  async function choose(leagueId: string) {
    setOpen(false);
    try {
      await setActiveLeague(leagueId);
    } catch {
      // Only a league of another organization is refused, and this sheet never lists one.
    }
  }

  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, switch league`}
        hitSlop={8}
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.title, pressed && styles.pressed]}>
        <ThemedText type="smallBold" numberOfLines={1} style={styles.titleText}>
          {title}
        </ThemedText>
        <ThemedText type="smallBold">{' ▾'}</ThemedText>
      </Pressable>
      <Modal
        visible={open}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setOpen(false)}>
        <ThemedView style={styles.sheet}>
          <ThemedText type="subtitle" accessibilityRole="header">
            Switch league
          </ThemedText>
          <View style={styles.list} accessibilityRole="radiogroup">
            {leaguesInActiveOrg.map((league) => {
              const selected = league.id === activeLeague?.id;
              const roles = membershipRoleSummary(league, isSuperAdmin);
              return (
                <Pressable
                  key={league.id}
                  accessibilityRole="radio"
                  accessibilityLabel={`${league.name}, ${roles}`}
                  accessibilityState={{ selected }}
                  onPress={() => void choose(league.id)}
                  style={({ pressed }) => [
                    styles.row,
                    { backgroundColor: selected ? theme.backgroundSelected : theme.backgroundElement },
                    pressed && styles.pressed,
                  ]}>
                  <View style={styles.flex}>
                    <ThemedText style={styles.bold}>{league.name}</ThemedText>
                    <ThemedText type="small" themeColor="textSecondary">
                      {roles}
                    </ThemedText>
                  </View>
                  {selected ? <Pill label="Active" tone="good" /> : null}
                </Pressable>
              );
            })}
          </View>
          <SecondaryButton label="Close" onPress={() => setOpen(false)} />
        </ThemedView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bold: { fontWeight: '600' },
  title: { flexDirection: 'row', alignItems: 'center', maxWidth: 240 },
  titleText: { flexShrink: 1 },
  sheet: { flex: 1, padding: Spacing.three, gap: Spacing.three },
  list: { gap: Spacing.two },
  row: {
    minHeight: MIN_TOUCH,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
  pressed: { opacity: 0.6 },
});
