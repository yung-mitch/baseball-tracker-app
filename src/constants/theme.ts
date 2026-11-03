/**
 * Ballpark Tradition: the app's design system (colors, type, spacing, radius, shadow).
 *
 * The color roles are copied from the design system's tokens.json, one entry per theme. Use the
 * roles, never a hex: `surface` is the page, `surface-container-*` steps stack cards on it,
 * `on-surface` is ink, `primary-container` (pine) is the brand fill, `secondary` (clay) marks
 * outs, strikes and alerts, `trophy-gold` marks standings and occupied bases. Every fill takes its
 * `on-…` label color. See docs/handbook/tech-stack.md for how a theme is picked.
 */

import '@/global.css';

import { Platform, type TextStyle } from 'react-native';

export type ThemeName = 'standard' | 'highContrast' | 'dark';

export const Colors = {
  standard: {
    surface: '#fdf9f0',
    surfaceDim: '#dddad1',
    surfaceBright: '#fdf9f0',
    surfaceContainerLowest: '#ffffff',
    surfaceContainerLow: '#f7f3ea',
    surfaceContainer: '#f1ede5',
    surfaceContainerHigh: '#ece8df',
    surfaceContainerHighest: '#e6e2d9',
    onSurface: '#1c1c16',
    onSurfaceVariant: '#414844',
    inverseSurface: '#31302b',
    inverseOnSurface: '#f4f0e7',
    outline: '#717973',
    outlineVariant: '#c1c8c2',
    surfaceTint: '#3f6653',
    primary: '#012d1d',
    onPrimary: '#ffffff',
    primaryContainer: '#1b4332',
    onPrimaryContainer: '#86af99',
    inversePrimary: '#a5d0b9',
    secondary: '#a53b1e',
    onSecondary: '#ffffff',
    secondaryContainer: '#ff7d5a',
    onSecondaryContainer: '#711800',
    tertiary: '#3e1e00',
    onTertiary: '#ffffff',
    tertiaryContainer: '#5a320a',
    onTertiaryContainer: '#d49a6a',
    error: '#ba1a1a',
    onError: '#ffffff',
    errorContainer: '#ffdad6',
    onErrorContainer: '#93000a',
    primaryFixed: '#c1ecd4',
    primaryFixedDim: '#a5d0b9',
    onPrimaryFixed: '#002114',
    onPrimaryFixedVariant: '#274e3d',
    secondaryFixed: '#ffdbd2',
    secondaryFixedDim: '#ffb4a1',
    onSecondaryFixed: '#3c0800',
    onSecondaryFixedVariant: '#852408',
    tertiaryFixed: '#ffdcc2',
    tertiaryFixedDim: '#f8ba87',
    onTertiaryFixed: '#2e1500',
    onTertiaryFixedVariant: '#673d14',
    background: '#fdf9f0',
    onBackground: '#1c1c16',
    surfaceVariant: '#e6e2d9',
    trophyGold: '#d97706',
    chalkLine: 'rgba(27, 67, 50, 0.12)',
    // App-derived roles, not in tokens.json: the README's pairing rules, named once.
    /** Label on a `primaryContainer` fill: `onPrimary` in light themes, `onSurface` in Dark. */
    onPrimaryFill: '#ffffff',
    /** Label on a `trophyGold` fill. */
    onTrophyGold: '#1c1c16',
    /** Hairline drawn on a `primaryContainer` fill (scoreboard rules). */
    dividerOnPrimaryFill: 'rgba(255, 255, 255, 0.18)',
  },
  highContrast: {
    surface: '#faf9f5',
    surfaceDim: '#dbdad6',
    surfaceBright: '#faf9f5',
    surfaceContainerLowest: '#ffffff',
    surfaceContainerLow: '#f4f4f0',
    surfaceContainer: '#efeeea',
    surfaceContainerHigh: '#e9e8e4',
    surfaceContainerHighest: '#e3e2df',
    onSurface: '#1b1c1a',
    onSurfaceVariant: '#424844',
    inverseSurface: '#2f312e',
    inverseOnSurface: '#f2f1ed',
    outline: '#727974',
    outlineVariant: '#c2c8c3',
    surfaceTint: '#496458',
    primary: '#00110a',
    onPrimary: '#ffffff',
    primaryContainer: '#0d281e',
    onPrimaryContainer: '#749183',
    inversePrimary: '#afcdbe',
    secondary: '#bb0112',
    onSecondary: '#ffffff',
    secondaryContainer: '#e02928',
    onSecondaryContainer: '#fffbff',
    tertiary: '#1a0900',
    onTertiary: '#ffffff',
    tertiaryContainer: '#3a1b00',
    onTertiaryContainer: '#d17200',
    error: '#ba1a1a',
    onError: '#ffffff',
    errorContainer: '#ffdad6',
    onErrorContainer: '#93000a',
    primaryFixed: '#cbe9da',
    primaryFixedDim: '#afcdbe',
    onPrimaryFixed: '#052016',
    onPrimaryFixedVariant: '#324c41',
    secondaryFixed: '#ffdad6',
    secondaryFixedDim: '#ffb4ab',
    onSecondaryFixed: '#410002',
    onSecondaryFixedVariant: '#93000b',
    tertiaryFixed: '#ffdcc3',
    tertiaryFixedDim: '#ffb77d',
    onTertiaryFixed: '#2f1500',
    onTertiaryFixedVariant: '#6e3900',
    background: '#faf9f5',
    onBackground: '#1b1c1a',
    surfaceVariant: '#e3e2df',
    trophyGold: '#d97706',
    chalkLine: '#0d281e',
    onPrimaryFill: '#ffffff',
    onTrophyGold: '#1b1c1a',
    dividerOnPrimaryFill: 'rgba(255, 255, 255, 0.4)',
  },
  dark: {
    surface: '#081610',
    surfaceDim: '#081610',
    surfaceBright: '#2e3c36',
    surfaceContainerLowest: '#04110b',
    surfaceContainerLow: '#101e18',
    surfaceContainer: '#14221c',
    surfaceContainerHigh: '#1f2d27',
    surfaceContainerHighest: '#293831',
    onSurface: '#d6e6dd',
    onSurfaceVariant: '#bfc9c1',
    inverseSurface: '#d6e6dd',
    inverseOnSurface: '#25332d',
    outline: '#8a938c',
    outlineVariant: '#404943',
    surfaceTint: '#95d4b3',
    primary: '#95d4b3',
    onPrimary: '#003824',
    primaryContainer: '#2d6a4f',
    onPrimaryContainer: '#a8e7c5',
    inversePrimary: '#2c694e',
    secondary: '#ffb4a4',
    onSecondary: '#630e00',
    secondaryContainer: '#8a240f',
    onSecondaryContainer: '#ff9f8a',
    tertiary: '#e9c349',
    onTertiary: '#3c2f00',
    tertiaryContainer: '#cca72f',
    onTertiaryContainer: '#4e3d00',
    error: '#ffb4ab',
    onError: '#690005',
    errorContainer: '#93000a',
    onErrorContainer: '#ffdad6',
    primaryFixed: '#b1f0ce',
    primaryFixedDim: '#95d4b3',
    onPrimaryFixed: '#002114',
    onPrimaryFixedVariant: '#0e5138',
    secondaryFixed: '#ffdad3',
    secondaryFixedDim: '#ffb4a4',
    onSecondaryFixed: '#3e0500',
    onSecondaryFixedVariant: '#86220c',
    tertiaryFixed: '#ffe088',
    tertiaryFixedDim: '#e9c349',
    onTertiaryFixed: '#241a00',
    onTertiaryFixedVariant: '#574500',
    background: '#081610',
    onBackground: '#d6e6dd',
    surfaceVariant: '#293831',
    trophyGold: '#d4af37',
    chalkLine: 'rgba(250, 238, 214, 0.12)',
    onPrimaryFill: '#d6e6dd',
    onTrophyGold: '#1c1c16',
    dividerOnPrimaryFill: 'rgba(250, 238, 214, 0.18)',
  },
} as const;

