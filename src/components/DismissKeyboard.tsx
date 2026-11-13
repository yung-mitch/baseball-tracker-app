import type { PropsWithChildren } from 'react';
import { Keyboard, Pressable, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

/**
 * Tapping anywhere that is not a control (blank space, plain text) closes the keyboard and, on
 * web, blurs the focused input. Buttons and inputs inside still take their own taps first.
 */
export function DismissKeyboard({ children, style }: PropsWithChildren<{ style?: StyleProp<ViewStyle> }>) {
  return (
    <Pressable
      testID="dismiss-keyboard"
      accessible={false}
      focusable={false}
      style={[styles.fill, style]}
      onPress={(event) => {
        // On web a click inside a text field bubbles up to this Pressable; dismissing then blurs the
        // field the user just focused. Ignore presses that land on an editable element.
        const target = event?.target as unknown as { tagName?: string; isContentEditable?: boolean } | undefined;
        const tag = typeof target?.tagName === 'string' ? target.tagName.toUpperCase() : '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
        Keyboard.dismiss();
      }}>
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1, width: '100%' } });
