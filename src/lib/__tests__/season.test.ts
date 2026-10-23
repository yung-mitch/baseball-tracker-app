import { getCurrentSeason, NO_LEAGUE_MESSAGE } from '@/lib/season';
import { supabase } from '@/lib/supabase';

jest.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: jest.fn() },
    from: jest.fn(),
  },
}));

const client = supabase as unknown as {
  auth: { getSession: jest.Mock };
  from: jest.Mock;
};

type SeasonRow = { id: string; league_id: string; league: { name: string } };

type SelectChain = {
  eq: jest.Mock;
  is: jest.Mock;
  then: PromiseLike<unknown>['then'];
};

/** A select chain whose filter calls return itself and which resolves when awaited. */
function selectChain(result: () => Promise<unknown>): SelectChain {
  const chain: SelectChain = {
    eq: jest.fn(() => chain),
    is: jest.fn(() => chain),
    then: (onFulfilled, onRejected) => result().then(onFulfilled, onRejected),
  };
  return chain;
}

/** Minimal stand-in for the `seasons` table: `select` resolves with the given rows. */
function fakeSeasonsTable(rows: SeasonRow[]) {
  const chains: SelectChain[] = [];
  const select = jest.fn(() => {
    const chain = selectChain(async () => ({ data: rows, error: null }));
    chains.push(chain);
    return chain;
  });
  client.from.mockReturnValue({ select });
  return { select, chains };
}

const row = (id: string, leagueId: string, leagueName: string): SeasonRow => ({
  id,
  league_id: leagueId,
  league: { name: leagueName },
});

let userCounter = 0;
function signInAsNewUser() {
  // The helper memoizes per user, so every test uses a fresh user id.
  userCounter += 1;
  const userId = `user-${userCounter}`;
  client.auth.getSession.mockResolvedValue({
    data: { session: { user: { id: userId } } },
    error: null,
  });
  return userId;
}

beforeEach(() => {
  jest.resetAllMocks();
});

describe('getCurrentSeason', () => {
  it('returns the current season and league of the user', async () => {
    signInAsNewUser();
    const table = fakeSeasonsTable([row('season-1', 'league-1', 'MLLB Demo League')]);

    await expect(getCurrentSeason()).resolves.toEqual({
      seasonId: 'season-1',
      leagueId: 'league-1',
    });

    expect(client.from).toHaveBeenCalledWith('seasons');
    const chain = table.chains[0];
    expect(chain.eq).toHaveBeenCalledWith('is_current', true);
    expect(chain.is).toHaveBeenCalledWith('deleted_at', null);
    expect(chain.is).toHaveBeenCalledWith('league.deleted_at', null);
  });

  it('picks the first league by name when the user is in several', async () => {
    signInAsNewUser();
    fakeSeasonsTable([
      row('season-z', 'league-z', 'Zebra League'),
      row('season-a', 'league-a', 'Alpha League'),
    ]);

    await expect(getCurrentSeason()).resolves.toEqual({
      seasonId: 'season-a',
      leagueId: 'league-a',
    });
  });

  it('reuses the result on the second call', async () => {
    signInAsNewUser();
    const table = fakeSeasonsTable([row('season-1', 'league-1', 'A')]);

    const first = await getCurrentSeason();
    const second = await getCurrentSeason();

    expect(second).toEqual(first);
    expect(table.select).toHaveBeenCalledTimes(1);
  });

  it('makes one query for two concurrent calls', async () => {
    signInAsNewUser();
    const table = fakeSeasonsTable([row('season-1', 'league-1', 'A')]);

    const [a, b] = await Promise.all([getCurrentSeason(), getCurrentSeason()]);

    expect(a).toEqual(b);
    expect(table.select).toHaveBeenCalledTimes(1);
  });

  it('throws a friendly error when the user is in no league', async () => {
    signInAsNewUser();
    fakeSeasonsTable([]);

    await expect(getCurrentSeason()).rejects.toThrow(NO_LEAGUE_MESSAGE);
    expect(NO_LEAGUE_MESSAGE).toContain('not in a league');
  });

  it('does not cache a miss, so joining a league later works', async () => {
    signInAsNewUser();
    const table = fakeSeasonsTable([]);
    await expect(getCurrentSeason()).rejects.toThrow(NO_LEAGUE_MESSAGE);

    table.select.mockImplementation(() =>
      selectChain(async () => ({ data: [row('season-1', 'league-1', 'A')], error: null }))
    );
    await expect(getCurrentSeason()).resolves.toEqual({ seasonId: 'season-1', leagueId: 'league-1' });
  });

  it('throws the query error', async () => {
    signInAsNewUser();
    client.from.mockReturnValue({
      select: () => selectChain(async () => ({ data: null, error: new Error('db down') })),
    });

    await expect(getCurrentSeason()).rejects.toThrow('db down');
  });

  it('throws when the user is signed out', async () => {
    client.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    fakeSeasonsTable([]);

    await expect(getCurrentSeason()).rejects.toThrow('signed in');
  });
});
