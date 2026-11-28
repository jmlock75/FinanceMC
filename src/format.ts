export function money(v: number, compact = true): string {
  if (!Number.isFinite(v)) return '–';
  const sign = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (!compact) return `${sign}$${Math.round(a).toLocaleString('en-US')}`;
  if (a >= 1e9) return `${sign}$${(a / 1e9).toFixed(1)}B`;
  // One decimal below $100M ("$10.6M"), dropping a trailing ".0" so axis ticks read "$20M".
  if (a >= 1e6) return `${sign}$${a >= 1e8 ? Math.round(a / 1e6) : Math.round(a / 1e5) / 10}M`;
  if (a >= 1e3) return `${sign}$${Math.round(a / 1e3)}k`;
  return `${sign}$${Math.round(a)}`;
}

export function percent(v: number, digits = 0): string {
  if (!Number.isFinite(v)) return '–';
  return `${(v * 100).toFixed(digits)}%`;
}

/** A "nice" step (1, 2, 2.5, 5 x 10^n) giving roughly `targetBins` bins up to `max`. */
export function niceStep(max: number, targetBins: number): number {
  const raw = Math.max(max / targetBins, 1);
  const pow = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5]) if (raw <= m * pow) return m * pow;
  return 10 * pow;
}

/** "95%" for a 5% risk limit; one decimal only when needed (97.5%). */
export function lastsShare(risk: number): string {
  const v = (1 - risk) * 100;
  return `${Math.abs(v - Math.round(v)) < 1e-6 ? Math.round(v) : v.toFixed(1)}%`;
}
