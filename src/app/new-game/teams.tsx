import { Stack, useRouter } from 'expo-router';
import { View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { HeaderButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';

// Minimal screen so the Games "+" button has somewhere to go; the game setup
// flow replaces it.
export default function NewGameTeams() {
  const router = useRouter();

  return (
    <ThemedView style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: 'New game',
          headerLeft: () => <HeaderButton label="Cancel" onPress={() => router.back()} />,
        }}
      />
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: Spacing.four }}>
        <ThemedText themeColor="textSecondary">Coming soon</ThemedText>
      </View>
    </ThemedView>
  );
}
