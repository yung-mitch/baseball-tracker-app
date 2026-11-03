import { Platform, StyleSheet, Text, type TextProps, type TextStyle } from 'react-native';

import { Fonts, fontFor, isSystemFamily, Type, type ThemeColor, type TypeStyle } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

/**
 * `type` is a design-system type style (`headlineMd`, `labelSm`, …) or one of the app's older
 * names, which map onto them: `default` body-lg, `small` body-md, `smallBold` body-md bold,
 * `subtitle` headline-lg (mobile), `title` headline-xl (mobile).
 */
export type ThemedTextProps = TextProps & {
  type?: 'default' | 'title' | 'small' | 'smallBold' | 'subtitle' | 'link' | 'linkPrimary' | 'code' | TypeStyle;
  themeColor?: ThemeColor;
};

const LEGACY: Record<string, TextStyle> = {
  default: Type.bodyLg,
  small: Type.bodyMd,
  smallBold: { ...Type.bodyMd, fontWeight: '700' },
  subtitle: Type.headlineLgMobile,
  title: Type.headlineXlMobile,
  link: Type.labelLg,
  linkPrimary: Type.labelLg,
};

/**
 * Resolves the design-system family + weight to the loaded font file (each weight is a family
 * of its own), so `fontWeight: '700'` anywhere picks Public Sans Bold. Other families pass through.
 */
export function resolveFont(style: TextStyle): TextStyle {
  if (!isSystemFamily(style.fontFamily)) return style;
  const { fontWeight, ...rest } = style;
  const fontFamily = fontFor(style.fontFamily, fontWeight);
  // Web keeps the weight (harmless, and right for any fallback font); native must drop it, or
  // iOS looks for a bold face of an already-bold file.
  return Platform.OS === 'web' ? { ...rest, fontFamily, fontWeight } : { ...rest, fontFamily };
}

export function ThemedText({ style, type = 'default', themeColor, ...rest }: ThemedTextProps) {
  const theme = useTheme();
  const base: TextStyle =
    type === 'code'
      ? styles.code
      : type in Type
        ? Type[type as TypeStyle]
        : (LEGACY[type] ?? Type.bodyLg);
  const color =
    type === 'link' || type === 'linkPrimary' ? theme.primary : theme[themeColor ?? 'onSurface'];
  const flat = StyleSheet.flatten([{ color }, base, style]);

  return <Text style={type === 'code' ? flat : resolveFont(flat)} {...rest} />;
}

const styles = StyleSheet.create({
  code: {
    fontFamily: Fonts.mono,
    fontWeight: Platform.select({ android: 700 }) ?? 500,
    fontSize: 12,
  },
});
