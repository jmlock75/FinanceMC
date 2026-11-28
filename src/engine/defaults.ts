import type { Scenario } from './types';

/**
 * Default scenario.
 *
 * PLACEHOLDER NUMBERS: the market, inflation and catastrophe defaults below are
 * approximate and must be checked against cited sources before release (SPEC §5).
 * Sources will be attached to the parameter metadata shown in tooltips.
 */
export function defaultScenario(): Scenario {
  return {
    name: 'Strategy A',
    timeline: {
      currentAge: 51,
      retirementAge: 60,
      planToAge: 95,
      startingBalance: 4_000_000,
    },
    contributions: {
      amount: 300_000,
      frequency: 'annual',
      realGrowth: 0,
    },
    withdrawals: {
      rule: 'fixedReal',
      fixedRealAmount: 300_000,
      fixedPercent: 0.04,
      guardrails: { initialRate: 0.05, band: 0.2, adjustment: 0.1 },
    },
    portfolio: {
      allocation: { usStocks: 0.8, intlStocks: 0.15, bonds: 0.05, cash: 0 },
      rebalance: 'annual',
      glidePath: {
        enabled: false,
        startAge: 51,
        endAge: 70,
        endAllocation: { usStocks: 0.35, intlStocks: 0.15, bonds: 0.4, cash: 0.1 },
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
        [1, 0.75, 0.1, 0],
        [0.75, 1, 0.1, 0],
        [0.1, 0.1, 1, 0],
        [0, 0, 0, 1],
      ],
      inflation: { mean: 0.03, persistence: 0.6, shockSd: 0.015, initial: 0.03 },
    },
    catastrophes: {
      enabled: true,
      // Combines the former medical (3%/yr, $50k median) and other (5%/yr, $15k median) events;
      // about the same expected cost per year (~$3.3k).
      unplannedExpense: { enabled: true, annualProbability: 0.08, medianCost: 25_000, spread: 1.0 },
      jobLoss: { enabled: true, annualProbability: 0.04, meanMonths: 6 },
      disability: { enabled: true, annualProbability: 0.01, meanYears: 3, annualDraw: 0 },
      lateLifeCare: { enabled: true, startAge: 75, annualProbability: 0.03, annualCost: 50_000, meanYears: 2 },
    },
    annuity: {
      enabled: false,
      purchaseAge: 65,
      // 10 years before the default plan-to age (95).
      startAge: 85,
      premium: 200_000,
      inflationAdjusted: false,
    },
    analysis: { targetIncome: 300_000, maxShortfall: 0.05 },
    settings: { runs: 5_000, seed: 1234 },
  };
}
