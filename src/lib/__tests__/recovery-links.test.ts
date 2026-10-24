import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  HANDLED_LINK_TTL_MS,
  HANDLED_RECOVERY_LINKS_KEY,
  MAX_HANDLED_LINKS,
  markRecoveryLinkHandled,
  pruneHandledLinks,
  recoveryLinkFingerprint,
  wasRecoveryLinkHandled,
} from '@/lib/recovery-links';

// AsyncStorage is the in-memory mock from jest.setup.js.
const URL_A =
  'baseballscoringapp://reset-password#access_token=secret.access&refresh_token=secretrefresh&type=recovery';
const URL_B = URL_A.replace('secretrefresh', 'otherrefresh');
const NOW = 1_800_000_000_000;

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.restoreAllMocks();
});

describe('recoveryLinkFingerprint', () => {
  it('is stable for the same link and differs between links', () => {
    expect(recoveryLinkFingerprint(URL_A)).toBe(recoveryLinkFingerprint(URL_A));
    expect(recoveryLinkFingerprint(URL_A)).not.toBe(recoveryLinkFingerprint(URL_B));
  });

  it('is a short hex string that contains nothing from the link', () => {
    const f = recoveryLinkFingerprint(URL_A);
    expect(f).toMatch(/^[0-9a-f]{1,14}$/);
    expect(f).not.toContain('secret');
  });
});

describe('pruneHandledLinks', () => {
  it('drops expired, future-dated and malformed entries', () => {
    expect(
      pruneHandledLinks(
        [
          { f: 'keep', t: NOW - 1000 },
          { f: 'old', t: NOW - HANDLED_LINK_TTL_MS },
          { f: 'future', t: NOW + 1000 },
          { f: 1, t: NOW },
          null,
          'x',
        ],
        NOW
      )
    ).toEqual([{ f: 'keep', t: NOW - 1000 }]);
  });

  it('keeps only the newest entries', () => {
    const many = Array.from({ length: MAX_HANDLED_LINKS + 5 }, (_, i) => ({ f: `f${i}`, t: NOW - i }));
    const kept = pruneHandledLinks(many, NOW);
    expect(kept).toHaveLength(MAX_HANDLED_LINKS);
    expect(kept[0].f).toBe('f0');
  });

  it('reads anything but an array as empty', () => {
    expect(pruneHandledLinks({ f: 'x' }, NOW)).toEqual([]);
    expect(pruneHandledLinks(null, NOW)).toEqual([]);
  });
});

describe('handled-link memory', () => {
  it('remembers a handled link across reads (a cold start), and only that link', async () => {
    const a = recoveryLinkFingerprint(URL_A);
    expect(await wasRecoveryLinkHandled(a, NOW)).toBe(false);

    await markRecoveryLinkHandled(a, NOW);

    expect(await wasRecoveryLinkHandled(a, NOW + 1000)).toBe(true);
    expect(await wasRecoveryLinkHandled(recoveryLinkFingerprint(URL_B), NOW + 1000)).toBe(false);
  });

  it('stores fingerprints only, never the tokens', async () => {
    await markRecoveryLinkHandled(recoveryLinkFingerprint(URL_A), NOW);
    const raw = (await AsyncStorage.getItem(HANDLED_RECOVERY_LINKS_KEY)) ?? '';
    expect(raw).not.toContain('secret');
    expect(JSON.parse(raw)).toEqual([{ f: recoveryLinkFingerprint(URL_A), t: NOW }]);
  });

  it('forgets a link once it expires', async () => {
    const a = recoveryLinkFingerprint(URL_A);
    await markRecoveryLinkHandled(a, NOW);
    expect(await wasRecoveryLinkHandled(a, NOW + HANDLED_LINK_TTL_MS)).toBe(false);
  });

  it('stays bounded', async () => {
    for (let i = 0; i < MAX_HANDLED_LINKS + 3; i++) {
      await markRecoveryLinkHandled(`f${i}`, NOW + i);
    }
    const stored = JSON.parse((await AsyncStorage.getItem(HANDLED_RECOVERY_LINKS_KEY)) ?? '[]');
    expect(stored).toHaveLength(MAX_HANDLED_LINKS);
    expect(await wasRecoveryLinkHandled('f0', NOW + 100)).toBe(false);
    expect(await wasRecoveryLinkHandled(`f${MAX_HANDLED_LINKS + 2}`, NOW + 100)).toBe(true);
  });

  it('survives unreadable or failing storage', async () => {
    await AsyncStorage.setItem(HANDLED_RECOVERY_LINKS_KEY, '{not json');
    expect(await wasRecoveryLinkHandled('x', NOW)).toBe(false);

    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('disk full'));
    await expect(markRecoveryLinkHandled('x', NOW)).resolves.toBeUndefined();
  });
});
