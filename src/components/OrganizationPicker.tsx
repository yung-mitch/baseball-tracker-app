import { Pressable, StyleSheet, View } from 'react-native';

import { Pill } from '@/components/league/settings-ui';
import { ThemedText } from '@/components/themed-text';
import { MIN_TOUCH } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLeague } from '@/lib/league-context';
import { organizationRoleLabel } from '@/lib/league-switcher';

/**
 * The organizations the user can see, one radio row each; choosing one calls
 * `setActiveOrganization`, which lands on that organization's remembered league. Renders nothing
 * with a single organization: there is nothing to switch to.
 */
export function OrganizationPicker() {
  const theme = useTheme();
  const { organizations, activeOrganization, setActiveOrganization } = useLeague();
  if (organizations.length < 2) return null;

  return (
    <View style={styles.group} accessibilityRole="radiogroup" accessibilityLabel="Switch organization">
      <ThemedText type="smallBold">Switch organization</ThemedText>
      {organizations.map((org) => {
        const selected = org.id === activeOrganization?.id;
        const role = organizationRoleLabel(org.role);
        return (
          <Pressable
            key={org.id}
            accessibilityRole="radio"
            accessibilityLabel={`${org.name}, ${role}`}
            accessibilityState={{ selected }}
            onPress={() => void setActiveOrganization(org.id)}
            style={({ pressed }) => [
              styles.row,
              { backgroundColor: selected ? theme.backgroundSelected : theme.backgroundElement },
              pressed && styles.pressed,
            ]}>
            <View style={styles.flex}>
              <ThemedText style={styles.bold}>{org.name}</ThemedText>
              <ThemedText type="small" themeColor="textSecondary">
                {role}
              </ThemedText>
            </View>
            {selected ? <Pill label="Active" tone="good" /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bold: { fontWeight: '600' },
  group: { gap: Spacing.two },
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
