import { fireEvent, render, waitFor } from '@testing-library/react-native';

import LeagueSettingsScreen from '@/app/(tabs)/settings/league';
import { useLeagueDetails, useUpdateLeague } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { leagueContext, type PersonaName } from '@/test/personas';
import { choose, openSelect } from '@/test/select-field';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/league-api', () => ({ useLeagueDetails: jest.fn(), useUpdateLeague: jest.fn() }));

const save = jest.fn();
const refetch = jest.fn();

function as(persona: PersonaName) {
  (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));
}

function details(timezone = 'America/Chicago') {
  (useLeagueDetails as jest.Mock).mockReturnValue({
    data: { id: 'L', name: 'Sunday League', timezone },
    isPending: false,
    isError: false,
    error: null,
    refetch,
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  save.mockResolvedValue(undefined);
  (useUpdateLeague as jest.Mock).mockReturnValue({ mutateAsync: save, isPending: false });
  details();
  as('owner');
});

describe.each(['viewer', 'scorer'] as const)('as %s', (persona) => {
  it('shows the name and time zone read-only', async () => {
    as(persona);
    const ui = await render(<LeagueSettingsScreen />);

    expect(ui.getByText('Sunday League')).toBeTruthy();
    expect(ui.getByText('Central (America/Chicago)')).toBeTruthy();
    expect(ui.getByText('Only owners can change these.')).toBeTruthy();
    expect(ui.queryByLabelText('League name')).toBeNull();
    expect(ui.queryByLabelText('Save')).toBeNull();
  });
});

describe.each(['owner', 'originalOwner'] as const)('as %s', (persona) => {
  it('saves a new name and time zone', async () => {
    as(persona);
    const ui = await render(<LeagueSettingsScreen />);

    expect(ui.getByLabelText('League name').props.value).toBe('Sunday League');
    // Scheduled games keep their UTC instant, so a new zone moves their local time.
    expect(
      ui.getByText('Changing the time zone moves the local time shown for games already scheduled.')
    ).toBeTruthy();
    await openSelect(ui, 'Time zone');
    expect(ui.getByLabelText('Time zone Central').props.accessibilityState).toMatchObject({
      selected: true,
    });
    await fireEvent.changeText(ui.getByLabelText('League name'), 'Monday League');
    await choose(ui, 'Time zone', 'Time zone Mountain');
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({ name: 'Monday League', timezone: 'America/Denver' })
    );
    expect(await ui.findByText('Saved.')).toBeTruthy();
  });
});

it('keeps Save disabled until something changes', async () => {
  const ui = await render(<LeagueSettingsScreen />);
  expect(ui.getByLabelText('Save').props.accessibilityState).toMatchObject({ disabled: true });
});

it('shows the validation error for an invalid name and does not save', async () => {
  const ui = await render(<LeagueSettingsScreen />);

  await fireEvent.changeText(ui.getByLabelText('League name'), '   ');
  await fireEvent.press(ui.getByLabelText('Save'));

  expect(ui.getByText('Enter a league name.')).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

it('shows an unlisted zone under Other and refuses an unknown zone', async () => {
  details('Europe/London');
  const ui = await render(<LeagueSettingsScreen />);

  await openSelect(ui, 'Time zone');
  expect(ui.getByLabelText('Time zone Other').props.accessibilityState).toMatchObject({
    selected: true,
  });
  expect(ui.getByLabelText('Time zone name').props.value).toBe('Europe/London');
  await fireEvent.changeText(ui.getByLabelText('Time zone name'), 'Europe/Londn');
  await fireEvent.press(ui.getByLabelText('Save'));

  expect(ui.getByText(/That timezone was not recognised/)).toBeTruthy();
  // An offset, which Postgres and Intl read with opposite signs, is refused too.
  await fireEvent.changeText(ui.getByLabelText('Time zone name'), '+05:00');
  await fireEvent.press(ui.getByLabelText('Save'));
  expect(ui.getByText(/That timezone was not recognised/)).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
});

it('renames a league saved with a current IANA name that Intl knows by an older alias', async () => {
  details('Asia/Kolkata');
  const ui = await render(<LeagueSettingsScreen />);

  expect(ui.getByLabelText('Time zone name').props.value).toBe('Asia/Kolkata');
  await fireEvent.changeText(ui.getByLabelText('League name'), 'Mumbai League');
  await fireEvent.press(ui.getByLabelText('Save'));

  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({ name: 'Mumbai League', timezone: 'Asia/Kolkata' })
  );
});

it("maps the database's unknown-timezone refusal to friendly text", async () => {
  save.mockRejectedValue({ code: '22023', message: 'unknown timezone: Asia/Kolkatta' });
  const ui = await render(<LeagueSettingsScreen />);

  await fireEvent.changeText(ui.getByLabelText('League name'), 'Monday League');
  await fireEvent.press(ui.getByLabelText('Save'));

  expect(await ui.findByText(/That timezone was not recognised/)).toBeTruthy();
  expect(ui.queryByText(/unknown timezone/)).toBeNull();
});

it('maps a refused save to friendly text', async () => {
  save.mockRejectedValue({ code: '42501', message: 'raw' });
  const ui = await render(<LeagueSettingsScreen />);

  await fireEvent.changeText(ui.getByLabelText('League name'), 'Monday League');
  await fireEvent.press(ui.getByLabelText('Save'));

  expect(await ui.findByText("You don't have permission to do that.")).toBeTruthy();
});

it('shows a load error with a retry', async () => {
  (useLeagueDetails as jest.Mock).mockReturnValue({
    isPending: false,
    isError: true,
    error: { code: '', message: 'TypeError: Network request failed' },
    refetch,
  });
  const ui = await render(<LeagueSettingsScreen />);

  expect(ui.getByText('Could not load the league.')).toBeTruthy();
  expect(ui.queryByText(/Network request failed/)).toBeNull();
  await fireEvent.press(ui.getByLabelText('Try again'));
  expect(refetch).toHaveBeenCalled();
});
