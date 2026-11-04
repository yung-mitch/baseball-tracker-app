import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { ErrorText, PrimaryButton, SectionLabel, Sheet, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useLightRoster, useNameSlot, type NameSlotVars } from '@/lib/game-api';
import { pickName } from '@/lib/light-roster';

type Props = {
  visible: boolean;
  gameId: string;
  teamId: string;
  teamName: string;
  /** 1 and up is a batting slot; 0 is the pitcher. */
  slot: number;
  /** The game version on screen; the write is refused if the game has moved on. */
  version: number;
  onClose: () => void;
};

/**
 * Names one slot of a name-only side: quick picks of players the team has used before, then first
 * name, last name and jersey, any one of which will do. Optional and never prompted (the opponent
 * naming control stays out of the way of scoring).
 */
export function SlotNameSheet(props: Props) {
  // Mounted only while open, so each opening starts with empty fields.
  return props.visible ? <SheetBody {...props} /> : null;
}

function SheetBody({ gameId, teamId, teamName, slot, version, onClose }: Props) {
  const theme = useTheme();
  const picks = useLightRoster(teamId);
  const nameSlot = useNameSlot(gameId);
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [jersey, setJersey] = useState('');

  const base = { teamId, slot, expectedVersion: version };
  const send = (vars: NameSlotVars) => nameSlot.mutate(vars, { onSuccess: onClose });
  const typed = { first: first.trim(), last: last.trim(), jersey: jersey.trim() };
  const empty = !typed.first && !typed.last && !typed.jersey;
  const onSave = () => {
    if (empty) return;
    send({
      ...base,
      ...(typed.first ? { firstName: typed.first } : {}),
      ...(typed.last ? { lastName: typed.last } : {}),
      ...(typed.jersey ? { jersey: typed.jersey } : {}),
    });
  };
  const title = slot === 0 ? 'Name the pitcher' : `Name batter ${slot}`;
  const busy = nameSlot.isPending;

  return (
    <Sheet visible title={title} subtitle={teamName} onClose={onClose}>
      {(picks.data ?? []).length > 0 ? (
        <View style={styles.group}>
          <SectionLabel>Played before</SectionLabel>
          {(picks.data ?? []).map((pick) => (
            <Pressable
              key={pick.playerId}
              accessibilityRole="button"
              accessibilityLabel={pickName(pick)}
              disabled={busy}
              onPress={() => send({ ...base, playerId: pick.playerId })}
              style={[styles.pick, { borderColor: theme.chalkLine, backgroundColor: theme.surfaceContainer }]}>
              <ThemedText type="small">{pickName(pick)}</ThemedText>
            </Pressable>
          ))}
        </View>
      ) : picks.isPending ? (
        <ActivityIndicator accessibilityLabel="Loading" />
      ) : null}
      <View style={styles.group}>
        <SectionLabel>Or type a new player</SectionLabel>
        <TextField label="First name" value={first} onChangeText={setFirst} maxLength={40} autoCapitalize="words" />
        <TextField label="Last name" value={last} onChangeText={setLast} maxLength={40} autoCapitalize="words" />
        <TextField label="Jersey" value={jersey} onChangeText={setJersey} maxLength={3} keyboardType="number-pad" />
      </View>
      {nameSlot.isError ? <ErrorText>{nameSlot.error.message}</ErrorText> : null}
      <PrimaryButton label="Save" disabled={empty} loading={busy} onPress={onSave} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  group: { gap: Spacing.sm },
  pick: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: Spacing.md,
    borderWidth: 1,
    borderRadius: 8,
  },
});
