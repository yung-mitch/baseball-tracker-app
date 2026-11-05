import { goBackOr, goToPitch, hasStackHistory, parentOf } from '../nav';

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
    ['/new-game/confirm', '/games'],
    ['/league/join', '/home'],
    ['/games/schedule-game', '/games'],
    ['/new-game/teams', '/games'],
    ['/new-game/lineup-away', '/games'],
    ['/games', '/home'],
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

describe('goToPitch', () => {
  const stack = (...names: string[]) => ({
    getState: () => ({ index: names.length - 1, routes: names.map((name) => ({ name })) }),
  });

  it('pops to the pitch screen below', () => {
    const router = { dismissTo: jest.fn(), replace: jest.fn() };
    goToPitch(router, stack('index', 'pitch', 'in-play'), 'g1');
    expect(router.dismissTo).toHaveBeenCalledWith('/game/g1/pitch');
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('replaces the screen with the pitch screen when none is below', () => {
    const router = { dismissTo: jest.fn(), replace: jest.fn() };
    goToPitch(router, stack('in-play'), 'g1');
    expect(router.replace).toHaveBeenCalledWith('/game/g1/pitch');
    expect(router.dismissTo).not.toHaveBeenCalled();
  });
});

describe('hasStackHistory', () => {
  type Nav = { getState: () => { type: string; index: number }; getParent: () => Nav | undefined };
  const nav = (type: string, index: number, parent?: Nav): Nav => ({
    getState: () => ({ type, index }),
    getParent: () => parent,
  });

  it('is true when the screen has one below it in its stack', () => {
    expect(hasStackHistory(nav('stack', 1, nav('tab', 0)))).toBe(true);
  });
  it('is false for the first screen of a tab stack, whatever the tabs hold', () => {
    expect(hasStackHistory(nav('stack', 0, nav('tab', 2, nav('stack', 1))))).toBe(false);
  });
  it('counts a stack that contains this one (a modal over the tabs)', () => {
    expect(hasStackHistory(nav('stack', 0, nav('stack', 1)))).toBe(true);
    expect(hasStackHistory(nav('stack', 0, nav('stack', 0)))).toBe(false);
  });
});
