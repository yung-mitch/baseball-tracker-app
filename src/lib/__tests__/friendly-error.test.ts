import { FriendlyError, friendlyLoadError } from '@/lib/friendly-error';

describe('friendlyLoadError', () => {
  it('shows a FriendlyError as it is', () => {
    expect(friendlyLoadError(new FriendlyError('Plain words.'), 'Fallback.')).toBe('Plain words.');
  });

  it('gives any other error, and no error, the fallback instead of its own text', () => {
    expect(friendlyLoadError(new Error('Invalid game state: missing "version".'), 'Fallback.')).toBe('Fallback.');
    expect(friendlyLoadError({ code: '42P01', message: 'relation does not exist' }, 'Fallback.')).toBe('Fallback.');
    expect(friendlyLoadError('boom', 'Fallback.')).toBe('Fallback.');
    expect(friendlyLoadError(null, 'Fallback.')).toBe('Fallback.');
    expect(friendlyLoadError(undefined, 'Fallback.')).toBe('Fallback.');
  });

  it('gives an empty FriendlyError the fallback', () => {
    expect(friendlyLoadError(new FriendlyError(''), 'Fallback.')).toBe('Fallback.');
  });
});
