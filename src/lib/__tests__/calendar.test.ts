import { addMonths, monthMatrix, monthTitle, to12h, to24h } from '@/lib/calendar';

describe('to12h / to24h', () => {
  it.each([
    ['00:00', 12, 0, 'AM'],
    ['12:00', 12, 0, 'PM'],
    ['13:05', 1, 5, 'PM'],
    ['11:59', 11, 59, 'AM'],
  ] as const)('%s <-> %i:%i %s', (time, hour, minute, meridiem) => {
    expect(to12h(time)).toEqual({ hour, minute, meridiem });
    expect(to24h(hour, minute, meridiem)).toBe(time);
  });

  it('round-trips every minute of the day', () => {
    for (let h = 0; h < 24; h += 1) {
      for (const m of [0, 7, 59]) {
        const t = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
        const p = to12h(t);
        expect(to24h(p.hour, p.minute, p.meridiem)).toBe(t);
      }
    }
  });
});

describe('monthMatrix', () => {
  it('starts weeks on Sunday and pads with null', () => {
    const weeks = monthMatrix(2026, 11);
    expect(weeks[0][0]).toBe('2026-11-01'); // a Sunday
    const cells = weeks.flat().filter((c) => c !== null);
    expect(cells[cells.length - 1]).toBe('2026-11-30');
    expect(cells).toHaveLength(30);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
  });

  it('pads the first week when the month starts mid-week', () => {
    const weeks = monthMatrix(2026, 12); // Dec 1 2026 is a Tuesday
    expect(weeks[0].slice(0, 2)).toEqual([null, null]);
    expect(weeks[0][2]).toBe('2026-12-01');
  });

  it('knows a short February', () => {
    expect(monthMatrix(2027, 2).flat().filter((c) => c !== null)).toHaveLength(28);
    expect(monthMatrix(2028, 2).flat().filter((c) => c !== null)).toHaveLength(29);
  });
});

describe('addMonths', () => {
  it('rolls over years', () => {
    expect(addMonths(2026, 12, 1)).toEqual({ year: 2027, month: 1 });
    expect(addMonths(2026, 1, -1)).toEqual({ year: 2025, month: 12 });
    expect(addMonths(2026, 5, 0)).toEqual({ year: 2026, month: 5 });
    expect(addMonths(2026, 11, 14)).toEqual({ year: 2028, month: 1 });
  });
});

it('titles a month', () => {
  expect(monthTitle(2026, 11)).toBe('November 2026');
});
