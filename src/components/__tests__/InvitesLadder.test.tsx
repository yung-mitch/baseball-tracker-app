import { fireEvent, render, waitFor } from '@testing-library/react-native';

import InvitesScreen from '@/app/(tabs)/settings/invites';
import { useSession } from '@/lib/auth';
import { useCreateInvite, useInvites, useRevokeInvite } from '@/lib/league-api';
import { useLeague } from '@/lib/league-context';
import { useTeams } from '@/lib/roster-api';
import { leagueContext, type PersonaName } from '@/test/personas';

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true }),
}));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/auth', () => ({ useSession: jest.fn() }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({ useTeams: jest.fn() }));
jest.mock('@/lib/confirm', () => ({
  confirmDestructive: jest.fn((_options: unknown, onConfirm: () => void) => onConfirm()),
}));
jest.mock('@/lib/league-api', () => ({
  useInvites: jest.fn(),
  useCreateInvite: jest.fn(),
  useRevokeInvite: jest.fn(),
}));

/*
 * The Invites screen offers exactly the roles the invite ladder (D-75, spec 8.3) gives each
 * persona, with the viewer caps explained, and hides the viewer tiers while the team's switch is
 * off. Persona league L has two teams: Bears ("home") and Tigers ("away").
 */

const createInvite = jest.fn();
const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));

function setTeams(viewerInvitesEnabled: { home: boolean; away: boolean } | undefined) {
  (useTeams as jest.Mock).mockReturnValue({
    isError: false,
    data: [
      { id: 'away', name: 'Tigers', viewerInvitesEnabled: viewerInvitesEnabled?.away },
      { id: 'home', name: 'Bears', viewerInvitesEnabled: viewerInvitesEnabled?.home },
    ],
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  createInvite.mockResolvedValue({ id: 'new', code: 'NEWC0DE9' });
  (useSession as jest.Mock).mockReturnValue({ session: { user: { id: 'me' } } });
  (useInvites as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: [], refetch: jest.fn() });
  (useCreateInvite as jest.Mock).mockReturnValue({ mutateAsync: createInvite, isPending: false });
  (useRevokeInvite as jest.Mock).mockReturnValue({ mutate: jest.fn(), isPending: false, isError: false });
  setTeams({ home: true, away: true });
  as('commissioner');
});

const ROLE_LABELS = ['Commissioner', 'League admin', 'Manager', 'Team admin', 'Viewer'] as const;

/** The role chips on screen (the Role group), by label. */
function rolesOffered(ui: Awaited<ReturnType<typeof render>>) {
  return ROLE_LABELS.filter((r) => ui.queryByLabelText(`Role ${r}`));
}

/** The roles offered at a scope (null: the form has one scope and no scope chips). */
async function rolesAt(ui: Awaited<ReturnType<typeof render>>, scope: string | null) {
  if (scope) await fireEvent.press(ui.getByLabelText(scope));
  return rolesOffered(ui);
}

