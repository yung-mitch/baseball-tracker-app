import { WithActiveLeague } from '@/components/EmptyOrganization';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Stack, useRouter } from 'expo-router';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';

import { TeamBadge } from '@/components/TeamBadge';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { EmptyState, groupedRowFrame, HeaderButton, ListError, LoadingState, SectionLabel } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useElevation, useTheme } from '@/hooks/use-theme';
import { friendlyLoadError } from '@/lib/friendly-error';
import { usePermissions } from '@/lib/permissions';
import { useTeams } from '@/lib/roster-api';

const TEAMS_LOAD_ERROR = "Couldn't load the teams. Check your connection and try again.";

function RostersContent() {
  const router = useRouter();
  const theme = useTheme();
  const { cardBorderWidth } = useElevation();
  const { data, isPending, isError, error, refetch, isRefetching } = useTeams();
  // Only league staff may create teams.
  const { canManageLeague } = usePermissions();

  const newTeam = () => router.push('/rosters/new-team');

  let body;
  if (isPending) {
    body = <LoadingState />;
  } else if (isError) {
    body = <ListError message={friendlyLoadError(error, TEAMS_LOAD_ERROR)} onRetry={() => void refetch()} />;
  } else if (data.length === 0) {
    body = canManageLeague ? (
      <EmptyState
        title="Add your first team"
        body="Teams hold the players you pick from when you set up a game."
        actionLabel="Add team"
        onAction={newTeam}
      />
    ) : (
      <EmptyState
        title="No teams yet"
        body="Teams show up here once league staff add them."
      />
    );
  } else {
    body = (
      <FlatList
        data={data}
        keyExtractor={(team) => team.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.list}
        onRefresh={() => void refetch()}
        refreshing={isRefetching}
        ListHeaderComponent={
          <View accessible accessibilityRole="header" style={styles.count}>
            <SectionLabel>{data.length === 1 ? '1 team' : `${data.length} teams`}</SectionLabel>
          </View>
        }
        renderItem={({ item, index }) => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.name}
            onPress={() => router.push({ pathname: '/rosters/team/[id]', params: { id: item.id } })}
            style={({ pressed }) => [
              styles.row,
              groupedRowFrame(theme, cardBorderWidth, {
                first: index === 0,
                last: index === data.length - 1,
                pressed,
              }),
            ]}>
            <TeamBadge team={item} size="md" />
            <View style={styles.text}>
              <ThemedText type="headlineSm" style={styles.name} numberOfLines={1}>
                {item.name}
              </ThemedText>
              {item.shortName ? (
                <ThemedText type="labelSm" style={{ color: theme.tertiaryContainer }} numberOfLines={1}>
                  {item.shortName}
                </ThemedText>
              ) : null}
            </View>
            <MaterialIcons name="chevron-right" size={20} color={theme.outline} aria-hidden />
          </Pressable>
        )}
      />
    );
  }

  return (
    <ThemedView style={styles.flex}>
      <Stack.Screen
        options={{
          // The league's player directory is open to every member.
          headerLeft: () => (
            <HeaderButton label="Players" accessibilityLabel="All players" onPress={() => router.push('/rosters/players')} />
          ),
          headerRight: canManageLeague
            ? () => <HeaderButton label="+" accessibilityLabel="New team" onPress={newTeam} />
            : () => null,
        }}
      />
      {body}
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
  },
  count: { paddingBottom: Spacing.sm },
  // Fixed row height (D-82).
  row: {
    height: 60,
    paddingLeft: Spacing.md,
    paddingRight: 12,
    gap: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  text: { flex: 1, minWidth: 0, gap: 2 },
  name: { fontSize: 16, lineHeight: 20 },
});

/** The rosters tab: its screen, or the empty-organization state when no league is active. */
export default function RostersScreen() {
  return (
    <WithActiveLeague>
      <RostersContent />
    </WithActiveLeague>
  );
}
