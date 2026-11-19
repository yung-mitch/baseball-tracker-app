import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Pressable, StyleSheet } from 'react-native';

import { MIN_TOUCH } from '@/components/ui';
import { useTheme } from '@/hooks/use-theme';

/**
 * The watchlist star (D-142, D-146): one list per member and league, shared by Pitcher
 * availability, a player's stats page and the Stats tab's Watchlist.
 */
export function WatchStar({ name, watched, onToggle }: { name: string; watched: boolean; onToggle: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={watched ? `Remove ${name} from your watchlist` : `Add ${name} to your watchlist`}
      accessibilityState={{ selected: watched }}
      hitSlop={8}
      onPress={onToggle}
      style={({ pressed }) => [styles.star, pressed && styles.pressed]}>
      <MaterialIcons
        name={watched ? 'star' : 'star-border'}
        size={24}
        color={watched ? theme.secondary : theme.onSurfaceVariant}
        aria-hidden
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  star: { width: MIN_TOUCH - 8, height: MIN_TOUCH - 8, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.6 },
});
