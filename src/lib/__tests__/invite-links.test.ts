import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { qrPath } from '@/components/QrCode';
import { appWebUrl, inviteCodeFromScan, inviteLinkShareMessage, joinUrl, parseEmailList } from '@/lib/invite-links';
import { redeemErrorMessage, WRONG_EMAIL_INVITE_MESSAGE } from '@/lib/league-onboarding';
import { clearPendingInvite, PENDING_INVITE_KEY, readPendingInvite, savePendingInvite } from '@/lib/pending-invite';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock')
);

describe('parseEmailList', () => {
  it('splits on commas, semicolons, spaces and lines; lower-cases and drops duplicates', () => {
    expect(parseEmailList('Pat@X.io, sam@x.io;\nlee@x.io  pat@x.io')).toEqual({
      emails: ['pat@x.io', 'sam@x.io', 'lee@x.io'],
      invalid: [],
    });
  });

  it('keeps the address from "Name <address>"', () => {
    expect(parseEmailList('Pat Coach <pat@x.io>, Sam <sam@x.io>')).toEqual({
      emails: ['pat@x.io', 'sam@x.io'],
      invalid: [],
    });
  });

  it('returns what is not an address, as typed', () => {
    expect(parseEmailList('pat@x.io, nope, a@b')).toEqual({ emails: ['pat@x.io'], invalid: ['nope', 'a@b'] });
    expect(parseEmailList('   ')).toEqual({ emails: [], invalid: [] });
  });
});

describe('join links', () => {
  const originalOS = Platform.OS;
  const originalEnv = process.env.EXPO_PUBLIC_WEB_URL;
  afterEach(() => {
    Platform.OS = originalOS;
    if (originalEnv === undefined) delete process.env.EXPO_PUBLIC_WEB_URL;
    else process.env.EXPO_PUBLIC_WEB_URL = originalEnv;
  });

  it('uses EXPO_PUBLIC_WEB_URL without a trailing slash', () => {
    process.env.EXPO_PUBLIC_WEB_URL = 'https://mllb.example.com/';
    expect(appWebUrl()).toBe('https://mllb.example.com');
    expect(joinUrl('ABCD2345')).toBe('https://mllb.example.com/join?code=ABCD2345');
  });

  it("falls back to the page's origin on web, and to nothing on native", () => {
    delete process.env.EXPO_PUBLIC_WEB_URL;
    Platform.OS = 'web';
    const original = Object.getOwnPropertyDescriptor(window, 'location');
    Object.defineProperty(window, 'location', { value: { origin: 'https://here.example' }, configurable: true });
    try {
      expect(appWebUrl()).toBe('https://here.example');
    } finally {
      if (original) Object.defineProperty(window, 'location', original);
      else delete (window as { location?: unknown }).location;
    }
    Platform.OS = 'ios';
    expect(appWebUrl()).toBeNull();
    expect(joinUrl('ABCD2345')).toBeNull();
  });

  it('shares the link with the code, or the code alone', () => {
    expect(inviteLinkShareMessage('Sunday League', 'ABCD2345', 'https://x.io/join?code=ABCD2345')).toBe(
      'Join Sunday League on MLLB: https://x.io/join?code=ABCD2345 (or enter code ABCD2345)'
    );
    expect(inviteLinkShareMessage('Sunday League', 'ABCD2345', null)).toBe(
      'Join Sunday League on MLLB with code ABCD2345'
    );
  });
});

describe('inviteCodeFromScan', () => {
  it('reads the code from a join link on any host, or a bare code', () => {
    expect(inviteCodeFromScan('https://mllb.example.com/join?code=abcd2345')).toBe('ABCD2345');
    expect(inviteCodeFromScan('http://localhost:8081/join/?code=ABCD2345&x=1')).toBe('ABCD2345');
    expect(inviteCodeFromScan('  abcd2345 ')).toBe('ABCD2345');
  });

  it('gives null for anything that is not an invite', () => {
    expect(inviteCodeFromScan('https://example.com/menu?code=ABCD2345')).toBeNull();
    expect(inviteCodeFromScan('https://mllb.example.com/join')).toBeNull();
    expect(inviteCodeFromScan('https://mllb.example.com/join?code=<b>')).toBeNull();
    expect(inviteCodeFromScan('WIFI:S:home;T:WPA;P:secret;;')).toBeNull();
    expect(inviteCodeFromScan('hello world')).toBeNull();
  });
});

describe('pending invite', () => {
  beforeEach(() => AsyncStorage.clear());

  it('keeps a normalized code until cleared', async () => {
    await savePendingInvite(' abcd2345 ');
    expect(await AsyncStorage.getItem(PENDING_INVITE_KEY)).toBe('ABCD2345');
    expect(await readPendingInvite()).toBe('ABCD2345');
    await clearPendingInvite();
    expect(await readPendingInvite()).toBeNull();
  });

  it('keeps nothing that is not a code, and ignores a stored value that is not one', async () => {
    await savePendingInvite('<script>');
    expect(await readPendingInvite()).toBeNull();
    await AsyncStorage.setItem(PENDING_INVITE_KEY, 'bad value');
    expect(await readPendingInvite()).toBeNull();
  });

  it('treats storage failures as nothing kept', async () => {
    jest.spyOn(AsyncStorage, 'getItem').mockRejectedValueOnce(new Error('blocked'));
    expect(await readPendingInvite()).toBeNull();
    jest.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('blocked'));
    await expect(savePendingInvite('ABCD2345')).resolves.toBeUndefined();
  });
});

describe('redeemErrorMessage for email invites', () => {
  it('says the invite was for another address', () => {
    expect(redeemErrorMessage({ code: '22023', message: 'this invite is for a different email address' })).toBe(
      WRONG_EMAIL_INVITE_MESSAGE
    );
  });
});

describe('qrPath', () => {
  it('draws a version-sized square with a 4-module quiet zone', () => {
    const { d, size } = qrPath('https://mllb.example.com/join?code=ABCD2345');
    // Version 3 at level M fits this link: 29 modules, plus 8 for the quiet zone.
    expect(size).toBe(37);
    // The top-left finder pattern starts right after the quiet zone.
    expect(d.startsWith('M4 4h1v1h-1z')).toBe(true);
    expect(d).not.toContain('M0 0');
  });
});
