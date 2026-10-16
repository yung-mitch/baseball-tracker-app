import { getOrCreateDefaultSeason } from '@/lib/season';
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

type SeasonRow = { id: string };

type SelectChain = {
  eq: jest.Mock;
  is: jest.Mock;
  order: jest.Mock;
  limit: jest.Mock;
};

/** A select chain whose filter/order calls return itself and whose `limit` resolves. */
function selectChain(limit: () => Promise<unknown>): SelectChain {
  const chain: SelectChain = {
    eq: jest.fn(() => chain),
    is: jest.fn(() => chain),
    order: jest.fn(() => chain),
    limit: jest.fn(limit),
  };
  return chain;
}

/**
 * Minimal in-memory stand-in for the `seasons` table. `select` chains resolve at
 * `.limit()`; `insert` resolves with `{ error }`.
 */
function fakeSeasonsTable(initial: SeasonRow[] = []) {
  const rows = [...initial];
  const insert = jest.fn(
    async (row: SeasonRow & { name: string; owner_id: string }): Promise<{ error: unknown }> => {
      rows.push({ id: row.id });
      return { error: null };
    }
  );
  const select = jest.fn(() =>
    selectChain(async () => ({ data: rows.slice(0, 1), error: null }))
  );
  client.from.mockReturnValue({ select, insert });
  return { rows, insert, select };
}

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

describe('getOrCreateDefaultSeason', () => {
  it('creates the Default season when none exists', async () => {
    const userId = signInAsNewUser();
    const table = fakeSeasonsTable();

    const id = await getOrCreateDefaultSeason();

    expect(table.insert).toHaveBeenCalledTimes(1);
    expect(table.insert).toHaveBeenCalledWith(
      expect.objectContaining({ id, name: 'Default season', owner_id: userId })
    );
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('reuses the season on the second call', async () => {
    signInAsNewUser();
    const table = fakeSeasonsTable();

    const first = await getOrCreateDefaultSeason();
    const second = await getOrCreateDefaultSeason();

    expect(second).toBe(first);
    expect(table.insert).toHaveBeenCalledTimes(1);
  });

  it('returns an existing season without inserting', async () => {
    signInAsNewUser();
    const table = fakeSeasonsTable([{ id: 'existing-season' }]);

    await expect(getOrCreateDefaultSeason()).resolves.toBe('existing-season');
    expect(table.insert).not.toHaveBeenCalled();
  });

  it('makes exactly one insert for two concurrent calls', async () => {
    signInAsNewUser();
    const table = fakeSeasonsTable();

    const [a, b] = await Promise.all([getOrCreateDefaultSeason(), getOrCreateDefaultSeason()]);

    expect(a).toBe(b);
    expect(table.insert).toHaveBeenCalledTimes(1);
  });

  it('re-selects after an insert conflict instead of failing', async () => {
    signInAsNewUser();
    const table = fakeSeasonsTable();
    let selects = 0;
    // Empty on the first read, then another device's season shows up.
    table.select.mockImplementation(() =>
      selectChain(async () => ({
        data: selects++ === 0 ? [] : [{ id: 'raced-season' }],
        error: null,
      }))
    );
    table.insert.mockResolvedValue({ error: { code: '23505', message: 'duplicate key' } });

    await expect(getOrCreateDefaultSeason()).resolves.toBe('raced-season');
  });

  it('throws when the user is signed out', async () => {
    client.auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    fakeSeasonsTable();

    await expect(getOrCreateDefaultSeason()).rejects.toThrow('signed in');
  });
});
