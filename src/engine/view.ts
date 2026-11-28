/** Compact, chart-ready summary of a simulation, computed off the main thread. */
import { simulate } from './simulate';
import { bands, summarize, type SummaryMetrics } from './summary';
import type { Scenario } from './types';

export interface SimulationView {
  runs: number;
  years: number;
  ages: number[];
  retirementAge: number;
  /** bands[p][col] for percentiles 10/25/50/75/90. */
  balanceReal: number[][];
  balanceNominal: number[][];
  /** Spending bands for each year of age (ages[0] .. ages[years - 1]). */
  spendingReal: number[][];
  spendingNominal: number[][];
  sustainableIncome: Float64Array;
  endingBalanceReal: Float64Array;
  metrics: SummaryMetrics;
  /** Share of runs where the portfolio couldn't pay the full annuity premium (NaN if no annuity). */
  annuityShortfallShare: number;
  elapsedMs: number;
}

export function runView(s: Scenario): SimulationView {
  const t0 = performance.now();
  const r = simulate(s);
  const width = r.years + 1;
  const endingBalanceReal = new Float64Array(r.runs);
  for (let i = 0; i < r.runs; i++) endingBalanceReal[i] = r.balanceReal[i * width + r.years];
  return {
    runs: r.runs,
    years: r.years,
    ages: r.ages,
    retirementAge: r.retirementAge,
    balanceReal: bands(r.balanceReal, r.runs, width),
    balanceNominal: bands(r.balanceNominal, r.runs, width),
    spendingReal: bands(r.spendingReal, r.runs, r.years),
    spendingNominal: bands(r.spendingNominal, r.runs, r.years),
    sustainableIncome: r.sustainableIncome,
    endingBalanceReal,
    metrics: summarize(r, s.analysis.targetIncome),
    annuityShortfallShare: s.annuity.enabled ? r.annuityPurchasedShare.filter((v) => v < 1 - 1e-9).length / r.runs : NaN,
    elapsedMs: performance.now() - t0,
  };
}
