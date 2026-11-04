import { displayPlayerName } from '@/lib/light-roster';

const none = { firstName: null, lastName: null, jersey: null, placeholderSlot: null };

describe('displayPlayerName', () => {
  it('reads a batting placeholder as "Batter n"', () => {
    expect(
      displayPlayerName({ ...none, firstName: 'Batter', lastName: '3', placeholderSlot: 3 })
    ).toBe('Batter 3');
  });

  it('reads the pitcher placeholder as "Pitcher"', () => {
    expect(
      displayPlayerName({ ...none, firstName: 'Pitcher', lastName: '0', placeholderSlot: 0 })
    ).toBe('Pitcher');
  });

  it('shows a jersey alone as "#7"', () => {
    expect(displayPlayerName({ ...none, jersey: '7' })).toBe('#7');
  });

  it('shows a name with a jersey as "Jake #7"', () => {
    expect(displayPlayerName({ ...none, firstName: 'Jake', jersey: '7' })).toBe('Jake #7');
  });

  it('shows both name parts, with or without a jersey', () => {
    expect(displayPlayerName({ ...none, firstName: 'Jake', lastName: 'Nolan' })).toBe('Jake Nolan');
    expect(displayPlayerName({ ...none, firstName: 'Jake', lastName: 'Nolan', jersey: '7' })).toBe(
      'Jake Nolan #7'
    );
  });

  it('falls back to "Unnamed player" with nothing at all', () => {
    expect(displayPlayerName(none)).toBe('Unnamed player');
  });

  it('uses the placeholder slot, not the name text, to spot a placeholder', () => {
    expect(displayPlayerName({ ...none, firstName: 'Batter', lastName: 'Ruth' })).toBe('Batter Ruth');
  });
});
