import { fireEvent, render, waitFor } from '@testing-library/react-native';

import TeamStaffScreen from '@/app/(tabs)/rosters/team/[id]/staff';
import { confirmDestructive } from '@/lib/confirm';
import { useLeague } from '@/lib/league-context';
import { useTeams } from '@/lib/roster-api';
import { STAFF_EMAIL_MESSAGE } from '@/lib/team';
import { useRemoveStaffMember, useSaveStaffMember, useTeamStaff } from '@/lib/team-api';
import { leagueContext, type PersonaName } from '@/test/personas';

let mockParams: Record<string, string> = { id: 'home' };

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({ back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/confirm', () => ({ confirmDestructive: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({ useTeams: jest.fn() }));
jest.mock('@/lib/team-api', () => ({
  useTeamStaff: jest.fn(),
  useSaveStaffMember: jest.fn(),
  useRemoveStaffMember: jest.fn(),
}));

const save = jest.fn();
const remove = jest.fn();
const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));

const TEAMS = [
  { id: 'home', name: 'Bears', shortName: null, abbreviation: 'BEA', primaryColor: null, secondaryColor: null },
  { id: 'away', name: 'Tigers', shortName: null, abbreviation: null, primaryColor: null, secondaryColor: null },
];
const STAFF = [
  { id: 's1', name: 'Coach Ruiz', title: 'Head Coach', email: 'ruiz@example.test', phone: '555 0100' },
  { id: 's2', name: 'Coach Lee', title: null, email: null, phone: null },
];

function staff(data: unknown) {
  (useTeamStaff as jest.Mock).mockReturnValue({ isPending: false, isError: false, data, refetch: jest.fn() });
}

beforeEach(() => {
  jest.clearAllMocks();
  mockParams = { id: 'home' };
  save.mockResolvedValue(undefined);
  remove.mockResolvedValue(undefined);
  (useSaveStaffMember as jest.Mock).mockReturnValue({ mutateAsync: save, isPending: false });
  (useRemoveStaffMember as jest.Mock).mockReturnValue({ mutateAsync: remove, isPending: false });
  (useTeams as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: TEAMS, refetch: jest.fn() });
  (confirmDestructive as jest.Mock).mockImplementation((_options: unknown, onConfirm: () => void) => onConfirm());
  staff(STAFF);
  as('commissioner');
});

describe.each(['viewer', 'homeTeamAdmin'] as const)('as %s', (persona) => {
  it('lists the staff read-only', async () => {
    as(persona);
    const ui = await render(<TeamStaffScreen />);

    expect(ui.getByText('Coach Ruiz')).toBeTruthy();
    expect(ui.getByText('Head Coach')).toBeTruthy();
    expect(ui.getByText('ruiz@example.test')).toBeTruthy();
    expect(ui.getByText('555 0100')).toBeTruthy();
    expect(ui.getByLabelText('View only')).toBeTruthy();
    expect(ui.queryByLabelText('Add staff member')).toBeNull();
    expect(ui.queryByLabelText('Edit Coach Ruiz')).toBeNull();
    expect(ui.queryByLabelText('Remove Coach Ruiz')).toBeNull();
  });
});

it('is read-only for the manager of another team', async () => {
  as('awayManager');
  const ui = await render(<TeamStaffScreen />);

  expect(ui.getByText('Coach Ruiz')).toBeTruthy();
  expect(ui.queryByLabelText('Add staff member')).toBeNull();
  expect(ui.queryByLabelText('Remove Coach Ruiz')).toBeNull();
});