export type ThemeColors = { readonly [K in keyof typeof Colors.standard]: string };
export type ThemeColor = keyof ThemeColors;

/**
 * Per-theme structure: High contrast replaces shade with 2px borders and a hard 3px offset
 * shadow; Dark uses a deep occlusion shadow. `shadowCard` is a CSS box-shadow string (React
 * Native's `boxShadow` style).
 */
export const Elevation: Record<
  ThemeName,
  {
    shadowCard: string;
    cardBorderWidth: number;
    /** Buttons carry a shadow only in High contrast. */
    buttonShadow?: string;
  }
> = {
  standard: {
    shadowCard: '0 1px 3px rgba(21, 32, 43, 0.06), 0 1px 2px rgba(21, 32, 43, 0.04)',
    cardBorderWidth: 1,
  },
  highContrast: {
    shadowCard: '3px 3px 0 #0d281e',
    cardBorderWidth: 2,
    buttonShadow: '3px 3px 0 #0d281e',
  },
  dark: {
    shadowCard: '0 4px 12px rgba(4, 8, 6, 0.65), 0 0 0 1px rgba(250, 238, 214, 0.08)',
    cardBorderWidth: 1,
  },
};

/**
 * Font families. `display` (Outfit) for titles, team names and scoreboard digits; `body` (Public
 * Sans) for copy, data and labels. Each weight is its own loaded family (Android cannot pick a
 * weight from one family), so ThemedText maps `fontFamily` + `fontWeight` to the file with
 * `fontFor`. Weights without a file use the nearest one.
 */
