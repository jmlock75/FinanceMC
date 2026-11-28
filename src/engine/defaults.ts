import type { Scenario } from './types';

/**
 * Default scenario: an on-track mid-career saver (SPEC §4.7). Market, inflation
 * and life-event defaults are sourced; the sources are shown in the tooltips
 * (src/params.ts) and listed in SPEC §5.
 */
export function defaultScenario(): Scenario {
  return {
    name: 'My plan',
    timeline: {
      currentAge: 45,
      retirementAge: 65,
      planToAge: 95,
      startingBalance: 350_000,
    },
    contributions: {
      amount: 15_000,
      frequency: 'annual',
      realGrowth: 0,
    },
    withdrawals: {
      rule: 'fixedReal',
      // Total spending; Social Security covers $30k of it from 67.
      fixedRealAmount: 55_000,
      fixedPercent: 0.04,
      guardrails: { initialRate: 0.05, band: 0.2, adjustment: 0.1 },
    },
    portfolio: {
      // Roughly a target-date fund for retiring around 2045.
      allocation: { usStocks: 0.55, intlStocks: 0.35, bonds: 0.1, cash: 0 },
      rebalance: 'annual',
      glidePath: {
        enabled: true,
        startAge: 45,
        endAge: 70,
        endAllocation: { usStocks: 0.3, intlStocks: 0.2, bonds: 0.5, cash: 0 },
      },
      annualFee: 0.002,
    },
    market: {
      assets: {
        usStocks: { median: 0.06, volatility: 0.17 },
        intlStocks: { median: 0.06, volatility: 0.19 },
        bonds: { median: 0.045, volatility: 0.06 },
        cash: { median: 0.03, volatility: 0.01 },
      },
      // Order: usStocks, intlStocks, bonds, cash
      correlations: [
        [1, 0.8, 0.2, 0],
        [0.8, 1, 0.2, 0],
        [0.2, 0.2, 1, 0],
        [0, 0, 0, 1],
      ],
      inflation: { mean: 0.03, persistence: 0.6, shockSd: 0.015, initial: 0.03 },
    },
    catastrophes: {
      enabled: true,
      // Combines the former medical (3%/yr, $50k median) and other (5%/yr, $15k median) events;
      // about the same expected cost per year (~$3.3k).
      unplannedExpense: { enabled: true, annualProbability: 0.08, medianCost: 25_000, spread: 1.0 },
      jobLoss: { enabled: true, annualProbability: 0.04, meanMonths: 5 },
      disability: { enabled: true, annualProbability: 0.01, meanYears: 3, annualDraw: 0 },
      lateLifeCare: { enabled: true, startAge: 75, annualProbability: 0.03, annualCost: 80_000, meanYears: 2 },
    },
    annuity: {
      enabled: false,
      purchaseAge: 65,
      // 10 years before the default plan-to age (95).
      startAge: 85,
      premium: 50_000,
      inflationAdjusted: false,
    },
    // About what a median earner gets at 67 (SSA: average retired-worker benefit ~$2,071/month in 2026).
    socialSecurity: { enabled: true, benefitAtFullAge: 30_000, startAge: 67 },
    analysis: { targetIncome: 55_000, maxShortfall: 0.05 },
    settings: { runs: 5_000, seed: 1234 },
  };
}
