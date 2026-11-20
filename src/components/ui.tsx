import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useRef, useState, type PropsWithChildren, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  useWindowDimensions,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DismissKeyboard } from '@/components/DismissKeyboard';
import { resolveFont, ThemedText } from '@/components/themed-text';
import { FontFamily, MaxContentWidth, Radius, Spacing, Touch, Type } from '@/constants/theme';
import { useElevation, useTheme } from '@/hooks/use-theme';

/** Minimum touch target (48px, the design system's rule). */
export const MIN_TOUCH = Touch.min;

/** Pressed buttons move 1px down and darken (the system's mechanical press). */
const pressedStyle: ViewStyle = { transform: [{ translateY: 1 }], opacity: 0.92 };

export function PrimaryButton({
  label,
  onPress,
  disabled,
  loading,
  tone = 'primary',
  large,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  /** `alert` is the clay action fill (Record out, End inning). */
  tone?: 'primary' | 'alert';
  /** 56 pt tall, with a 16 pt label: the main action of a pinned bar. */
  large?: boolean;
  accessibilityLabel?: string;
}) {
  const theme = useTheme();
  const { buttonShadow } = useElevation();
  const inactive = disabled || loading;
  const fill = tone === 'alert' ? theme.secondary : theme.primaryContainer;
  const ink = tone === 'alert' ? theme.onSecondary : theme.onPrimaryFill;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        large && styles.large,
        { backgroundColor: fill, boxShadow: buttonShadow },
        disabled && !loading && { backgroundColor: theme.surfaceVariant, boxShadow: undefined },
        pressed && pressedStyle,
        // The High contrast offset shadow collapses to 0 on press.
        pressed && { boxShadow: undefined },
      ]}>
      {loading ? (
        <ActivityIndicator color={ink} />
      ) : (
        <ThemedText
          type="labelLg"
          style={[styles.buttonText, large && styles.largeText, { color: disabled ? theme.onSurfaceVariant : ink }]}>
          {label}
        </ThemedText>
      )}
    </Pressable>
  );
}

/**
 * Utility action: `surface-container` fill, `on-surface` label, chalk-line border. Destructive
 * actions take the `error` color for the label and border.
 */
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
  const { cardBorderWidth } = useElevation();
  const inactive = disabled || loading;
  const color = destructive ? theme.error : theme.onSurface;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!inactive, busy: !!loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: theme.surfaceContainer,
          borderWidth: destructive ? 1.5 : cardBorderWidth,
          borderColor: destructive ? theme.error : theme.chalkLine,
        },
        disabled && !loading && { backgroundColor: theme.surfaceVariant },
        pressed && pressedStyle,
      ]}>
      {loading ? (
        <ActivityIndicator color={color} />
      ) : (
        <ThemedText
          type="labelLg"
          style={[styles.buttonText, { color: disabled ? theme.onSurfaceVariant : color }]}>
          {label}
        </ThemedText>
      )}
    </Pressable>
  );
}

/** Text button for the pine navigation headers (Save, Cancel, +). */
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
  const plus = label === '+';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: !!disabled }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [styles.header, pressed && pressedStyle, disabled && styles.dim]}>
      <ThemedText
        style={{
          color: theme.onPrimaryFill,
          fontFamily: plus ? FontFamily.display : FontFamily.body,
          fontSize: plus ? 28 : 15,
          lineHeight: plus ? 32 : 20,
          fontWeight: plus ? '600' : bold ? '700' : '600',
        }}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

/** Chalk White card: `surface-container-lowest`, a chalk-line border, 8px (or 16px) corners. */
export function Card({
  children,
  style,
  large,
  accent,
}: PropsWithChildren<{
  style?: StyleProp<ViewStyle>;
  large?: boolean;
  /** A 1.5px active-selection border (`secondary`), as on a live game. */
  accent?: boolean;
}>) {
  const theme = useTheme();
  const { cardBorderWidth } = useElevation();
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.surfaceContainerLowest,
          borderColor: accent ? theme.secondary : theme.chalkLine,
          borderWidth: accent ? Math.max(1.5, cardBorderWidth) : cardBorderWidth,
          borderRadius: large ? Radius.lg : Radius.default,
        },
        style,
      ]}>
      {children}
    </View>
  );
}