export const FontFamily = { display: 'Outfit', body: 'Public Sans' } as const;

const FONT_FILES = {
  Outfit: { 600: 'Outfit_600SemiBold', 700: 'Outfit_700Bold', 800: 'Outfit_800ExtraBold' },
  'Public Sans': {
    400: 'PublicSans_400Regular',
    600: 'PublicSans_600SemiBold',
    700: 'PublicSans_700Bold',
    800: 'PublicSans_800ExtraBold',
  },
} as const;

function weightNumber(weight: TextStyle['fontWeight']): number {
  if (weight === undefined || weight === 'normal') return 400;
  if (weight === 'bold') return 700;
  const n = Number(weight);
  return Number.isFinite(n) ? n : 400;
}

/** The loaded font file for a family and weight: `fontFor('Outfit', '700')` is `Outfit_700Bold`. */
export function fontFor(family: string | undefined, weight: TextStyle['fontWeight']): string {
  const files: Record<number, string> =
    family === FontFamily.display ? FONT_FILES.Outfit : FONT_FILES['Public Sans'];
  const wanted = weightNumber(weight);
  const weights = Object.keys(files).map(Number);
  const nearest = weights.reduce((best, w) =>
    Math.abs(w - wanted) < Math.abs(best - wanted) ? w : best
  );
  return files[nearest];
}

/** True for the two design-system families (or none), which `fontFor` resolves. */
export function isSystemFamily(family: string | undefined): boolean {
  return family === undefined || family === FontFamily.display || family === FontFamily.body;
}

export const Fonts = Platform.select({
  ios: { mono: 'ui-monospace' },
  web: { mono: 'var(--font-mono)' },
  default: { mono: 'monospace' },
});

/** Type styles from the design system. Headlines use the `-mobile` sizes on phones. */
export const Type = {
  headlineXl: { fontFamily: FontFamily.display, fontSize: 40, lineHeight: 48, fontWeight: '800', letterSpacing: -0.8 },
  headlineXlMobile: { fontFamily: FontFamily.display, fontSize: 32, lineHeight: 38, fontWeight: '800', letterSpacing: -0.32 },
  headlineLg: { fontFamily: FontFamily.display, fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.3 },
  headlineLgMobile: { fontFamily: FontFamily.display, fontSize: 24, lineHeight: 30, fontWeight: '700' },
  headlineMd: { fontFamily: FontFamily.display, fontSize: 22, lineHeight: 28, fontWeight: '700' },
  headlineSm: { fontFamily: FontFamily.display, fontSize: 18, lineHeight: 24, fontWeight: '600' },
  statsDisplay: { fontFamily: FontFamily.display, fontSize: 48, lineHeight: 48, fontWeight: '800', letterSpacing: -1.44, fontVariant: ['tabular-nums'] },
  bodyLg: { fontFamily: FontFamily.body, fontSize: 16, lineHeight: 24, fontWeight: '400' },
  bodyMd: { fontFamily: FontFamily.body, fontSize: 14, lineHeight: 20, fontWeight: '400' },
  bodySm: { fontFamily: FontFamily.body, fontSize: 12, lineHeight: 16, fontWeight: '400' },
  statsCounter: { fontFamily: FontFamily.body, fontSize: 28, lineHeight: 32, fontWeight: '700', letterSpacing: 0.28, fontVariant: ['tabular-nums'] },
  labelLg: { fontFamily: FontFamily.body, fontSize: 14, lineHeight: 18, fontWeight: '600', letterSpacing: 0.28 },
  labelMd: { fontFamily: FontFamily.body, fontSize: 12, lineHeight: 16, fontWeight: '600', letterSpacing: 0.48, textTransform: 'uppercase' },
  labelSm: { fontFamily: FontFamily.body, fontSize: 11, lineHeight: 14, fontWeight: '700', letterSpacing: 0.66, textTransform: 'uppercase' },
} as const satisfies Record<string, TextStyle>;

export type TypeStyle = keyof typeof Type;

/** The 8px spacing scale (`space-*` tokens) plus the mobile page margin and gutter. */
export const Spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  /** Card padding, and the minimum gap between live-scoring counters. */
  md: 16,
  lg: 24,
  xl: 40,
  xxl: 48,
  xxxl: 64,
  margin: 16,
  gutter: 12,
} as const;

export const Radius = {
  sm: 4,
  /** Cards, inputs, buttons, live counters. */
  default: 8,
  md: 12,
  /** Score summaries, sheets. */
  lg: 16,
  xl: 24,
  /** Pills only. */
  full: 9999,
} as const;

/** Touch targets: 48px everywhere, 64px for the ball/strike/out modules. */
export const Touch = { min: 48, counter: 64 } as const;

export const BottomTabInset = Platform.select({ ios: 50, android: 80 }) ?? 0;
export const MaxContentWidth = 800;
