import AsyncStorage from '@react-native-async-storage/async-storage';

import { loadTeamPick, matchTeamByName, saveTeamPick, sideIsNameOnly, sideLabel } from '@/lib/team-pick';

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

it('returns null when nothing is stored', async () => {
  expect(await loadTeamPick('L')).toBeNull();
});

it('remembers a pick per league', async () => {
  await saveTeamPick('L', 't1');
  await saveTeamPick('M', 't2');
  expect(await loadTeamPick('L')).toBe('t1');
  expect(await loadTeamPick('M')).toBe('t2');
});

it('reads as none when storage throws', async () => {
  jest.spyOn(AsyncStorage, 'getItem').mockRejectedValue(new Error('denied'));
  expect(await loadTeamPick('L')).toBeNull();
});

it('does not throw when saving fails', async () => {
  jest.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('full'));
  await expect(saveTeamPick('L', 't1')).resolves.toBeUndefined();
});

describe('matchTeamByName', () => {
  const teams = [
    { id: 't1', name: 'Tigers' },
    { id: 't2', name: 'Bears' },
  ];

  it('matches a typed name to an existing team, ignoring case and surrounding space', () => {
    expect(matchTeamByName(teams, 'tigers')?.id).toBe('t1');
    expect(matchTeamByName(teams, '  BEARS ')?.id).toBe('t2');
  });

  it('matches nothing for a new or empty name', () => {
    expect(matchTeamByName(teams, 'Hawks')).toBeNull();
    expect(matchTeamByName(teams, '   ')).toBeNull();
  });
});

describe('side helpers', () => {
  const teams = [
    { id: 'r', name: 'Rockets', kind: 'rostered' as const },
    { id: 'n', name: 'Tigers', kind: 'name_only' as const },
  ];

  it('treats a typed name and a name-only team as name-only', () => {
    expect(sideIsNameOnly({ teamId: null, name: 'Hawks' }, teams)).toBe(true);
    expect(sideIsNameOnly({ teamId: 'n', name: '' }, teams)).toBe(true);
    expect(sideIsNameOnly({ teamId: 'r', name: '' }, teams)).toBe(false);
  });

  it('labels a side with the team name or the trimmed typed name', () => {
    expect(sideLabel({ teamId: 'r', name: '' }, teams)).toBe('Rockets');
    expect(sideLabel({ teamId: null, name: ' Hawks ' }, teams)).toBe('Hawks');
    expect(sideLabel({ teamId: null, name: '' }, teams)).toBeNull();
  });
});
