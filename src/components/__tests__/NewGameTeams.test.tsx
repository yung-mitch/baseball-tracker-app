import { fireEvent, render } from '@testing-library/react-native';

import AwayLineup from '@/app/new-game/lineup-away';
import NewGameTeams, { NEEDS_ROSTER_MESSAGE } from '@/app/new-game/teams';
import { NewGameProvider, useNewGame } from '@/lib/new-game-store';
import { useLeague } from '@/lib/league-context';
import { usePlayers, useTeams } from '@/lib/roster-api';
import { useCurrentSeason } from '@/lib/season';
import { leagueContext, type PersonaName } from '@/test/personas';

const mockPush = jest.fn();

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ push: mockPush, replace: jest.fn(), back: jest.fn(), canGoBack: () => true }),
  useNavigation: () => ({ getState: () => ({ type: 'stack', index: 1 }), getParent: () => undefined }),
}));
jest.mock('@/lib/supabase', () => ({ supabase: {} }));
jest.mock('@/lib/default-lineup-api', () => ({ useDefaultLineup: () => ({ data: null }) }));
jest.mock('@/lib/league-context', () => ({ useLeague: jest.fn() }));
jest.mock('@/lib/season', () => ({ ...jest.requireActual('@/lib/season'), useCurrentSeason: jest.fn() }));
jest.mock('@/lib/roster-api', () => ({
  ...jest.requireActual('@/lib/roster-api'),
  usePlayers: jest.fn(),
  useTeams: jest.fn(),
}));

const TEAMS = [
  { id: 'rockets', name: 'Rockets', kind: 'rostered' },
  { id: 'tigers', name: 'Tigers', kind: 'name_only' },
  { id: 'bears', name: 'Bears', kind: 'rostered' },
];

const as = (persona: PersonaName) => (useLeague as jest.Mock).mockReturnValue(leagueContext(persona));

beforeEach(() => {
  jest.clearAllMocks();
  as('scorer');
  (useTeams as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: TEAMS });
  (useCurrentSeason as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: { id: 'cur' } });
  (usePlayers as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: [] });
});

function Show({ readSlots }: { readSlots?: (n: number) => void }) {
  const store = useNewGame();
  readSlots?.(store.awaySlots);
  return null;
}

describe('the teams step', () => {
  it('selects the existing team when a typed name matches it, ignoring case and spaces', async () => {
    const ui = await render(
      <NewGameProvider>
        <NewGameTeams />
      </NewGameProvider>
    );
    await fireEvent.changeText(ui.getByLabelText('Home team name'), ' tigers ');
    expect(ui.getByLabelText('Home team Tigers').props.accessibilityState.selected).toBe(true);
  });

  it('marks name-only teams, and lets a new name stand for the side', async () => {
    const ui = await render(
      <NewGameProvider>
        <NewGameTeams />
      </NewGameProvider>
    );
    expect(ui.getAllByText('Name only').length).toBe(2);

    await fireEvent.press(ui.getByLabelText('Home team Rockets'));
    expect(ui.getByLabelText('Next').props.accessibilityState.disabled).toBe(true);
    await fireEvent.changeText(ui.getByLabelText('Away team name'), 'Hawks');
    expect(ui.getByLabelText('Next').props.accessibilityState.disabled).toBeFalsy();
    await fireEvent.press(ui.getByLabelText('Next'));
    expect(mockPush).toHaveBeenCalledWith('/new-game/lineup-away');
  });

  it('will not take the same team for both sides', async () => {
    const ui = await render(
      <NewGameProvider>
        <NewGameTeams />
      </NewGameProvider>
    );
    await fireEvent.press(ui.getByLabelText('Home team Rockets'));
    await fireEvent.changeText(ui.getByLabelText('Away team name'), 'rockets');
    expect(ui.getByLabelText('Next').props.accessibilityState.disabled).toBe(true);
    expect(ui.getByText('Pick two different teams.')).toBeTruthy();
  });

  it('is open to a scorer, and needs a rostered team on at least one side', async () => {
    const ui = await render(
      <NewGameProvider>
        <NewGameTeams />
      </NewGameProvider>
    );
    // Two typed names: nothing to score from.
    await fireEvent.changeText(ui.getByLabelText('Home team name'), 'A');
    await fireEvent.changeText(ui.getByLabelText('Away team name'), 'B');
    expect(ui.getByLabelText('Next').props.accessibilityState.disabled).toBe(true);
    expect(ui.getByText(NEEDS_ROSTER_MESSAGE)).toBeTruthy();

    // A name-only team from the list is no better.
    await fireEvent.press(ui.getByLabelText('Home team Tigers'));
    expect(ui.getByLabelText('Next').props.accessibilityState.disabled).toBe(true);

    // A rostered team on one side lifts the block.
    await fireEvent.press(ui.getByLabelText('Home team Rockets'));
    expect(ui.getByLabelText('Next').props.accessibilityState.disabled).toBeFalsy();
    expect(ui.queryByText(NEEDS_ROSTER_MESSAGE)).toBeNull();
  });

  it('offers an owner "Create a team" when no side has a roster, for the home side', async () => {
    as('owner');
    const ui = await render(
      <NewGameProvider>
        <NewGameTeams />
      </NewGameProvider>
    );
    expect(ui.queryByText('Create a team')).toBeNull();
    await fireEvent.changeText(ui.getByLabelText('Home team name'), 'A');
    await fireEvent.changeText(ui.getByLabelText('Away team name'), 'B');

    await fireEvent.press(ui.getByText('Create a team'));
    expect(mockPush).toHaveBeenCalledWith({ pathname: '/new-game/new-team', params: { side: 'home' } });
  });

  it('offers an owner "Create a team" up front when the league has no rostered team', async () => {
    (useTeams as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: [TEAMS[1]] });
    as('owner');
    const ui = await render(
      <NewGameProvider>
        <NewGameTeams />
      </NewGameProvider>
    );
    expect(ui.getByText('Create a team')).toBeTruthy();
  });

  it('tells a scorer to ask an owner when the league has no rostered team', async () => {
    (useTeams as jest.Mock).mockReturnValue({ isPending: false, isError: false, data: [TEAMS[1]] });
    const ui = await render(
      <NewGameProvider>
        <NewGameTeams />
      </NewGameProvider>
    );
    expect(ui.queryByText('Create a team')).toBeNull();
    expect(ui.getByText('Your league has no team with a roster yet. Ask an owner to create one.')).toBeTruthy();
  });
});

