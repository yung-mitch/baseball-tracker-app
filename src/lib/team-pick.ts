import AsyncStorage from '@react-native-async-storage/async-storage';

/** The per-device "which of my teams Home shows" convenience. Storage can fail; the screen works without it. */
const key = (leagueId: string) => `home-team:${leagueId}`;

/** The team id remembered for this league on this device, or null (none stored, or storage failed). */
export async function loadTeamPick(leagueId: string): Promise<string | null> {
  try {
    return (await AsyncStorage.getItem(key(leagueId))) || null;
  } catch {
    return null;
  }
}

/** Remembers `teamId` for this league on this device. A storage failure is swallowed. */
export async function saveTeamPick(leagueId: string, teamId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(key(leagueId), teamId);
  } catch {
    // Not remembering the pick costs nothing but a tap next time.
  }
}
