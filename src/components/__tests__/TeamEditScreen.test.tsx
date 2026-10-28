import { fireEvent, render, waitFor } from '@testing-library/react-native';

import TeamEditScreen from '@/app/(tabs)/rosters/team/[id]/edit';
import { useLeague } from '@/lib/league-context';
import { useTeams } from '@/lib/roster-api';
import { COLOR_MESSAGE } from '@/lib/team';
import { useUpdateTeam } from '@/lib/team-api';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockBack = jest.fn();
const mockReplace = jest.fn();
let mockParams: Record<string, string> = { id: 'home' };

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  // A form opened from another screen: its stack has history, so Back goes back.
  useNavigation: () => ({ getState: () => ({ type: 'stack', index: 1 }), getParent: () => undefined }),
  useRouter: () => ({ back: mockBack, replace: mockReplace, canGoBack: () => true }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({ useTeams: jest.fn() }));
jest.mock('@/lib/team-api', () => ({ useUpdateTeam: jest.fn() }));

const save = jest.fn();
const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));

const TEAMS = [
  {
    id: 'home',
    name: 'Bears',
    shortName: 'BRS',
    abbreviation: 'BEA',
    primaryColor: '#6B4423',
    secondaryColor: '#F5E6CC',
  },
  { id: 'away', name: 'Tigers', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null },
];

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: 'home' };
  save.mockResolvedValue(undefined);
  (useUpdateTeam as jest.Mock).mockReturnValue({ mutateAsync: save, isPending: false });
  (useTeams as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: TEAMS, refetch: jest.fn() });
  as('commissioner');
});

describe.each(['viewer', 'homeTeamAdmin'] as const)('as %s', (persona) => {
  it('shows a notice instead of the form', async () => {
    as(persona);
    const ui = await render(<TeamEditScreen />);

    expect(ui.getByText("You can't edit this team")).toBeTruthy();
    expect(ui.queryByLabelText('Team name')).toBeNull();
    expect(ui.queryByLabelText('Save')).toBeNull();
  });
});

it('shows the notice to the manager of another team', async () => {
  as('awayManager');
  const ui = await render(<TeamEditScreen />);
  expect(ui.getByText("You can't edit this team")).toBeTruthy();
});

it("lets a team's manager edit it", async () => {
  as('awayManager');
  mockParams = { id: 'away' };
  const ui = await render(<TeamEditScreen />);

  expect(ui.getByLabelText('Team name').props.value).toBe('Tigers');
  // No abbreviation yet: the default one is the placeholder and the preview.
  expect(ui.getByLabelText('Abbreviation (optional)').props.placeholder).toBe('TIG');
  await fireEvent.changeText(ui.getByLabelText('Abbreviation (optional)'), 'tgr');
  await fireEvent.press(ui.getByLabelText('Primary colour Orange'));
  await fireEvent.press(ui.getByLabelText('Save'));

  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      teamId: 'away',
      name: 'Tigers',
      shortName: '',
      abbreviation: 'tgr',
      primaryColor: '#E8590C',
      secondaryColor: '',
    })
  );
  expect(mockBack).toHaveBeenCalled();
});

describe.each(['leagueAdmin', 'commissioner'] as const)('as %s', (persona) => {
  it('saves new details and colours', async () => {
    as(persona);
    const ui = await render(<TeamEditScreen />);

    expect(ui.getByLabelText('Team name').props.value).toBe('Bears');
    expect(ui.getByLabelText('Primary colour hex').props.value).toBe('#6B4423');
    expect(ui.getByText('BEA', { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.changeText(ui.getByLabelText('Team name'), 'Grizzlies');
    await fireEvent.changeText(ui.getByLabelText('Secondary colour hex'), '#00897b');
    expect(ui.getByLabelText('Secondary colour Teal').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        teamId: 'home',
        name: 'Grizzlies',
        shortName: 'BRS',
        abbreviation: 'BEA',
        primaryColor: '#6B4423',
        secondaryColor: '#00897b',
      })
    );
  });
});

it('keeps Save disabled until something changes', async () => {
  const ui = await render(<TeamEditScreen />);
  expect(ui.getByLabelText('Save').props.accessibilityState).toMatchObject({ disabled: true });
});

it('shows an error for an invalid colour and does not save', async () => {
  const ui = await render(<TeamEditScreen />);

  await fireEvent.changeText(ui.getByLabelText('Primary colour hex'), '#12345');
  await fireEvent.press(ui.getByLabelText('Save'));

  expect(ui.getByText(COLOR_MESSAGE)).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

it('clears a colour with None', async () => {
  const ui = await render(<TeamEditScreen />);

  await fireEvent.press(ui.getByLabelText('Secondary colour None'));
  expect(ui.getByLabelText('Secondary colour hex').props.value).toBe('');
  await fireEvent.press(ui.getByLabelText('Save'));

  await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ secondaryColor: '' })));
});

it("maps the database's refusals to plain text", async () => {
  save.mockRejectedValueOnce({
    code: '23514',
    message: 'new row for relation "teams" violates check constraint "teams_abbreviation_format"',
  });
  const ui = await render(<TeamEditScreen />);

  await fireEvent.changeText(ui.getByLabelText('Team name'), 'Grizzlies');
  await fireEvent.press(ui.getByLabelText('Save'));

  expect(await ui.findByText(/^Abbreviations are 1 to 4/)).toBeTruthy();
  expect(ui.queryByText(/violates/)).toBeNull();
  expect(mockBack).not.toHaveBeenCalled();

  save.mockRejectedValueOnce({ code: '42501', message: 'raw' });
  await fireEvent.press(ui.getByLabelText('Save'));
  expect(await ui.findByText("You don't have permission to do that.")).toBeTruthy();
});

it('says so for a team outside the active league', async () => {
  mockParams = { id: 'elsewhere' };
  const ui = await render(<TeamEditScreen />);
  expect(ui.getByText('Team not found')).toBeTruthy();
  expect(ui.queryByLabelText('Team name')).toBeNull();
});

it('shows a failed team load as plain text with a retry, never the network error', async () => {
  const refetch = jest.fn();
  (useTeams as jest.Mock).mockReturnValue({
    isPending: false,
    isError: true,
    error: { code: '', message: 'TypeError: Network request failed' },
    refetch,
  });
  const ui = await render(<TeamEditScreen />);
  expect(ui.getByText('Could not load the teams.')).toBeTruthy();
  expect(ui.queryByText(/Network request failed/)).toBeNull();
  expect(ui.queryByLabelText('Team name')).toBeNull();
  await fireEvent.press(ui.getByLabelText('Try again'));
  expect(refetch).toHaveBeenCalled();
});
