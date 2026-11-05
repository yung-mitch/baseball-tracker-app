import type { ThemeName } from '@/constants/theme';

/** The in-app appearance choice. `system` follows the device's dark mode and contrast setting. */
export type AppearanceChoice = 'system' | 'standard' | 'dark' | 'highContrast';

/** AsyncStorage key for the per-device appearance choice (D-107). */
export const APPEARANCE_STORAGE_KEY = 'appearance';

const CHOICES: readonly AppearanceChoice[] = ['system', 'standard', 'dark', 'highContrast'];

/** A stored value as a choice; anything unknown is `system`. */
export function parseAppearance(value: string | null | undefined): AppearanceChoice {
  return CHOICES.find((c) => c === value) ?? 'system';
}

/** The theme to draw: an explicit choice wins, `system` uses dark mode, then contrast. */
export function resolveThemeName(
  choice: AppearanceChoice,
  systemScheme: 'light' | 'dark' | null | undefined,
  systemHighContrast: boolean
): ThemeName {
  if (choice !== 'system') return choice;
  if (systemScheme === 'dark') return 'dark';
  return systemHighContrast ? 'highContrast' : 'standard';
}
