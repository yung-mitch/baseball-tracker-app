import AsyncStorage from '@react-native-async-storage/async-storage';

import { loadTeamPick, saveTeamPick } from '@/lib/team-pick';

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