describe("as the team's manager", () => {
  beforeEach(() => {
    as('awayManager');
    mockParams = { id: 'away' };
  });

  it('adds a member', async () => {
    const ui = await render(<TeamStaffScreen />);

    expect(ui.queryByLabelText('View only')).toBeNull();
    await fireEvent.press(ui.getByLabelText('Add staff member'));
    await fireEvent.changeText(ui.getByLabelText('Name'), 'Coach New');
    await fireEvent.changeText(ui.getByLabelText('Title (optional)'), 'Bench Coach');
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        teamId: 'away',
        name: 'Coach New',
        title: 'Bench Coach',
        email: '',
        phone: '',
      })
    );
    await waitFor(() => expect(ui.queryByLabelText('Name')).toBeNull());
  });

  it('removes a member after confirming', async () => {
    const ui = await render(<TeamStaffScreen />);

    await fireEvent.press(ui.getByLabelText('Remove Coach Lee'));

    expect(confirmDestructive).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Remove Coach Lee?', confirmLabel: 'Remove' }),
      expect.any(Function)
    );
    await waitFor(() => expect(remove).toHaveBeenCalledWith({ teamId: 'away', id: 's2' }));
  });

  it('does not remove when the confirm is cancelled', async () => {
    (confirmDestructive as jest.Mock).mockImplementation(() => undefined);
    const ui = await render(<TeamStaffScreen />);

    await fireEvent.press(ui.getByLabelText('Remove Coach Lee'));
    expect(remove).not.toHaveBeenCalled();
  });

  it('shows an invalid email and does not save', async () => {
    const ui = await render(<TeamStaffScreen />);

    await fireEvent.press(ui.getByLabelText('Add staff member'));
    await fireEvent.changeText(ui.getByLabelText('Name'), 'Coach New');
    await fireEvent.changeText(ui.getByLabelText('Email (optional)'), 'coach@nowhere');
    await fireEvent.press(ui.getByLabelText('Save'));

    expect(ui.getByText(STAFF_EMAIL_MESSAGE)).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });
});

describe.each(['leagueAdmin', 'commissioner'] as const)('as %s', (persona) => {
  it('edits a member', async () => {
    as(persona);
    const ui = await render(<TeamStaffScreen />);

    await fireEvent.press(ui.getByLabelText('Edit Coach Ruiz'));
    expect(ui.getByLabelText('Name').props.value).toBe('Coach Ruiz');
    expect(ui.getByLabelText('Phone (optional)').props.value).toBe('555 0100');
    await fireEvent.changeText(ui.getByLabelText('Title (optional)'), 'Manager');
    await fireEvent.press(ui.getByLabelText('Save'));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith({
        teamId: 'home',
        id: 's1',
        name: 'Coach Ruiz',
        title: 'Manager',
        email: 'ruiz@example.test',
        phone: '555 0100',
      })
    );
  });
});

it('maps a refused save and a refused removal to plain text', async () => {
  save.mockRejectedValueOnce({ code: '42501', message: 'new row violates row-level security policy' });
  remove.mockRejectedValueOnce({ code: '23505', message: 'raw' });
  const ui = await render(<TeamStaffScreen />);

  await fireEvent.press(ui.getByLabelText('Add staff member'));
  await fireEvent.changeText(ui.getByLabelText('Name'), 'Coach New');
  await fireEvent.press(ui.getByLabelText('Save'));
  expect(await ui.findByText("You don't have permission to do that.")).toBeTruthy();
  expect(ui.queryByText(/row-level/)).toBeNull();

  await fireEvent.press(ui.getByLabelText('Cancel'));
  await fireEvent.press(ui.getByLabelText('Remove Coach Lee'));
  expect(await ui.findByText('Could not remove the staff member.')).toBeTruthy();
});

it('shows a viewer an empty list without a way to add someone', async () => {
  staff([]);
  as('viewer');
  const ui = await render(<TeamStaffScreen />);
  expect(ui.getByText('No coaching staff yet')).toBeTruthy();
  expect(ui.queryByLabelText('Add staff member')).toBeNull();
});

it('invites league staff to add the first staff member', async () => {
  staff([]);
  const ui = await render(<TeamStaffScreen />);
  expect(ui.getByText('No coaching staff yet')).toBeTruthy();
  expect(ui.getByLabelText('Add staff member')).toBeTruthy();
});

it('says so for a team outside the active league', async () => {
  mockParams = { id: 'elsewhere' };
  const ui = await render(<TeamStaffScreen />);
  expect(ui.getByText('Team not found')).toBeTruthy();
  expect(ui.queryByText('Coach Ruiz')).toBeNull();
});

it('shows a failed team load as plain text with a retry, never the network error', async () => {
  const refetch = jest.fn();
  (useTeams as jest.Mock).mockReturnValue({
    isPending: false,
    isError: true,
    error: { code: '', message: 'TypeError: Network request failed' },
    refetch,
  });
  const ui = await render(<TeamStaffScreen />);
  expect(ui.getByText('Could not load the teams.')).toBeTruthy();
  expect(ui.queryByText(/Network request failed/)).toBeNull();
  expect(ui.queryByText('Coach Ruiz')).toBeNull();
  await fireEvent.press(ui.getByLabelText('Try again'));
  expect(refetch).toHaveBeenCalled();
});
