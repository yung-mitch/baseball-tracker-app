import { fmtEra, fmtGb, fmtIp, fmtPct, fmtRate } from '@/lib/stat-format';

it('formats rates with three decimals and no leading zero below 1', () => {
  expect(fmtRate(0.3333)).toBe('.333');
  expect(fmtRate(1)).toBe('1.000');
  expect(fmtRate(1.25)).toBe('1.250');
  expect(fmtRate(0)).toBe('.000');
  expect(fmtRate(null)).toBe('—');
  expect(fmtPct(0.5)).toBe('.500');
});

it('formats ERA and WHIP with two decimals', () => {
  expect(fmtEra(3.456)).toBe('3.46');
  expect(fmtEra(0)).toBe('0.00');
  expect(fmtEra(null)).toBe('—');
});

it('formats innings from outs', () => {
  expect(fmtIp(14)).toBe('4.2');
  expect(fmtIp(0)).toBe('0.0');
  expect(fmtIp(27)).toBe('9.0');
});

it('formats games behind', () => {
  expect(fmtGb(0)).toBe('—');
  expect(fmtGb(1.5)).toBe('1.5');
  expect(fmtGb(2)).toBe('2.0');
  expect(fmtGb(null)).toBe('—');
});
