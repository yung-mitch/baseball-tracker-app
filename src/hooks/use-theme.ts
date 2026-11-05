/**
 * The active Ballpark Tradition theme. The in-app Appearance choice wins; "Match device" means Dark when the system is in dark mode, High contrast when
 * the system asks for more contrast (iOS "Increase contrast", Android "High contrast text", the
 * web's `prefers-contrast: more`), Standard otherwise.
 * https://docs.expo.dev/guides/color-schemes/
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';
import { AccessibilityInfo, Platform } from 'react-native';

import { Colors, Elevation, type ThemeColors, type ThemeName } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import {
  APPEARANCE_STORAGE_KEY,
  parseAppearance,
  resolveThemeName,
  type AppearanceChoice,
} from '@/lib/appearance';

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

type AppearanceValue = { choice: AppearanceChoice; setChoice: (c: AppearanceChoice) => void };

const AppearanceContext = createContext<AppearanceValue | null>(null);

const NO_PROVIDER: AppearanceValue = { choice: 'system', setChoice: () => {} };

/**
 * Subscribes to the system contrast setting once, at the root, so a screen of many texts does
 * not add a listener per text. Also holds the per-device appearance choice (D-107).
 */
export function AppThemeProvider({ children }: PropsWithChildren) {
  const high = useHighContrast();
  const [choice, setChoiceState] = useState<AppearanceChoice>('system');

  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(APPEARANCE_STORAGE_KEY)
      .then((stored) => live && setChoiceState(parseAppearance(stored)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  const setChoice = useCallback((next: AppearanceChoice) => {
    setChoiceState(next);
    AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, next).catch(() => {});
  }, []);

  const value = useMemo(() => ({ choice, setChoice }), [choice, setChoice]);
  return createElement(
    HighContrastContext.Provider,
    { value: high },
    createElement(AppearanceContext.Provider, { value }, children)
  );
}

/** The in-app appearance choice and its setter. Outside the provider the choice is `system`. */
export function useAppearance(): AppearanceValue {
  return useContext(AppearanceContext) ?? NO_PROVIDER;
}

export function useThemeName(): ThemeName {
  const scheme = useColorScheme();
  // Outside the provider (a component rendered on its own, as in tests) contrast is standard.
  const high = useContext(HighContrastContext) ?? false;
  const { choice } = useAppearance();
  return resolveThemeName(choice, scheme === 'dark' ? 'dark' : 'light', high);
}

export function useTheme(): ThemeColors {
  return Colors[useThemeName()];
}

/** The theme's card shadow and border width. */
export function useElevation() {
  return Elevation[useThemeName()];
}
