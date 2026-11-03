/**
 * The active Ballpark Tradition theme: Dark when the system is in dark mode, High contrast when
 * the system asks for more contrast (iOS "Increase contrast", Android "High contrast text", the
 * web's `prefers-contrast: more`), Standard otherwise.
 * https://docs.expo.dev/guides/color-schemes/
 */

import { createContext, createElement, useContext, useEffect, useState, type PropsWithChildren } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import { Colors, Elevation, type ThemeColors, type ThemeName } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';

function readWebContrast(): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-contrast: more)').matches;
}

/** Whether the system asks for higher contrast. False until known, and wherever unsupported. */
export function useHighContrast(): boolean {
  const [high, setHigh] = useState(false);

  useEffect(() => {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !window.matchMedia) return;
      const query = window.matchMedia('(prefers-contrast: more)');
      const update = () => setHigh(readWebContrast());
      update();
      query.addEventListener?.('change', update);
      return () => query.removeEventListener?.('change', update);
    }
    const ios = Platform.OS === 'ios';
    const check = ios
      ? AccessibilityInfo.isDarkerSystemColorsEnabled
      : AccessibilityInfo.isHighTextContrastEnabled;
    if (typeof check !== 'function') return;
    let live = true;
    check()
      .then((on) => live && setHigh(!!on))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.(
      ios ? 'darkerSystemColorsChanged' : 'highTextContrastChanged',
      (on: boolean) => setHigh(!!on)
    );
    return () => {
      live = false;
      sub?.remove();
    };
  }, []);

  return high;
}

/** The system contrast setting, read once for the whole app by `AppThemeProvider`. */
const HighContrastContext = createContext<boolean | null>(null);

/**
 * Subscribes to the system contrast setting once, at the root, so a screen of many texts does
 * not add a listener per text.
 */
export function AppThemeProvider({ children }: PropsWithChildren) {
  const high = useHighContrast();
  return createElement(HighContrastContext.Provider, { value: high }, children);
}

export function useThemeName(): ThemeName {
  const scheme = useColorScheme();
  // Outside the provider (a component rendered on its own, as in tests) contrast is standard.
  const high = useContext(HighContrastContext) ?? false;
  if (scheme === 'dark') return 'dark';
  return high ? 'highContrast' : 'standard';
}

export function useTheme(): ThemeColors {
  return Colors[useThemeName()];
}

/** The theme's card shadow and border width. */
export function useElevation() {
  return Elevation[useThemeName()];
}