/**
 * The frame of one row in a grouped list (D-82): the rows of a group share one Chalk White card,
 * so only the first row has the top corners and border, only the last the bottom ones, and a
 * chalk line divides them. `accent` gives the whole group the 1.5px clay border of a live game.
 */
export function groupedRowFrame(
  theme: ReturnType<typeof useTheme>,
  cardBorderWidth: number,
  { first, last, accent, pressed }: { first: boolean; last: boolean; accent?: boolean; pressed?: boolean }
): ViewStyle {
  const width = accent ? Math.max(1.5, cardBorderWidth) : cardBorderWidth;
  const top = first ? Radius.default : 0;
  const bottom = last ? Radius.default : 0;
  return {
    backgroundColor: pressed ? theme.surfaceContainerHigh : theme.surfaceContainerLowest,
    borderColor: accent ? theme.secondary : theme.chalkLine,
    borderLeftWidth: width,
    borderRightWidth: width,
    borderTopWidth: first ? width : 0,
    borderBottomWidth: last ? width : 1,
    borderBottomColor: last ? (accent ? theme.secondary : theme.chalkLine) : theme.chalkLine,
    borderTopLeftRadius: top,
    borderTopRightRadius: top,
    borderBottomLeftRadius: bottom,
    borderBottomRightRadius: bottom,
  };
}

/** Uppercase micro label above a group (`label-sm`, `on-surface-variant`). */
export function SectionLabel({
  children,
  color,
  accessibilityRole,
}: PropsWithChildren<{ color?: string; accessibilityRole?: 'header' }>) {
  return (
    <ThemedText
      type="labelSm"
      themeColor="onSurfaceVariant"
      accessibilityRole={accessibilityRole}
      style={color ? { color } : undefined}>
      {children}
    </ThemedText>
  );
}

/** Settings-style section heading: Outfit, uppercase, leather, with a chalk rule under it. */
export function SectionHeading({ children }: PropsWithChildren) {
  const theme = useTheme();
  return (
    <ThemedText
      type="headlineSm"
      accessibilityRole="header"
      style={[
        styles.sectionHeading,
        { color: theme.tertiaryContainer, borderBottomColor: theme.chalkLine, fontWeight: '700' },
      ]}>
      {children}
    </ThemedText>
  );
}

/** A status pill (LIVE, FINAL, SCHED): the word carries the state, the fill only echoes it. */
export function StatusPill({ label, tone = 'neutral' }: { label: string; tone?: 'live' | 'neutral' | 'pine' }) {
  const theme = useTheme();
  const bg =
    tone === 'live' ? theme.secondary : tone === 'pine' ? theme.primaryContainer : theme.surfaceContainerHigh;
  const ink = tone === 'live' ? theme.onSecondary : tone === 'pine' ? theme.onPrimaryFill : theme.onSurface;
  return (
    <View style={[styles.pill, { backgroundColor: bg }]}>
      <ThemedText type="labelSm" style={{ color: ink }}>
        {label}
      </ThemedText>
    </View>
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
      <ThemedText type="headlineMd" style={styles.center}>
        {title}
      </ThemedText>
      <ThemedText type="bodyMd" themeColor="onSurfaceVariant" style={styles.center}>
        {body}
      </ThemedText>
      {actionLabel && onAction ? <PrimaryButton label={actionLabel} onPress={onAction} /> : null}
    </View>
  );
}

export function ErrorText({ children }: PropsWithChildren) {
  const theme = useTheme();
  return (
    <ThemedText type="small" style={{ color: theme.error }} accessibilityRole="alert">
      {children}
    </ThemedText>
  );
}

