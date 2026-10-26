import type { PropsWithChildren } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/** Minimum touch target on a phone. */
export const MIN_TOUCH = 44;

export function PrimaryButton({
  label,
  onPress,
  disabled,
  loading,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
  const theme = useTheme();
  const inactive = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primary,
        { backgroundColor: theme.accent },
        (pressed || inactive) && styles.dim,
      ]}>
      {loading ? (
        <ActivityIndicator color="#ffffff" />
      ) : (
        <ThemedText style={styles.primaryText}>{label}</ThemedText>
      )}
    </Pressable>
  );
}

/** Lower-emphasis action: outlined, accent text (danger colour when destructive). */
export function SecondaryButton({
  label,
  onPress,
  disabled,
  loading,
  destructive,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  destructive?: boolean;
  /** Defaults to the label; set it when several buttons share a short label. */
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const inactive = disabled || loading;
  const color = destructive ? theme.danger : theme.accent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.secondary,
        { borderColor: color },
        (pressed || inactive) && styles.dim,
      ]}>
      {loading ? (
        <ActivityIndicator color={color} />
      ) : (
        <ThemedText style={{ color, fontWeight: '600' }}>{label}</ThemedText>
      )}
    </Pressable>
  );
}

/** Text button for navigation headers (Save, Cancel, +). */
export function HeaderButton({
  label,
  accessibilityLabel,
  onPress,
  disabled,
  bold,
}: {
  label: string;
  accessibilityLabel?: string;
  onPress: () => void;
  disabled?: boolean;
  bold?: boolean;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.header, (pressed || disabled) && styles.dim]}>
      <ThemedText
        style={{ color: theme.accent, fontSize: label === '+' ? 28 : 17, fontWeight: bold ? '700' : '500' }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

export function EmptyState({
  title,
  body,
  actionLabel,
  onAction,
}: {
  title: string;
  body: string;
  /** Omit both for a read-only empty state (a user who cannot add anything). */
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View style={styles.empty}>
      <ThemedText type="subtitle" style={styles.center}>
        {title}
      </ThemedText>
      <ThemedText themeColor="textSecondary" style={styles.center}>
        {body}
      </ThemedText>
      {actionLabel && onAction ? <PrimaryButton label={actionLabel} onPress={onAction} /> : null}
    </View>
  );
}

export function ErrorText({ children }: PropsWithChildren) {
  const theme = useTheme();
  return (
    <ThemedText type="small" style={{ color: theme.danger }} accessibilityRole="alert">
      {children}
    </ThemedText>
  );
}

export function LoadingState() {
  return (
    <View style={styles.empty}>
      <ActivityIndicator accessibilityLabel="Loading" />
    </View>
  );
}

export function ListError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.empty}>
      <ErrorText>{message}</ErrorText>
      <PrimaryButton label="Try again" onPress={onRetry} />
    </View>
  );
}

export const STALE_DATA_TEXT = "Couldn't refresh the game. Showing the last known state.";

/**
 * A small, non-blocking notice for a failed background refetch: the screen keeps showing the
 * data it already has (and whatever the scorer was entering) instead of an error page.
 */
export function StaleDataBanner({ onRetry }: { onRetry: () => void }) {
  const theme = useTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[styles.stale, { backgroundColor: theme.backgroundSelected }]}>
      <ThemedText type="small" style={styles.flex}>
        {STALE_DATA_TEXT}
      </ThemedText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry"
        hitSlop={8}
        onPress={onRetry}
        style={({ pressed }) => [styles.staleRetry, pressed && styles.dim]}>
        <ThemedText type="smallBold" style={{ color: theme.accent }}>
          Retry
        </ThemedText>
      </Pressable>
    </View>
  );
}

export function TextField({
  label,
  error,
  ...input
}: TextInputProps & { label: string; error?: string | null }) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <ThemedText type="smallBold">{label}</ThemedText>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={theme.textSecondary}
        style={[
          styles.input,
          { backgroundColor: theme.backgroundElement, color: theme.text },
          error ? { borderColor: theme.danger } : null,
        ]}
        {...input}
      />
      {error ? <ErrorText>{error}</ErrorText> : null}
    </View>
  );
}

/**
 * Single-choice chips. Tapping the selected chip clears it when `allowClear` is set. Options are
 * shown as they are, or through `formatLabel` when they are ids (a season id shown by its name); a
 * formatted chip is announced by its text alone, and the group by `label` (so "Tigers" is still
 * heard as one of the "Scope" choices).
 */
export function ChipGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  allowClear = true,
  formatLabel,
}: {
  label: string;
  options: readonly T[];
  value: T | null;
  onChange: (next: T | null) => void;
  allowClear?: boolean;
  formatLabel?: (option: T) => string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <ThemedText type="smallBold">{label}</ThemedText>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((option) => {
          const selected = option === value;
          const text = formatLabel ? formatLabel(option) : option;
          return (
            <Pressable
              key={option}
              accessibilityRole="radio"
              accessibilityLabel={formatLabel ? text : `${label} ${option}`}
              accessibilityState={{ selected }}
              onPress={() => onChange(selected && allowClear ? null : option)}
              style={({ pressed }) => [
                styles.chip,
                { backgroundColor: selected ? theme.accent : theme.backgroundElement },
                pressed && styles.dim,
              ]}>
              <ThemedText style={{ color: selected ? '#ffffff' : theme.text, fontWeight: '600' }}>
                {text}
              </ThemedText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

/** A labelled on/off switch. `hint` says what it does, or why it is off limits. */
export function SwitchField({
  label,
  value,
  onValueChange,
  disabled,
  hint,
  accessibilityLabel,
}: {
  label: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  hint?: string | null;
  /** Defaults to the label. */
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <View style={styles.switchRow}>
        <ThemedText type="smallBold" style={styles.flex}>
          {label}
        </ThemedText>
        <Switch
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityState={{ disabled: !!disabled, checked: value }}
          value={value}
          onValueChange={onValueChange}
          disabled={disabled}
          trackColor={{ true: theme.accent }}
        />
      </View>
      {hint ? (
        <ThemedText type="small" themeColor="textSecondary">
          {hint}
        </ThemedText>
      ) : null}
    </View>
  );
}

/** Scrollable form body that keeps focused fields clear of the keyboard. */
export function FormScreen({ children }: PropsWithChildren) {
  const theme = useTheme();
  return (
    <KeyboardAvoidingView
      style={[styles.flex, { backgroundColor: theme.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.form}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag">
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  primary: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.four,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondary: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.two,
    borderWidth: 2,
    paddingHorizontal: Spacing.four,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryText: { color: '#ffffff', fontWeight: '600' },
  dim: { opacity: 0.5 },
  header: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    paddingHorizontal: Spacing.two,
    alignItems: 'center',
    justifyContent: 'center',
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.three,
    padding: Spacing.four,
  },
  center: { textAlign: 'center' },
  stale: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    borderRadius: Spacing.two,
    paddingHorizontal: Spacing.two,
    paddingVertical: Spacing.one,
  },
  staleRetry: { minHeight: 28, justifyContent: 'center' },
  field: { gap: Spacing.two },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.three, minHeight: MIN_TOUCH },
  input: {
    minHeight: MIN_TOUCH,
    borderRadius: Spacing.two,
    borderWidth: 1,
    borderColor: 'transparent',
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
    fontSize: 16,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    paddingHorizontal: Spacing.three,
    borderRadius: Spacing.two,
    alignItems: 'center',
    justifyContent: 'center',
  },
  form: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.three,
    gap: Spacing.three,
  },
});
