import {
  addMonths,
  gameDay,
  gamesByDay,
  initialCalendarMonth,
  monthMatrix,
  monthTitle,
  quarterHourTimes,
  to12h,
  to24h,
} from '@/lib/calendar';

describe('quarterHourTimes (D-151)', () => {
  it('lists every quarter hour of the day in order', () => {
    const times = quarterHourTimes();
    expect(times).toHaveLength(96);
    expect(times.slice(0, 3)).toEqual(['00:00', '00:15', '00:30']);
    expect(times[times.length - 1]).toBe('23:45');
  });

  it("keeps an existing game's time off the quarter hour in its place", () => {
    const times = quarterHourTimes('19:10');
    expect(times).toHaveLength(97);
    expect(times.slice(times.indexOf('19:00'), times.indexOf('19:00') + 3)).toEqual(['19:00', '19:10', '19:15']);
    expect(quarterHourTimes('19:15')).toHaveLength(96);
    expect(quarterHourTimes('')).toHaveLength(96);
  });
});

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

describe('gameDay', () => {
  it("uses the scheduled time's date in the league zone", () => {
    expect(gameDay({ scheduledAt: '2026-11-06T03:00:00Z', createdAt: '2026-01-01T12:00:00Z' }, 'America/Chicago')).toBe(
      '2026-11-05'
    );
  });

  it('falls back to the creation time with no schedule', () => {
    expect(gameDay({ scheduledAt: null, createdAt: '2026-01-02T03:00:00Z' }, 'America/Chicago')).toBe('2026-01-01');
  });
});

describe('gamesByDay', () => {
  it('groups by local day, each day in time order', () => {
    const a = { id: 'a', scheduledAt: '2026-11-05T20:00:00Z', createdAt: '2026-01-01T00:00:00Z' };
    const b = { id: 'b', scheduledAt: '2026-11-05T15:00:00Z', createdAt: '2026-01-01T00:00:00Z' };
    const c = { id: 'c', scheduledAt: '2026-11-07T15:00:00Z', createdAt: '2026-01-01T00:00:00Z' };
    const days = gamesByDay([a, c, b], 'America/Chicago', gameDay);
    expect([...days.keys()]).toEqual(['2026-11-05', '2026-11-07']);
    expect(days.get('2026-11-05')?.map((g) => g.id)).toEqual(['b', 'a']);
  });

  it('skips games the day function places nowhere', () => {
    const g = { scheduledAt: null, createdAt: '2026-01-01T00:00:00Z' };
    expect(gamesByDay([g], 'UTC', () => null).size).toBe(0);
  });
});

describe('initialCalendarMonth', () => {
  it("opens on today's month", () => {
    expect(initialCalendarMonth('2026-11-05', ['2026-10-01', '2026-12-01'])).toEqual({ year: 2026, month: 11 });
    expect(initialCalendarMonth('2026-11-05', [])).toEqual({ year: 2026, month: 11 });
  });

  it("opens on the first game day's month when every game day is after today", () => {
    expect(initialCalendarMonth('2026-11-05', ['2027-03-01', '2027-02-10'])).toEqual({ year: 2027, month: 2 });
    expect(initialCalendarMonth('2026-11-05', ['2027-03-01'])).toEqual({ year: 2027, month: 3 });
  });

  it("opens on the last game day's month when every game day is before today (a past season)", () => {
    expect(initialCalendarMonth('2026-11-05', ['2026-04-02', '2026-09-20', '2026-06-10'])).toEqual({ year: 2026, month: 9 });
    expect(initialCalendarMonth('2026-11-05', ['2025-08-01'])).toEqual({ year: 2025, month: 8 });
  });

  it("stays on today's month when a game day is today", () => {
    expect(initialCalendarMonth('2026-11-05', ['2026-04-02', '2026-11-05'])).toEqual({ year: 2026, month: 11 });
  });
});
