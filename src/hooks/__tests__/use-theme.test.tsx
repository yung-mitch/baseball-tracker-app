import { render } from '@testing-library/react-native';
import { Text } from 'react-native';

import { Colors } from '@/constants/theme';
import { AppThemeProvider, useTheme, useThemeName } from '@/hooks/use-theme';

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
