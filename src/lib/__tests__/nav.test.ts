import { goBackOr, parentOf } from '../nav';

describe('parentOf', () => {
  it.each([
    ['/stats/player/x', '/stats'],
    ['/stats/team/x', '/stats'],
    ['/stats/pitchers', '/stats'],
    ['/stats/pitchers?teamId=t1', '/stats'],
    ['/game/x/pitch', '/game/x'],
    ['/game/x/box-score', '/game/x'],
    ['/game/x', '/home'],
    ['/rosters/team/x', '/rosters'],
    ['/rosters/team/x/edit', '/rosters'],
    ['/rosters/players', '/rosters'],
    ['/settings/members', '/settings'],
    ['/new-game/confirm', '/home'],
    ['/league/join', '/home'],
    ['/stats', '/home'],
    ['/', '/home'],
  ])('%s -> %s', (path, parent) => {
    expect(parentOf(path)).toBe(parent);
  });
});

describe('goBackOr', () => {
  it('goes back when there is history', () => {
    const router = { canGoBack: () => true, back: jest.fn(), replace: jest.fn() };
    goBackOr(router, '/stats');
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('replaces with the parent when there is no history', () => {
    const router = { canGoBack: () => false, back: jest.fn(), replace: jest.fn() };
    goBackOr(router, '/stats');
    expect(router.replace).toHaveBeenCalledWith('/stats');
    expect(router.back).not.toHaveBeenCalled();
  });
});
