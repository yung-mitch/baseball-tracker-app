import { render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { TeamBadge } from '@/components/TeamBadge';
import { Colors } from '@/constants/theme';
import { badgeTextColor } from '@/lib/team';

jest.mock('@/hooks/use-color-scheme', () => ({ useColorScheme: () => 'light' }));

const OPTS = { includeHiddenElements: true } as const;
const style = (el: { props: { style?: unknown } }) =>
  (StyleSheet.flatten(el.props.style as never) ?? {}) as { color?: string; backgroundColor?: string };

describe('TeamBadge', () => {
  it('renders the abbreviation on the team colour with the computed text colour', async () => {
    const ui = await render(
      <TeamBadge team={{ name: 'Hawks', abbreviation: 'HAW', primaryColor: '#FFD600' }} size="md" />
    );

    const text = ui.getByText('HAW', OPTS);
    expect(style(text).color).toBe('#000000');
    expect(style(ui.getByTestId('team-badge', OPTS)).backgroundColor).toBe('#FFD600');
  });

  it('uses white text on a dark colour', async () => {
    const ui = await render(<TeamBadge team={{ name: 'Navy', abbreviation: 'NAV', primaryColor: '#1A237E' }} />);
    expect(style(ui.getByText('NAV', OPTS)).color).toBe('#FFFFFF');
  });

  it('falls back to the theme primary-container and the default abbreviation', async () => {
    const ui = await render(<TeamBadge team={{ name: 'Blue Jays', abbreviation: null, primaryColor: null }} />);

    const text = ui.getByText('BJ', OPTS);
    // The light scheme is pinned above, so the fallback is exactly the standard primary-container.
    expect(style(ui.getByTestId('team-badge', OPTS)).backgroundColor).toBe(Colors.standard.primaryContainer);
    expect(style(text).color).toBe(badgeTextColor(Colors.standard.primaryContainer));
    expect(style(text).color).toBe('#FFFFFF');
  });

  it('is hidden from screen readers, next to the name it decorates', async () => {
    const ui = await render(<TeamBadge team={{ name: 'Hawks' }} />);
    expect(ui.queryByText('HAW')).toBeNull();
    expect(ui.getByText('HAW', OPTS)).toBeTruthy();
  });
});
