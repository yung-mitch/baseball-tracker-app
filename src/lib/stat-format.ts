/** The one place stat numbers are formatted (D-59). A missing value shows as an em dash. */
const NONE = '—';

const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);

/** AVG, OBP, SLG, OPS, PCT: three decimals, no leading zero below 1 (`.333`, `1.000`). */
export function fmtRate(n: number | null | undefined): string {
  if (!finite(n)) return NONE;
  const text = n.toFixed(3);
  return n < 1 && n >= 0 ? text.replace(/^0/, '') : text;
}

/** ERA and WHIP: two decimals. */
export function fmtEra(n: number | null | undefined): string {
  return finite(n) ? n.toFixed(2) : NONE;
}

/** Innings pitched from outs recorded: `outs div 3`, a dot, `outs mod 3` (14 outs is `4.2`). */
export function fmtIp(outs: number | null | undefined): string {
  if (!finite(outs)) return NONE;
  const whole = Math.max(0, Math.floor(outs));
  return `${Math.floor(whole / 3)}.${whole % 3}`;
}

/** Winning percentage, shaped like a batting average. */
export const fmtPct = fmtRate;

/** Games behind: an em dash for the leader (0), otherwise one decimal (`1.5`). */
export function fmtGb(n: number | null | undefined): string {
  if (!finite(n) || n === 0) return NONE;
  return n.toFixed(1);
}
