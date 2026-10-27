import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { useLiveGame } from '@/hooks/use-live-game';
import { supabase } from '@/lib/supabase';

const mockChannel = { on: jest.fn(), subscribe: jest.fn() };
jest.mock('@/lib/league-context', () => ({ useLeague: () => ({ activeLeague: { id: 'L1' } }) }));
jest.mock('@/lib/supabase', () => ({
  supabase: { channel: jest.fn(), removeChannel: jest.fn() },
}));

function Probe({ enabled }: { enabled: boolean }) {
  useLiveGame('g1', enabled);
  return null;
}

function setup() {
  const client = new QueryClient();
  const invalidate = jest.spyOn(client, 'invalidateQueries');
  const wrap = (enabled: boolean): ReactElement => (
    <QueryClientProvider client={client}>
      <Probe enabled={enabled} />
    </QueryClientProvider>
  );
  return { invalidate, wrap };
}

it('gives two hooks for one game distinct topics; unmounting one removes only its channel', async () => {
  const topics = new Map<string, { on: jest.Mock; subscribe: jest.Mock }>();
  (supabase.channel as jest.Mock).mockImplementation((topic: string) => {
    // Like realtime-js: a repeated topic returns the existing channel.
    if (!topics.has(topic)) {
      const ch = { on: jest.fn(), subscribe: jest.fn() };
      ch.on.mockReturnValue(ch);
      ch.subscribe.mockReturnValue(ch);
      topics.set(topic, ch);
    }
    return topics.get(topic);
  });
  (supabase.removeChannel as jest.Mock).mockResolvedValue('ok');
  const client = new QueryClient();
  const tree = (a: boolean, b: boolean) => (
    <QueryClientProvider client={client}>
      <Probe enabled={a} />
      <Probe enabled={b} />
    </QueryClientProvider>
  );
  const view = await render(tree(true, true));
  expect(topics.size).toBe(2);
  const [first, second] = [...topics.values()];
  expect(first.on).toHaveBeenCalledTimes(1);
  expect(second.on).toHaveBeenCalledTimes(1);

  await view.rerender(tree(true, false));
  expect(supabase.removeChannel).toHaveBeenCalledTimes(1);
  expect(supabase.removeChannel).toHaveBeenCalledWith(second);
});

beforeEach(() => {
  jest.clearAllMocks();
  mockChannel.on.mockReturnValue(mockChannel);
  mockChannel.subscribe.mockReturnValue(mockChannel);
  (supabase.channel as jest.Mock).mockReturnValue(mockChannel);
  (supabase.removeChannel as jest.Mock).mockResolvedValue('ok');
});

describe('useLiveGame', () => {
  it('invalidates the game queries on an event; unmount removes the channel', async () => {
    const { invalidate, wrap } = setup();
    const view = await render(wrap(true));

    expect(supabase.channel).toHaveBeenCalledWith(expect.stringMatching(/^game:g1:.+/));
    expect(mockChannel.on).toHaveBeenCalledWith(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'game_events', filter: 'game_id=eq.g1' },
      expect.any(Function)
    );
    expect(mockChannel.subscribe).toHaveBeenCalled();

    const onMessage = mockChannel.on.mock.calls[0][2] as () => void;
    onMessage();
    const keys = invalidate.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey);
    expect(keys).toEqual([
      ['game-state', 'g1'],
      ['box-score', 'g1'],
      ['play-by-play', 'g1'],
      ['game-totals'],
    ]);

    await view.unmount();
    expect(supabase.removeChannel).toHaveBeenCalledWith(mockChannel);
  });

  it('on a game_end event also refreshes the games list, standings and stats', async () => {
    const { invalidate, wrap } = setup();
    await render(wrap(true));
    const onMessage = mockChannel.on.mock.calls[0][2] as (p: unknown) => void;

    onMessage({ new: { event_type: 'pitch' } });
    let keys = invalidate.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey);
    expect(keys).not.toContainEqual(['standings', 'L1']);
    expect(keys).not.toContainEqual(['games']);

    invalidate.mockClear();
    onMessage({ new: { event_type: 'game_end' } });
    keys = invalidate.mock.calls.map((c) => (c[0] as { queryKey: unknown }).queryKey);
    expect(keys).toEqual(
      expect.arrayContaining([['games'], ['game-totals'], ['standings', 'L1'], ['season-batting', 'L1']])
    );
  });

  it('uses a new topic on every effect run, even while the old channel is still leaving', async () => {
    (supabase.removeChannel as jest.Mock).mockReturnValue(new Promise(() => {}));
    const { wrap } = setup();
    const view = await render(wrap(true));
    await view.rerender(wrap(false));
    await view.rerender(wrap(true));

    const topics = (supabase.channel as jest.Mock).mock.calls.map((c) => c[0] as string);
    expect(topics).toHaveLength(2);
    expect(topics[0]).not.toBe(topics[1]);
  });

  it('opens no channel when disabled, and removes it when it becomes disabled', async () => {
    const { wrap } = setup();
    const view = await render(wrap(false));
    expect(supabase.channel).not.toHaveBeenCalled();

    await view.rerender(wrap(true));
    expect(supabase.channel).toHaveBeenCalledTimes(1);
    await view.rerender(wrap(false));
    expect(supabase.removeChannel).toHaveBeenCalledWith(mockChannel);
  });
});
