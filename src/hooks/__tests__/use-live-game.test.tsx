import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { useLiveGame } from '@/hooks/use-live-game';
import { supabase } from '@/lib/supabase';

const mockChannel = { on: jest.fn(), subscribe: jest.fn() };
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

beforeEach(() => {
  jest.clearAllMocks();
  mockChannel.on.mockReturnValue(mockChannel);
  mockChannel.subscribe.mockReturnValue(mockChannel);
  (supabase.channel as jest.Mock).mockReturnValue(mockChannel);
});

describe('useLiveGame', () => {
  it('invalidates the game queries on an event; unmount removes the channel', async () => {
    const { invalidate, wrap } = setup();
    const view = await render(wrap(true));

    expect(supabase.channel).toHaveBeenCalledWith('game:g1');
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
    ]);

    await view.unmount();
    expect(supabase.removeChannel).toHaveBeenCalledWith(mockChannel);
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
