import { Button } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { useSession } from '@/lib/auth';

// TEMPORARY placeholder so signed-in users have somewhere to land. Task 5
// replaces this with the real tab navigator.
export default function SignedInPlaceholder() {
  const { signOut } = useSession();

  return (
    <ThemedView style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 }}>
      <ThemedText>Signed in</ThemedText>
      <Button title="Sign out" onPress={() => void signOut()} />
    </ThemedView>
  );
}
