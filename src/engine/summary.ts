/** Turns raw per-run results into percentile bands and headline metrics (SPEC §7). */
import { CATASTROPHE_TYPES, type CatastropheType, type SimulationResult } from './types';

export const BAND_PERCENTILES = [0.1, 0.25, 0.5, 0.75, 0.9] as const;

/** Percentile of an already-sorted array, with linear interpolation. NaNs must be removed first. */
export function percentileSorted(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return NaN;
  const pos = q * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function percentile(values: ArrayLike<number>, q: number): number {
  const sorted = Float64Array.from(values).filter((v) => !Number.isNaN(v)).sort();
  return percentileSorted(sorted, q);
}

/**
 * Percentile bands for a row-major (runs x width) matrix.
 * Returns bands[p][col] for each percentile in `qs`.
 */
export function bands(matrix: Float64Array, runs: number, width: number, qs: readonly number[] = BAND_PERCENTILES): number[][] {
  const out = qs.map(() => new Array<number>(width));
  const col = new Float64Array(runs);
  for (let c = 0; c < width; c++) {
    for (let r = 0; r < runs; r++) col[r] = matrix[r * width + c];
    col.sort();
    qs.forEach((q, i) => (out[i][c] = percentileSorted(col, q)));
  }
  return out;
}

export interface CatastropheStat {
  type: CatastropheType;
  /** Share of runs where this event happened at least once. */
  shareOfRuns: number;
}

export interface SummaryMetrics {
  /** Share of runs that never ran out of money before the plan-to age. */
  successRate: number;
  medianSustainableIncome: number;
  /** 95% sustainable income: the 5th percentile, so spending it lasts in 95% of runs. */
  safeIncome: number;
  /** Share of runs with sustainable income below the target. */
  shortfallProbability: number;
  medianBalanceAtRetirement: number;
  medianEndingBalance: number;
  p10EndingBalance: number;
  /** The same three balances in nominal dollars (the actual amount in that year). */
  medianBalanceAtRetirementNominal: number;
  medianEndingBalanceNominal: number;
  p10EndingBalanceNominal: number;
  medianMaxDrawdown: number;
  catastrophes: CatastropheStat[];
  /** Median sustainable income in runs with no catastrophe vs at least one. */
  medianIncomeNoCatastrophe: number;
  medianIncomeWithCatastrophe: number;
}

/** Share of runs allowed to fall short for the "95% sustainable income" figure. */
export const SAFE_RISK = 0.05;

export function summarize(r: SimulationResult, targetIncome: number, risk = SAFE_RISK): SummaryMetrics {
  const width = r.years + 1;
  const ending = new Float64Array(r.runs);
  const endingNominal = new Float64Array(r.runs);
  for (let i = 0; i < r.runs; i++) {
    ending[i] = r.balanceReal[i * width + r.years];
    endingNominal[i] = r.balanceNominal[i * width + r.years];
  }

  let successes = 0;
  let below = 0;
  const withCat: number[] = [];
  const noCat: number[] = [];
  const catCounts = new Array(CATASTROPHE_TYPES.length).fill(0);
  for (let i = 0; i < r.runs; i++) {
    if (Number.isNaN(r.depletionAge[i])) successes++;
    if (r.sustainableIncome[i] < targetIncome) below++;
    const mask = r.catastropheMask[i];
    (mask ? withCat : noCat).push(r.sustainableIncome[i]);
    for (let k = 0; k < CATASTROPHE_TYPES.length; k++) if (mask & (1 << k)) catCounts[k]++;
  }

  return {
    successRate: successes / r.runs,
    medianSustainableIncome: percentile(r.sustainableIncome, 0.5),
    safeIncome: percentile(r.sustainableIncome, risk),
    shortfallProbability: below / r.runs,
    medianBalanceAtRetirement: percentile(r.balanceAtRetirementReal, 0.5),
    medianEndingBalance: percentile(ending, 0.5),
    p10EndingBalance: percentile(ending, 0.1),
    medianBalanceAtRetirementNominal: percentile(r.balanceAtRetirementNominal, 0.5),
    medianEndingBalanceNominal: percentile(endingNominal, 0.5),
    p10EndingBalanceNominal: percentile(endingNominal, 0.1),
    medianMaxDrawdown: percentile(r.maxDrawdown, 0.5),
    catastrophes: CATASTROPHE_TYPES.map((type, k) => ({ type, shareOfRuns: catCounts[k] / r.runs })),
    medianIncomeNoCatastrophe: percentile(noCat, 0.5),
    medianIncomeWithCatastrophe: percentile(withCat, 0.5),
  };
}

/**
 * Histogram with the y-axis as share of runs (bars sum to 1). Values at or
 * above `max` go into the last bin, labeled as "max+" by the UI.
 */
export function histogram(values: ArrayLike<number>, binWidth: number, max: number): { start: number; share: number }[] {
  const nBins = Math.max(1, Math.ceil(max / binWidth));
  const counts = new Array(nBins).fill(0);
  let n = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isNaN(v)) continue;
    n++;
    counts[Math.min(nBins - 1, Math.max(0, Math.floor(v / binWidth)))]++;
  }
  return counts.map((c, i) => ({ start: i * binWidth, share: n ? c / n : 0 }));
}

/** "Chance of at least X" curve: for each threshold, share of runs with value >= threshold. */
export function exceedanceCurve(values: ArrayLike<number>, thresholds: number[]): number[] {
  const sorted = Float64Array.from(values).filter((v) => !Number.isNaN(v)).sort();
  const n = sorted.length;
  return thresholds.map((t) => {
    // first index with value >= t
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (sorted[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    return n ? (n - lo) / n : 0;
  });
}

/**
 * Paired comparison across the same runs (strategies share random draws):
 * share of runs where `a` is higher than `b`, and where it's lower, beyond a
 * small tolerance. The remainder are ties.
 */
export function pairedComparison(a: ArrayLike<number>, b: ArrayLike<number>, tolerance = 1): { higher: number; lower: number } {
  const n = Math.min(a.length, b.length);
  let higher = 0;
  let lower = 0;
  for (let i = 0; i < n; i++) {
    const d = a[i] - b[i];
    if (d > tolerance) higher++;
    else if (d < -tolerance) lower++;
  }
  return { higher: n ? higher / n : 0, lower: n ? lower / n : 0 };
}