describe('the lineup step', () => {
  it('shows only the Batters stepper for a name-only side (typed name)', async () => {
    let slots = 0;
    const ui = await render(
      <NewGameProvider initial={{ awayName: 'Hawks' }}>
        <Show readSlots={(n) => (slots = n)} />
        <AwayLineup />
      </NewGameProvider>
    );
    expect(ui.getByText('Batters')).toBeTruthy();
    expect(ui.getByLabelText('Batters count').props.accessibilityValue).toEqual({ text: '9' });
    expect(ui.queryByLabelText('Add extra hitter')).toBeNull();
    expect(ui.queryByLabelText('Add player')).toBeNull();
    expect(ui.queryByLabelText('Batting slot 1')).toBeNull();

    await fireEvent.press(ui.getByLabelText('More batters'));
    expect(slots).toBe(10);
    await fireEvent.press(ui.getByLabelText('Fewer batters'));
    await fireEvent.press(ui.getByLabelText('Fewer batters'));
    expect(slots).toBe(8);
  });

  it('keeps the stepper between 1 and 30', async () => {
    let slots = 0;
    const ui = await render(
      <NewGameProvider initial={{ awayTeamId: 'tigers' }}>
        <Show readSlots={(n) => (slots = n)} />
        <AwayLineup />
      </NewGameProvider>
    );
    for (let i = 0; i < 40; i++) await fireEvent.press(ui.getByLabelText('More batters'));
    expect(slots).toBe(30);
    for (let i = 0; i < 40; i++) await fireEvent.press(ui.getByLabelText('Fewer batters'));
    expect(slots).toBe(1);
  });

  it('shows the lineup editor for a rostered side, and hides "Add player" from a scorer', async () => {
    const ui = await render(
      <NewGameProvider initial={{ awayTeamId: 'bears' }}>
        <AwayLineup />
      </NewGameProvider>
    );
    expect(ui.getByLabelText('Add extra hitter')).toBeTruthy();
    expect(ui.queryByText('Batters')).toBeNull();
    expect(ui.queryByLabelText('Add player')).toBeNull();
  });

  it('offers "Add player" to an owner', async () => {
    as('owner');
    const ui = await render(
      <NewGameProvider initial={{ awayTeamId: 'bears' }}>
        <AwayLineup />
      </NewGameProvider>
    );
    expect(ui.getByLabelText('Add player')).toBeTruthy();
  });
});

describe('a game created by an earlier attempt', () => {
  it('is forgotten when a team or name changes, but kept when only a lineup changes', async () => {
    type Store = ReturnType<typeof useNewGame>;
    const stores: Store[] = [];
    const latest = () => stores[stores.length - 1];
    function Probe() {
      stores.push(useNewGame());
      return null;
    }
    await render(
      <NewGameProvider initial={{ gameId: 'g9', awayTeamId: 'bears' }}>
        <Probe />
      </NewGameProvider>
    );
    const { act } = jest.requireActual('@testing-library/react-native');
    await act(async () => latest().setLineup('away', []));
    expect(latest().gameId).toBe('g9');
    await act(async () => latest().setName('away', 'Hawks'));
    expect(latest().gameId).toBeNull();
  });
});