describe('the ladder, per persona', () => {
  it.each(['commissioner', 'orgOwner'] as const)(
    'offers a %s every role, at the league and on every team',
    async (persona) => {
      as(persona);
      const ui = await render(<InvitesScreen />);
      await fireEvent.press(ui.getByLabelText('New invite'));

      expect(await rolesAt(ui, 'League')).toEqual(['Commissioner', 'League admin', 'Viewer']);
      expect(await rolesAt(ui, 'Bears')).toEqual(['Manager', 'Team admin', 'Viewer']);
      expect(await rolesAt(ui, 'Tigers')).toEqual(['Manager', 'Team admin', 'Viewer']);
      // No caps for staff.
      expect(ui.queryByText(/at most 20 open invites/)).toBeNull();
      expect(ui.getByLabelText('Max uses')).toBeTruthy();
    }
  );

  it.each(['leagueAdmin', 'orgAdmin'] as const)(
    'offers a %s everything but commissioner',
    async (persona) => {
      as(persona);
      const ui = await render(<InvitesScreen />);
      await fireEvent.press(ui.getByLabelText('New invite'));

      expect(await rolesAt(ui, 'League')).toEqual(['League admin', 'Viewer']);
      expect(await rolesAt(ui, 'Bears')).toEqual(['Manager', 'Team admin', 'Viewer']);
    }
  );

  it("offers a team manager their own team's team admin and viewer, and nothing else", async () => {
    as('homeManager');
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));

    expect(ui.queryByLabelText('League')).toBeNull();
    expect(ui.queryByLabelText('Tigers')).toBeNull();
    expect(await rolesAt(ui, 'Bears')).toEqual(['Team admin', 'Viewer']);
    expect(ui.queryByText(/at most 20 open invites/)).toBeNull();
  });

  it('offers a team admin only team viewers on their own team, with the caps explained', async () => {
    as('homeTeamAdmin');
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));

    expect(ui.queryByLabelText('League')).toBeNull();
    expect(ui.queryByLabelText('Tigers')).toBeNull();
    expect(await rolesAt(ui, 'Bears')).toEqual(['Viewer']);
    expect(ui.getByText(/a code works up to 10 times and lasts up to 14 days/)).toBeTruthy();
    expect(ui.getByText(/at most 20 open invites/)).toBeTruthy();
    // Expiry is capped at 14 days.
    expect(ui.getByLabelText('Expires in 14 days')).toBeTruthy();
    expect(ui.queryByLabelText('Expires in 30 days')).toBeNull();
    expect(ui.queryByLabelText('Expires in 90 days')).toBeNull();
  });

  it("caps a team admin's uses at 10, in the form", async () => {
    as('homeTeamAdmin');
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));

    await fireEvent.changeText(ui.getByLabelText('Max uses'), '11');
    await fireEvent.press(ui.getByLabelText('Create invite'));
    expect(ui.getByText('Max uses must be a whole number from 1 to 10.')).toBeTruthy();
    expect(createInvite).not.toHaveBeenCalled();

    await fireEvent.changeText(ui.getByLabelText('Max uses'), '10');
    await fireEvent.press(ui.getByLabelText('Create invite'));
    await waitFor(() =>
      expect(createInvite).toHaveBeenCalledWith({
        teamId: 'home',
        role: 'viewer',
        maxUses: 10,
        expiresIn: '14 days',
      })
    );
  });

  it('offers a team viewer single-use viewer invites only, with no uses field', async () => {
    as('homeTeamViewer');
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));

    expect(await rolesAt(ui, null)).toEqual(['Viewer']);
    expect(ui.getByText(/each code works once and lasts up to 14 days/)).toBeTruthy();
    expect(ui.queryByLabelText('Max uses')).toBeNull();

    await fireEvent.press(ui.getByLabelText('Create invite'));
    await waitFor(() =>
      expect(createInvite).toHaveBeenCalledWith({
        teamId: 'home',
        role: 'viewer',
        maxUses: 1,
        expiresIn: '14 days',
      })
    );
    expect(await ui.findByLabelText('Invite code NEWC0DE9')).toBeTruthy();
  });

  it.each(['homeTeamAdmin', 'homeTeamViewer'] as const)(
    "hides a %s's form while the team's switch is off, and says why",
    async (persona) => {
      as(persona);
      setTeams({ home: false, away: true });
      const ui = await render(<InvitesScreen />);

      expect(ui.queryByLabelText('New invite')).toBeNull();
      expect(ui.getByText('Viewer invites are off')).toBeTruthy();
      expect(ui.getByText(/Bears: Viewer invites are turned off for this team/)).toBeTruthy();
      expect(ui.getByText("You can't create invites right now.")).toBeTruthy();
    }
  );

  it('keeps staff on the team even while its switch is off', async () => {
    as('homeManager');
    setTeams({ home: false, away: false });
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    expect(await rolesAt(ui, 'Bears')).toEqual(['Team admin', 'Viewer']);
    expect(ui.queryByText('Viewer invites are off')).toBeNull();
  });

  it('shows nothing for the viewer tiers before the teams have loaded', async () => {
    as('homeTeamAdmin');
    (useTeams as jest.Mock).mockReturnValue({ data: undefined, isPending: true, isError: false });
    const ui = await render(<InvitesScreen />);
    expect(ui.queryByLabelText('New invite')).toBeNull();
  });

  it.each(['viewer', 'orgViewer', 'awayManager'] as const)(
    'offers a %s no viewer tier on the other team (or none at all)',
    async (persona) => {
      as(persona);
      const ui = await render(<InvitesScreen />);
      if (persona === 'awayManager') {
        await fireEvent.press(ui.getByLabelText('New invite'));
        expect(ui.queryByLabelText('Bears')).toBeNull();
      } else {
        expect(ui.getByText("You can't manage invites")).toBeTruthy();
        expect(ui.queryByLabelText('New invite')).toBeNull();
      }
    }
  );

  it('maps the switch refusal to plain words', async () => {
    as('homeTeamAdmin');
    createInvite.mockRejectedValue({ code: '55000', message: 'viewer invites are turned off for this team' });
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await fireEvent.press(ui.getByLabelText('Create invite'));

    expect(await ui.findByText('Viewer invites are turned off for this team.')).toBeTruthy();
  });

  it('maps the open-invite limit to plain words', async () => {
    as('homeTeamViewer');
    createInvite.mockRejectedValue({ code: '22023', message: 'you may have at most 20 open invites' });
    const ui = await render(<InvitesScreen />);
    await fireEvent.press(ui.getByLabelText('New invite'));
    await fireEvent.press(ui.getByLabelText('Create invite'));

    expect(await ui.findByText(/Revoke one you no longer need first/)).toBeTruthy();
  });
});
