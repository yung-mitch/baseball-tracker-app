import { LEADER_CATEGORIES, topLeaders } from '@/lib/leaders';

const cat = (id: string) => LEADER_CATEGORIES.find((c) => c.id === id)!;

it('ranks ERA ascending and excludes unqualified pitchers', () => {
  const rows = [
    { name: 'A', qualified: true, era: 3.5 },
    { name: 'B', qualified: false, era: 0.5 },
    { name: 'C', qualified: true, era: 2.1 },
  ];
  expect(topLeaders(rows, cat('era')).map((r) => r.name)).toEqual(['C', 'A']);
});

it('breaks ties by name', () => {
  const rows = [
    { name: 'Zed', qualified: true, hr: 4 },
    { name: 'Amy', qualified: false, hr: 4 },
    { name: 'Bob', qualified: true, hr: 9 },
  ];
  expect(topLeaders(rows, cat('hr')).map((r) => r.name)).toEqual(['Bob', 'Amy', 'Zed']);
});

it('drops null values and honours the limit', () => {
  const rows = [
    { name: 'A', qualified: true, avg: null },
    { name: 'B', qualified: true, avg: 0.3 },
    { name: 'C', qualified: true, avg: 0.4 },
  ];
  expect(topLeaders(rows, cat('avg')).map((r) => r.name)).toEqual(['C', 'B']);
  expect(topLeaders(rows, cat('avg'), 1)).toHaveLength(1);
});

it('leaves out rows at 0 in the counting categories, but not in the rate ones', () => {
  const rows = [
    { name: 'A', qualified: true, hr: 0, era: 0 },
    { name: 'B', qualified: true, hr: 2, era: 1.5 },
  ];
  expect(topLeaders(rows, cat('hr')).map((r) => r.name)).toEqual(['B']);
  expect(topLeaders(rows, cat('era')).map((r) => r.name)).toEqual(['A', 'B']);
});