export function LoadingState() {
  const theme = useTheme();
  return (
    <View style={styles.empty}>
      <ActivityIndicator accessibilityLabel="Loading" color={theme.primaryContainer} />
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
      style={[
        styles.stale,
        { backgroundColor: theme.surfaceContainerHigh, borderColor: theme.chalkLine },
      ]}>
      <ThemedText type="small" style={styles.flex}>
        {STALE_DATA_TEXT}
      </ThemedText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Retry"
        hitSlop={4}
        onPress={onRetry}
        style={({ pressed }) => [styles.staleRetry, pressed && pressedStyle]}>
        <ThemedText type="labelLg" style={{ color: theme.primary, fontWeight: '700' }}>
          Retry
        </ThemedText>
      </Pressable>
    </View>
  );
}

/** Input text style: Public Sans body-lg, resolved to the loaded font file. */
export const inputFont = resolveFont({ ...Type.bodyLg, lineHeight: undefined });

export function TextField({
  label,
  error,
  ...input
}: TextInputProps & { label: string; error?: string | null; ref?: Ref<TextInput> }) {
  const theme = useTheme();
  return (
    <View style={styles.fieldTight}>
      <ThemedText type="labelSm" themeColor="onSurfaceVariant">
        {label}
      </ThemedText>
      <TextInput
        accessibilityLabel={label}
        accessibilityState={input.editable === false ? { disabled: true } : undefined}
        placeholderTextColor={theme.onSurfaceVariant}
        style={[
          styles.input,
          inputFont,
          {
            backgroundColor: input.editable === false ? theme.surfaceVariant : theme.surfaceContainerLowest,
            color: input.editable === false ? theme.onSurfaceVariant : theme.onSurface,
            borderColor: error ? theme.error : theme.outline,
          },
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
      <ThemedText type="labelSm" themeColor="onSurfaceVariant">
        {label}
      </ThemedText>
      <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel={label}>
        {options.map((option) => {
          const selected = option === value;
          const text = formatLabel ? formatLabel(option) : option;
          return (
            <Chip
              key={option}
              text={text}
              selected={selected}
              accessibilityRole="radio"
              accessibilityLabel={formatLabel ? text : `${label} ${option}`}
              onPress={() => onChange(selected && allowClear ? null : option)}
              theme={theme}
            />
          );
        })}
      </View>
    </View>
  );
}

/**
 * Single-choice dropdown (D-137): for settings choices with more than two options, where a row of
 * chips would wrap. Same contract as `ChipGroup`. The field shows the current choice; pressing it
 * opens a sheet of options, and picking one closes it. With `allowClear`, a "None" row clears.
 */
export function SelectField<T extends string>({
  label,
  options,
  value,
  onChange,
  allowClear = false,
  formatLabel,
  placeholder = 'Choose…',
  disabled,
  scrollToWhenEmpty,
}: {
  label: string;
  options: readonly T[];
  value: T | null;
  onChange: (next: T | null) => void;
  allowClear?: boolean;
  formatLabel?: (option: T) => string;
  placeholder?: string;
  disabled?: boolean;
  /** A long list opens scrolled to the picked option, or to this one while nothing is picked. */
  scrollToWhenEmpty?: T;
}) {
  const theme = useTheme();
  const { shadowCard, cardBorderWidth } = useElevation();
  const window = useWindowDimensions();
  const trigger = useRef<View>(null);
  const list = useRef<ScrollView>(null);
  const focusIndex = options.indexOf((value ?? scrollToWhenEmpty) as T);
  const scrollToFocus = () => {
    if (focusIndex <= 0) return;
    // Rows are one touch target tall; show two above the focused one.
    const y = Math.max(0, (focusIndex + (allowClear ? 1 : 0) - 2) * MIN_TOUCH);
    list.current?.scrollTo?.({ y, animated: false });
  };
  const [open, setOpen] = useState(false);
  // Where the field sits on screen, so the menu opens right under it (D-150).
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const text = (option: T) => (formatLabel ? formatLabel(option) : option);
  const current = value === null ? null : text(value);
  const close = () => {
    setOpen(false);
    setAnchor(null);
  };
  const pick = (next: T | null) => {
    close();
    onChange(next);
  };
  const openMenu = () => {
    setOpen(true);
    const node = trigger.current as (View & { measureInWindow?: View['measureInWindow'] }) | null;
    if (typeof node?.measureInWindow === 'function') {
      node.measureInWindow((x, y, width, height) => setAnchor({ x, y, width, height }));
    } else {
      setAnchor({ x: Spacing.md, y: window.height / 4, width: window.width - Spacing.md * 2, height: 0 });
    }
  };
  const place = anchor ? menuPlacement(anchor, window) : null;
  return (
    <View style={styles.fieldTight}>
      <ThemedText type="labelSm" themeColor="onSurfaceVariant">
        {label}
      </ThemedText>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${current ?? 'none chosen'}`}
        accessibilityHint="Opens the list of choices"
        accessibilityState={{ disabled: !!disabled, expanded: open }}
        disabled={disabled}
        ref={trigger}
        onPress={openMenu}
        style={({ pressed }) => [
          styles.input,
          styles.select,
          { backgroundColor: theme.surfaceContainerLowest, borderColor: theme.outline },
          disabled && { backgroundColor: theme.surfaceVariant },
          pressed && pressedStyle,
        ]}>
        <ThemedText
          numberOfLines={1}
          style={[inputFont, styles.flex, { color: current === null ? theme.onSurfaceVariant : theme.onSurface }]}>
          {current ?? placeholder}
        </ThemedText>
        <MaterialIcons name="expand-more" size={24} color={theme.onSurfaceVariant} aria-hidden />
      </Pressable>
      {/* A true dropdown: no dimming, no sheet. Tapping anywhere outside closes it. */}
      <Modal visible={open} transparent animationType="none" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
        <Pressable accessibilityRole="button" accessibilityLabel={`Close ${label}`} onPress={close} style={StyleSheet.absoluteFill} />
        <View
          accessibilityViewIsModal
          style={[
            styles.menu,
            {
              backgroundColor: theme.surfaceContainerLowest,
              borderColor: theme.outline,
              borderWidth: cardBorderWidth,
              boxShadow: shadowCard,
            },
            place ?? { opacity: 0, left: 0, top: 0 },
          ]}>
          <ScrollView
            ref={list}
            keyboardShouldPersistTaps="handled"
            onContentSizeChange={scrollToFocus}
            style={place ? { maxHeight: place.maxHeight } : undefined}>
            <View accessibilityRole="radiogroup" accessibilityLabel={label}>
              {allowClear ? (
                <SelectRow text="None" selected={value === null} onPress={() => pick(null)} theme={theme} />
              ) : null}
              {options.map((option) => (
                <SelectRow
                  key={option}
                  text={text(option)}
                  // Like ChipGroup: a formatted option is announced by its text, a raw one with the label.
                  accessibilityLabel={formatLabel ? text(option) : `${label} ${option}`}
                  selected={option === value}
                  onPress={() => pick(option)}
                  theme={theme}
                />
              ))}
            </View>
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}

type Anchor = { x: number; y: number; width: number; height: number };

/** The tallest a dropdown menu grows before it scrolls. */
const MENU_MAX_HEIGHT = 320;
const MENU_GAP = 4;

/**
 * Where a dropdown menu goes: under its field, as wide as it, unless there is too little room below
 * and more above, when it opens upward. It never runs off the window.
 */
export function menuPlacement(anchor: Anchor, window: { width: number; height: number }) {
  const margin = Spacing.sm;
  const below = window.height - (anchor.y + anchor.height) - MENU_GAP - margin;
  const above = anchor.y - MENU_GAP - margin;
  const width = Math.min(anchor.width, window.width - margin * 2);
  const left = Math.max(margin, Math.min(anchor.x, window.width - width - margin));
  if (below >= Math.min(MENU_MAX_HEIGHT, 200) || below >= above) {
    return { left, width, top: anchor.y + anchor.height + MENU_GAP, maxHeight: Math.max(MIN_TOUCH, Math.min(MENU_MAX_HEIGHT, below)) };
  }
  return { left, width, bottom: window.height - anchor.y + MENU_GAP, maxHeight: Math.max(MIN_TOUCH, Math.min(MENU_MAX_HEIGHT, above)) };
}

function SelectRow({
  text,
  selected,
  onPress,
  theme,
  accessibilityLabel,
}: {
  text: string;
  selected: boolean;
  onPress: () => void;
  theme: ReturnType<typeof useTheme>;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={accessibilityLabel ?? text}
      accessibilityState={{ checked: selected, selected }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.selectRow,
        { borderBottomColor: theme.chalkLine },
        selected && { backgroundColor: theme.surfaceContainer },
        pressed && { opacity: 0.7 },
      ]}>
      <ThemedText style={[styles.flex, selected && { fontWeight: '700' }]}>{text}</ThemedText>
      {selected ? <MaterialIcons name="check" size={22} color={theme.primary} aria-hidden /> : null}
    </Pressable>
  );
}

/** One pill chip: pine fill when selected, Chalk White with a leather border otherwise. */
export function Chip({
  text,
  selected,
  onPress,
  accessibilityLabel,
  accessibilityRole = 'button',
  theme,
  trailing,
}: {
  text: string;
  selected: boolean;
  onPress: () => void;
  accessibilityLabel?: string;
  accessibilityRole?: 'radio' | 'button';
  theme: ReturnType<typeof useTheme>;
  trailing?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel ?? text}
      accessibilityState={{ selected }}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        selected
          ? { backgroundColor: theme.primaryContainer, borderColor: theme.primaryContainer }
          : { backgroundColor: theme.surfaceContainerLowest, borderColor: theme.tertiaryContainer },
        pressed && pressedStyle,
      ]}>
      <ThemedText
        style={[styles.chipText, { color: selected ? theme.onPrimaryFill : theme.onSurface }]}>
        {text}
      </ThemedText>
      {trailing}
    </Pressable>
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
          trackColor={{ true: theme.primaryContainer, false: theme.surfaceVariant }}
          thumbColor={theme.surfaceContainerLowest}
        />
      </View>
      {hint ? (
        <ThemedText type="small" themeColor="onSurfaceVariant">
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
      style={[styles.flex, { backgroundColor: theme.surface }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <DismissKeyboard>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.form}
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag">
          {children}
        </ScrollView>
      </DismissKeyboard>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  button: {
    minHeight: MIN_TOUCH,
    borderRadius: Radius.default,
    paddingHorizontal: Spacing.lg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontWeight: '700' },
  large: { minHeight: 56 },
  largeText: { fontSize: 16, lineHeight: 20 },
  dim: { opacity: 0.5 },
  header: {
    minHeight: MIN_TOUCH,
    minWidth: MIN_TOUCH,
    paddingHorizontal: Spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: { overflow: 'hidden' },
  sectionHeading: {
    textTransform: 'uppercase',
    letterSpacing: 0.72,
    paddingBottom: Spacing.xs,
    borderBottomWidth: 1,
  },
  pill: {
    minHeight: 24,
    paddingHorizontal: 10,
    borderRadius: Radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'center',
  },
  empty: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
  },
  center: { textAlign: 'center' },
  stale: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderRadius: Radius.default,
    borderWidth: 1,
    paddingLeft: Spacing.md,
    paddingRight: Spacing.xs,
    paddingVertical: Spacing.xs,
  },
  staleRetry: { minHeight: 40, paddingHorizontal: Spacing.sm, justifyContent: 'center' },
  field: { gap: Spacing.sm },
  fieldTight: { gap: Spacing.xs },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, minHeight: MIN_TOUCH },
  input: {
    minHeight: MIN_TOUCH,
    borderRadius: Radius.default,
    borderWidth: 1.5,
    paddingHorizontal: Spacing.md - 4,
    paddingVertical: Spacing.sm,
  },
  select: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  menu: { position: 'absolute', borderRadius: Radius.default, overflow: 'hidden', padding: Spacing.xs },
  selectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: MIN_TOUCH,
    paddingHorizontal: Spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderRadius: Radius.sm,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chip: {
    minHeight: 40,
    minWidth: MIN_TOUCH,
    flexDirection: 'row',
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.full,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipText: {
    fontFamily: FontFamily.display,
    fontWeight: '600',
    fontSize: 14,
    lineHeight: 18,
    letterSpacing: 0.56,
    textTransform: 'uppercase',
  },
  form: {
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    padding: Spacing.md,
    gap: Spacing.md,
  },
});

/**
 * A bar pinned to the bottom of a screen (the in-game action bars): Chalk White over a chalk rule,
 * clear of the home indicator.
 */
export function BottomBar({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        sheetStyles.bar,
        {
          backgroundColor: theme.surfaceContainerLowest,
          borderTopColor: theme.chalkLine,
          paddingBottom: Math.max(insets.bottom, 12) + Spacing.sm,
        },
        style,
      ]}>
      {children}
    </View>
  );
}

/**
 * A bottom sheet over the current screen (the game menu): a scrim, a 24 pt-cornered tray with a
 * grabber, a title and a Close button. Tapping the scrim closes it too.
 */
export function Sheet({
  visible,
  title,
  subtitle,
  onClose,
  children,
}: PropsWithChildren<{ visible: boolean; title: string; subtitle?: string; onClose: () => void }>) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={sheetStyles.root}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onClose}
          style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(4, 8, 6, 0.5)' }]}
        />
        <View
          accessibilityViewIsModal
          style={[sheetStyles.tray, { backgroundColor: theme.surface, paddingBottom: insets.bottom + Spacing.md }]}>
          <View style={[sheetStyles.grabber, { backgroundColor: theme.outline }]} />
          <View style={sheetStyles.head}>
            <View style={styles.flex}>
              <ThemedText type="headlineMd" accessibilityRole="header">
                {title}
              </ThemedText>
              {subtitle ? (
                <ThemedText type="labelSm" themeColor="onSurfaceVariant">
                  {subtitle}
                </ThemedText>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Close ${title}`}
              onPress={onClose}
              style={({ pressed }) => [sheetStyles.close, pressed && pressedStyle]}>
              <MaterialIcons name="close" size={24} color={theme.onSurfaceVariant} aria-hidden />
            </Pressable>
          </View>
          <ScrollView contentContainerStyle={sheetStyles.body}>{children}</ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const sheetStyles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingTop: 12,
    paddingHorizontal: Spacing.md,
    borderTopWidth: 1,
  },
  root: { flex: 1, justifyContent: 'flex-end' },
  tray: {
    maxHeight: '85%',
    borderTopLeftRadius: Radius.xl,
    borderTopRightRadius: Radius.xl,
    boxShadow: '0 -8px 24px rgba(4, 8, 6, 0.25)',
  },
  grabber: { alignSelf: 'center', width: 36, height: 4, borderRadius: Radius.full, opacity: 0.5, marginTop: Spacing.sm },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, paddingTop: Spacing.sm, paddingLeft: Spacing.md, paddingRight: Spacing.sm },
  close: { width: MIN_TOUCH, height: MIN_TOUCH, alignItems: 'center', justifyContent: 'center' },
  body: { padding: Spacing.md, gap: Spacing.md },
});
