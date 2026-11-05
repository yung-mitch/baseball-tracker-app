import AsyncStorage from '@react-native-async-storage/async-storage';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { Pressable, Text } from 'react-native';

import { Colors } from '@/constants/theme';
import { AppThemeProvider, useAppearance, useTheme, useThemeName } from '@/hooks/use-theme';
import { APPEARANCE_STORAGE_KEY, resolveThemeName } from '@/lib/appearance';

const mockScheme = jest.fn<'light' | 'dark' | null, []>(() => 'light');
jest.mock('@/hooks/use-color-scheme', () => ({ useColorScheme: () => mockScheme() }));

const mockDarker = jest.fn(() => Promise.resolve(false));
jest.mock('react-native/Libraries/Components/AccessibilityInfo/AccessibilityInfo', () => ({
  __esModule: true,
  default: {
    isDarkerSystemColorsEnabled: () => mockDarker(),
    isHighTextContrastEnabled: () => mockDarker(),
    addEventListener: () => ({ remove: jest.fn() }),
  },
}));

function Probe() {
  const theme = useTheme();
  return <Text testID="probe">{`${useThemeName()} ${theme.surface}`}</Text>;
}

describe('useThemeName', () => {
  beforeEach(() => {
    mockScheme.mockReturnValue('light');
    mockDarker.mockResolvedValue(false);
  });

  it('is Standard in light mode, with the standard tokens', async () => {
    const ui = await render(
      <AppThemeProvider>
        <Probe />
      </AppThemeProvider>
    );
    expect(ui.getByTestId('probe')).toHaveTextContent(`standard ${Colors.standard.surface}`);
  });

  it('is High contrast when the system asks for more contrast', async () => {
    mockDarker.mockResolvedValue(true);
    const ui = await render(
      <AppThemeProvider>
        <Probe />
      </AppThemeProvider>
    );
    expect(await ui.findByText(`highContrast ${Colors.highContrast.surface}`)).toBeTruthy();
  });

  it('is Dark in dark mode, whatever the contrast setting', async () => {
    mockScheme.mockReturnValue('dark');
    mockDarker.mockResolvedValue(true);
    const ui = await render(
      <AppThemeProvider>
        <Probe />
      </AppThemeProvider>
    );
    expect(ui.getByTestId('probe')).toHaveTextContent(`dark ${Colors.dark.surface}`);
  });

  it('falls back to Standard outside the provider', async () => {
    const ui = await render(<Probe />);
    expect(ui.getByTestId('probe')).toHaveTextContent(`standard ${Colors.standard.surface}`);
  });
});

describe('Colors', () => {
  it('gives every theme the same roles', () => {
    const roles = Object.keys(Colors.standard).sort();
    expect(Object.keys(Colors.highContrast).sort()).toEqual(roles);
    expect(Object.keys(Colors.dark).sort()).toEqual(roles);
  });
});

describe('resolveThemeName', () => {
  it.each([
    ['system', 'dark', false, 'dark'],
    ['system', 'light', true, 'highContrast'],
    ['system', 'light', false, 'standard'],
    ['dark', 'light', false, 'dark'],
    ['standard', 'dark', true, 'standard'],
    ['highContrast', 'dark', false, 'highContrast'],
  ] as const)('%s, scheme %s, contrast %s -> %s', (choice, scheme, high, expected) => {
    expect(resolveThemeName(choice, scheme, high)).toBe(expected);
  });
});

describe('appearance choice', () => {
  beforeEach(async () => {
    mockScheme.mockReturnValue('light');
    mockDarker.mockResolvedValue(false);
    await AsyncStorage.clear();
  });

  function Setter() {
    const { choice, setChoice } = useAppearance();
    return (
      <>
        <Text testID="choice">{choice}</Text>
        <Pressable accessibilityLabel="pick" onPress={() => setChoice('standard')} />
      </>
    );
  }

  it('loads the stored choice', async () => {
    await AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, 'dark');
    const ui = await render(
      <AppThemeProvider>
        <Probe />
      </AppThemeProvider>
    );
    expect(await ui.findByText(`dark ${Colors.dark.surface}`)).toBeTruthy();
  });

  it('falls back to system for an unknown stored value', async () => {
    await AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, 'neon');
    const ui = await render(
      <AppThemeProvider>
        <Setter />
        <Probe />
      </AppThemeProvider>
    );
    await waitFor(() => expect(AsyncStorage.getItem).toHaveBeenCalledWith(APPEARANCE_STORAGE_KEY));
    expect(ui.getByTestId('choice')).toHaveTextContent('system');
    expect(ui.getByTestId('probe')).toHaveTextContent(`standard ${Colors.standard.surface}`);
  });

  it('writes the choice to storage when set', async () => {
    await AsyncStorage.setItem(APPEARANCE_STORAGE_KEY, 'dark');
    const ui = await render(
      <AppThemeProvider>
        <Setter />
      </AppThemeProvider>
    );
    await waitFor(() => expect(ui.getByTestId('choice')).toHaveTextContent('dark'));
    await fireEvent.press(ui.getByLabelText('pick'));
    expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(APPEARANCE_STORAGE_KEY, 'standard');
    expect(ui.getByTestId('choice')).toHaveTextContent('standard');
  });
});
