import { describe, expect, it } from 'vitest';
import { defaultScenario } from './defaults';
import { cholesky } from './linalg';
import { geometricFromUniform, Rng } from './rng';
import { simulate, validateScenario } from './simulate';
import { annuityAnnualIncome, annuityPayoutRate } from './annuityPricing';
import { socialSecurityAnnualIncome, socialSecurityFactor } from './socialSecurity';
import { exceedanceCurve, histogram, percentile, summarize } from './summary';
import type { Scenario } from './types';

/** A scenario with no randomness: zero volatility, zero inflation shocks, no catastrophes, no fees. */
function deterministic(overrides: (s: Scenario) => void = () => {}): Scenario {
  const s = defaultScenario();
  s.settings.runs = 3;
  s.portfolio.allocation = { usStocks: 1, intlStocks: 0, bonds: 0, cash: 0 };
  s.portfolio.glidePath.enabled = false;
  s.socialSecurity.enabled = false;
  s.portfolio.annualFee = 0;
  for (const a of Object.values(s.market.assets)) a.volatility = 0;
  s.market.assets.usStocks.median = 0.06;
  s.market.inflation = { mean: 0, persistence: 0, shockSd: 0, initial: 0 };
  s.catastrophes.enabled = false;
  s.contributions.amount = 0;
  overrides(s);
  return s;
}

const ending = (r: ReturnType<typeof simulate>, run = 0) => r.balanceReal[run * (r.years + 1) + r.years];

describe('rng', () => {
  it('is deterministic for a given seed and stays in (0, 1)', () => {
    const a = new Rng(42);
    const b = new Rng(42);
    for (let i = 0; i < 1000; i++) {
      const x = a.uniform();
      expect(x).toBe(b.uniform());
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(1);
    }
  });

  it('produces standard normals', () => {
    const r = new Rng(7);
    const n = 200_000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const z = r.normal();
      sum += z;
      sumSq += z * z;
    }
    expect(sum / n).toBeCloseTo(0, 2);
    expect(Math.sqrt(sumSq / n)).toBeCloseTo(1, 2);
  });

  it('geometric durations have the requested mean', () => {
    const r = new Rng(3);
    let total = 0;
    const n = 100_000;
    for (let i = 0; i < n; i++) total += geometricFromUniform(r.uniform(), 6);
    expect(total / n).toBeGreaterThan(5.8);
    expect(total / n).toBeLessThan(6.2);
  });
});

describe('cholesky', () => {
  it('reconstructs the matrix', () => {
    const m = defaultScenario().market.correlations;
    const L = cholesky(m);
    for (let i = 0; i < 4; i++)
      for (let j = 0; j < 4; j++) {
        let v = 0;
        for (let k = 0; k < 4; k++) v += L[i][k] * L[j][k];
        expect(v).toBeCloseTo(m[i][j], 10);
      }
  });

  it('rejects inconsistent correlations', () => {
    expect(() => cholesky([[1, 0.9, -0.9], [0.9, 1, 0.9], [-0.9, 0.9, 1]])).toThrow();
  });
});

describe('validation', () => {
  it('accepts the default scenario', () => {
    expect(validateScenario(defaultScenario())).toEqual([]);
  });

  it('flags bad inputs', () => {
    const s = defaultScenario();
    s.timeline.planToAge = 60;
    s.portfolio.allocation.cash = 0.5;
    const errors = validateScenario(s);
    expect(errors.some((e) => e.includes('Plan-to age'))).toBe(true);
    expect(errors.some((e) => e.includes('100%'))).toBe(true);
  });
});

describe('deterministic cases', () => {
  it('compounds a balance at the median return', () => {
    const s = deterministic((s) => {
      s.timeline = { currentAge: 30, retirementAge: 40, planToAge: 41, startingBalance: 100_000 };
      s.withdrawals.fixedRealAmount = 0;
    });
    const r = simulate(s);
    expect(r.balanceReal[10]).toBeCloseTo(100_000 * 1.06 ** 10, 4);
  });

  it('adds monthly contributions', () => {
    const s = deterministic((s) => {
      s.timeline = { currentAge: 30, retirementAge: 31, planToAge: 32, startingBalance: 0 };
      s.market.assets.usStocks.median = 0;
      s.contributions = { amount: 1000, frequency: 'monthly', realGrowth: 0 };
    });
    expect(simulate(s).balanceReal[1]).toBeCloseTo(12_000, 6);
  });

  it('applies the annual fee', () => {
    const s = deterministic((s) => {
      s.timeline = { currentAge: 30, retirementAge: 40, planToAge: 41, startingBalance: 100_000 };
      s.market.assets.usStocks.median = 0;
      s.portfolio.annualFee = 0.01;
    });
    expect(simulate(s).balanceReal[10]).toBeCloseTo(100_000 * 0.99 ** 10, 4);
  });

  it('sustainable income matches the annuity formula', () => {
    const s = deterministic((s) => {
      s.timeline = { currentAge: 65, retirementAge: 65, planToAge: 95, startingBalance: 1_000_000 };
    });
    const r = simulate(s);
    const g = 1.06 ** (1 / 12);
    const n = 360;
    const expected = (12 * 1_000_000 * (g - 1)) / (1 - g ** -n);
    expect(r.sustainableIncome[0]).toBeCloseTo(expected, 4);
  });

  it('spending exactly the sustainable income lasts to the plan-to age, with inflation', () => {
    const base = deterministic((s) => {
      s.timeline = { currentAge: 65, retirementAge: 65, planToAge: 95, startingBalance: 1_000_000 };
      s.market.inflation = { mean: 0.03, persistence: 0, shockSd: 0, initial: 0.03 };
    });
    const w = simulate(base).sustainableIncome[0];
    const under = structuredClone(base);
    under.withdrawals.fixedRealAmount = w * 0.999;
    const over = structuredClone(base);
    over.withdrawals.fixedRealAmount = w * 1.01;
    expect(Number.isNaN(simulate(under).depletionAge[0])).toBe(true);
    expect(simulate(over).depletionAge[0]).toBeGreaterThan(65);
    expect(ending(simulate(under))).toBeGreaterThanOrEqual(0);
  });

  it('reports spending in nominal and today\'s dollars', () => {
    const s = deterministic((s) => {
      s.timeline = { currentAge: 65, retirementAge: 65, planToAge: 70, startingBalance: 1_000_000 };
      s.market.inflation = { mean: 0.03, persistence: 0, shockSd: 0, initial: 0.03 };
      s.withdrawals.fixedRealAmount = 40_000;
    });
    const r = simulate(s);
    expect(r.spendingReal[0]).toBeCloseTo(40_000, 6);
    expect(r.spendingReal[4]).toBeCloseTo(40_000, 6);
    expect(r.spendingNominal[4]).toBeGreaterThan(40_000 * 1.03 ** 4);
    expect(r.spendingNominal[4]).toBeLessThan(40_000 * 1.03 ** 5);
  });

  it('fixed percent withdraws a share of the start-of-year balance', () => {
    const s = deterministic((s) => {
      s.timeline = { currentAge: 65, retirementAge: 65, planToAge: 67, startingBalance: 1_000_000 };
      s.market.assets.usStocks.median = 0;
      s.withdrawals.rule = 'fixedPercent';
      s.withdrawals.fixedPercent = 0.04;
    });
    const r = simulate(s);
    expect(r.spendingNominal[0]).toBeCloseTo(40_000, 6);
    expect(r.spendingNominal[1]).toBeCloseTo(0.04 * 960_000, 6);
  });

  it('guardrails cut spending after the withdrawal rate rises too far', () => {
    const s = deterministic((s) => {
      s.timeline = { currentAge: 65, retirementAge: 65, planToAge: 75, startingBalance: 1_000_000 };
      s.market.assets.usStocks.median = -0.1;
      s.withdrawals.rule = 'guardrails';
      s.withdrawals.guardrails = { initialRate: 0.05, band: 0.2, adjustment: 0.1 };
    });
    const r = simulate(s);
    expect(r.spendingReal[0]).toBeCloseTo(50_000, 6);
    const later = Array.from(r.spendingReal.slice(0, 10));
    expect(Math.min(...later)).toBeLessThan(50_000 * 0.9 + 1);
  });

  it('glide path shifts the mix over time', () => {
    const s = deterministic((s) => {
      s.timeline = { currentAge: 50, retirementAge: 70, planToAge: 71, startingBalance: 100_000 };
      s.market.assets.bonds.median = 0;
      s.portfolio.glidePath = { enabled: true, startAge: 50, endAge: 70, endAllocation: { usStocks: 0, intlStocks: 0, bonds: 1, cash: 0 } };
    });
    const withGlide = simulate(s).balanceReal[20];
    expect(withGlide).toBeLessThan(100_000 * 1.06 ** 20);
    expect(withGlide).toBeGreaterThan(100_000);
  });
});

describe('annuity', () => {
  const withAnnuity = (a: Partial<Scenario['annuity']>, inflation = 0) =>
    deterministic((s) => {
      s.timeline = { currentAge: 60, retirementAge: 65, planToAge: 95, startingBalance: 1_000_000 };
      s.market.inflation = { mean: inflation, persistence: 0, shockSd: 0, initial: inflation };
      s.annuity = { enabled: true, purchaseAge: 65, startAge: 65, premium: 0, inflationAdjusted: true, ...a };
    });
  const flat = (s: Scenario) => {
    s.market.assets.usStocks.median = 0;
    return s;
  };

  it('payout rates are near typical quotes, and rise with age and with waiting', () => {
    expect(annuityPayoutRate(65, 65)).toBeGreaterThan(0.068);
    expect(annuityPayoutRate(65, 65)).toBeLessThan(0.078);
    expect(annuityPayoutRate(70, 70)).toBeGreaterThan(annuityPayoutRate(65, 65));
    expect(annuityPayoutRate(55, 65)).toBeGreaterThan(0.1);
    expect(annuityPayoutRate(55, 65)).toBeLessThan(0.125);
    expect(annuityPayoutRate(65, 85)).toBeGreaterThan(0.4);
    expect(annuityPayoutRate(65, 85)).toBeLessThan(0.6);
    for (const start of [60, 70, 80]) {
      for (let d = 1; d <= 30; d++) expect(annuityPayoutRate(start - d, start)).toBeGreaterThan(annuityPayoutRate(start - d + 1, start));
    }
    // Inflation protection costs income up front.
    expect(annuityPayoutRate(65, 65, 0.03)).toBeLessThan(annuityPayoutRate(65, 65) * 0.8);
  });

  it('income is the cost times the payout rate', () => {
    expect(annuityAnnualIncome({ purchaseAge: 60, startAge: 70, premium: 100_000, inflationAdjusted: false }, 0.03)).toBeCloseTo(100_000 * annuityPayoutRate(60, 70), 8);
    expect(annuityAnnualIncome({ purchaseAge: 60, startAge: 70, premium: 100_000, inflationAdjusted: true }, 0.03)).toBeCloseTo(100_000 * annuityPayoutRate(60, 70, 0.03), 8);
  });

  it('rejects income starting more than 30 years after buying', () => {
    expect(validateScenario(withAnnuity({ purchaseAge: 60, startAge: 90 }))).toEqual([]);
    expect(validateScenario(withAnnuity({ purchaseAge: 60, startAge: 91 })).join(' ')).toMatch(/within 30 years/);
  });

  it('takes the premium from the portfolio at the purchase age', () => {
    const r = simulate(withAnnuity({ purchaseAge: 62, startAge: 70, premium: 100_000 }));
    // Age 60 -> 62: two years at 6%, then the premium leaves at the start of age 62.
    expect(r.balanceReal[3]).toBeCloseTo((1_000_000 * 1.06 ** 2 - 100_000) * 1.06, 4);
    expect(r.annuityPurchasedShare[0]).toBe(1);
  });

  it('buys only what the portfolio can afford', () => {
    const r = simulate(withAnnuity({ purchaseAge: 60, startAge: 65, premium: 2_000_000 }));
    expect(r.annuityPurchasedShare[0]).toBeCloseTo(0.5, 10);
  });

  it('with fixed-dollar spending, annuity income covers part of it and the portfolio pays the rest', () => {
    const s = flat(withAnnuity({ premium: 300_000 }));
    s.withdrawals.fixedRealAmount = 60_000;
    const income = annuityAnnualIncome(s.annuity, 0);
    expect(income).toBeLessThan(60_000);
    const r = simulate(s);
    expect(r.spendingReal[5]).toBeCloseTo(60_000, 6);
    // No growth: after the first retirement year the portfolio is down by the premium and (spending - income).
    expect(r.balanceReal[6]).toBeCloseTo(1_000_000 - 300_000 - (60_000 - income), 4);
  });

  it('with fixed-percent withdrawals, annuity income is spent on top', () => {
    const s = flat(withAnnuity({ premium: 300_000 }));
    s.withdrawals.rule = 'fixedPercent';
    s.withdrawals.fixedPercent = 0.04;
    const r = simulate(s);
    expect(r.spendingReal[5]).toBeCloseTo(0.04 * 700_000 + annuityAnnualIncome(s.annuity, 0), 6);
  });

  it('fixed-dollar income keeps its dollar amount; protected income keeps its buying power', () => {
    const run = (inflationAdjusted: boolean) => {
      const s = flat(withAnnuity({ premium: 300_000, inflationAdjusted }, 0.03));
      s.withdrawals.rule = 'fixedPercent';
      s.withdrawals.fixedPercent = 0;
      return simulate(s);
    };
    const fixed = run(false);
    expect(fixed.spendingNominal[15]).toBeCloseTo(fixed.spendingNominal[6], 6);
    expect(fixed.spendingReal[15]).toBeLessThan(fixed.spendingReal[6]);
    const protectedIncome = run(true);
    expect(protectedIncome.spendingReal[15]).toBeCloseTo(protectedIncome.spendingReal[6], 6);
    // Protected income starts lower.
    expect(protectedIncome.spendingReal[6]).toBeLessThan(fixed.spendingReal[6]);
  });

  it('a purchase after retiring is charged in the sustainable-income calculation', () => {
    // Bought a year before the plan-to age: one year of income can't repay the premium.
    const none = simulate(withAnnuity({ purchaseAge: 94, startAge: 94, premium: 0 })).sustainableIncome[0];
    const late = simulate(withAnnuity({ purchaseAge: 94, startAge: 94, premium: 300_000 })).sustainableIncome[0];
    expect(late).toBeLessThan(none);
  });
});

describe('social security', () => {
  it('follows SSA start-age rules: 70% at 62, 80% at 64, 100% at 67, 124% at 70', () => {
    expect(socialSecurityFactor(62)).toBeCloseTo(0.7, 10);
    expect(socialSecurityFactor(64)).toBeCloseTo(0.8, 10);
    expect(socialSecurityFactor(67)).toBe(1);
    expect(socialSecurityFactor(70)).toBeCloseTo(1.24, 10);
    for (let a = 62; a < 70; a++) expect(socialSecurityFactor(a + 1)).toBeGreaterThan(socialSecurityFactor(a));
  });

  const withSS = (startAge: number) =>
    deterministic((s) => {
      s.timeline = { currentAge: 60, retirementAge: 65, planToAge: 95, startingBalance: 1_000_000 };
      s.market.assets.usStocks.median = 0;
      s.withdrawals.fixedRealAmount = 60_000;
      s.socialSecurity = { enabled: true, benefitAtFullAge: 20_000, startAge };
    });

  it('with fixed-dollar spending, Social Security covers part and the portfolio pays the rest', () => {
    const s = withSS(67);
    const r = simulate(s);
    const income = socialSecurityAnnualIncome(s.socialSecurity);
    expect(income).toBe(20_000);
    expect(r.spendingReal[5]).toBeCloseTo(60_000, 6);
    // Age 65 and 66: the portfolio pays everything; from 67 only 40k a year.
    expect(r.balanceReal[7] - r.balanceReal[8]).toBeCloseTo(40_000, 4);
    expect(r.balanceReal[5] - r.balanceReal[6]).toBeCloseTo(60_000, 4);
  });

  it('is counted in sustainable income', () => {
    const off = simulate(deterministic((s) => {
      s.timeline = { currentAge: 60, retirementAge: 65, planToAge: 95, startingBalance: 1_000_000 };
      s.market.assets.usStocks.median = 0;
    })).sustainableIncome[0];
    const on = simulate(withSS(65)).sustainableIncome[0];
    // No growth or inflation: a benefit starting at retirement adds its full (reduced, 86.7% at 65) amount.
    expect(on - off).toBeCloseTo(20_000 * socialSecurityFactor(65), 4);
  });

  it('rejects start ages outside 62–70', () => {
    expect(validateScenario(withSS(61)).join(' ')).toMatch(/Social Security/);
    expect(validateScenario(withSS(71)).join(' ')).toMatch(/Social Security/);
    expect(validateScenario(withSS(70))).toEqual([]);
  });
});

describe('random variables', () => {
  const oneYear = (alloc: Scenario['portfolio']['allocation']) => {
    const s = defaultScenario();
    s.settings.runs = 20_000;
    s.market.assets.usStocks.median = 0.09;
    s.timeline = { currentAge: 30, retirementAge: 31, planToAge: 32, startingBalance: 100_000 };
    s.contributions.amount = 0;
    s.portfolio.annualFee = 0;
    s.portfolio.rebalance = 'none';
    s.portfolio.allocation = alloc;
    s.catastrophes.enabled = false;
    return simulate(s);
  };
  const logReturns = (r: ReturnType<typeof simulate>) =>
    Array.from({ length: r.runs }, (_, i) => Math.log(r.balanceNominal[i * (r.years + 1) + 1] / 100_000));

  const us = logReturns(oneYear({ usStocks: 1, intlStocks: 0, bonds: 0, cash: 0 }));
  const intl = logReturns(oneYear({ usStocks: 0, intlStocks: 1, bonds: 0, cash: 0 }));

  it('annual stock returns have the requested median and volatility', () => {
    const median = Math.exp(percentile(us, 0.5)) - 1;
    expect(median).toBeGreaterThan(0.08);
    expect(median).toBeLessThan(0.1);
    const mean = us.reduce((a, b) => a + b, 0) / us.length;
    const sd = Math.sqrt(us.reduce((a, b) => a + (b - mean) ** 2, 0) / us.length);
    expect(sd).toBeGreaterThan(0.16);
    expect(sd).toBeLessThan(0.18);
  });

  it('US and international returns are correlated as specified (and share draws across scenarios)', () => {
    const mu = us.reduce((a, b) => a + b, 0) / us.length;
    const mi = intl.reduce((a, b) => a + b, 0) / intl.length;
    let cov = 0;
    let vu = 0;
    let vi = 0;
    for (let i = 0; i < us.length; i++) {
      cov += (us[i] - mu) * (intl[i] - mi);
      vu += (us[i] - mu) ** 2;
      vi += (intl[i] - mi) ** 2;
    }
    const corr = cov / Math.sqrt(vu * vi);
    const target = defaultScenario().market.correlations[0][1];
    expect(corr).toBeGreaterThan(target - 0.03);
    expect(corr).toBeLessThan(target + 0.03);
  });

  it('long-run inflation averages the AR(1) mean', () => {
    const s = defaultScenario();
    s.settings.runs = 5_000;
    s.timeline = { currentAge: 30, retirementAge: 60, planToAge: 61, startingBalance: 100_000 };
    s.contributions.amount = 0;
    s.catastrophes.enabled = false;
    const r = simulate(s);
    const cpi30 = Array.from({ length: r.runs }, (_, i) => r.balanceNominal[i * 32 + 30] / r.balanceReal[i * 32 + 30]);
    const annualized = Math.exp(percentile(cpi30.map(Math.log), 0.5) / 30) - 1;
    expect(annualized).toBeGreaterThan(0.027);
    expect(annualized).toBeLessThan(0.033);
  });

  it('is reproducible for the same seed', () => {
    const s = defaultScenario();
    s.settings.runs = 50;
    const a = simulate(s);
    const b = simulate(s);
    expect(Array.from(a.sustainableIncome)).toEqual(Array.from(b.sustainableIncome));
  });
});

describe('catastrophes', () => {
  const onlyMedical = (p: number) => {
    const s = defaultScenario();
    s.settings.runs = 20_000;
    s.timeline = { currentAge: 40, retirementAge: 55, planToAge: 60, startingBalance: 500_000 };
    const c = s.catastrophes;
    c.jobLoss.enabled = c.disability.enabled = c.lateLifeCare.enabled = false;
    c.unplannedExpense.annualProbability = p;
    return s;
  };

  it('unplanned expenses happen at the requested yearly rate', () => {
    const r = simulate(onlyMedical(0.05));
    const share = summarize(r, 0).catastrophes.find((c) => c.type === 'unplannedExpense')!.shareOfRuns;
    const expected = 1 - 0.95 ** 20;
    expect(Math.abs(share - expected)).toBeLessThan(0.015);
  });

  it('changing the allocation does not change which catastrophes happen', () => {
    const a = defaultScenario();
    a.settings.runs = 500;
    const b = structuredClone(a);
    b.portfolio.allocation = { usStocks: 0.2, intlStocks: 0.1, bonds: 0.6, cash: 0.1 };
    expect(Array.from(simulate(a).catastropheMask)).toEqual(Array.from(simulate(b).catastropheMask));
  });

  it('job loss and disability only ever lower the balance at retirement', () => {
    const base = defaultScenario();
    base.settings.runs = 2_000;
    base.timeline.currentAge = 35;
    base.contributions = { amount: 1_500, frequency: 'monthly', realGrowth: 0.01 };
    const c = base.catastrophes;
    c.unplannedExpense.enabled = c.lateLifeCare.enabled = false;
    c.jobLoss.annualProbability = 0.2;
    c.disability.annualProbability = 0.05;
    const off = structuredClone(base);
    off.catastrophes.enabled = false;
    const on = simulate(base);
    const without = simulate(off);
    let lower = 0;
    for (let i = 0; i < on.runs; i++) {
      expect(on.balanceAtRetirementReal[i]).toBeLessThanOrEqual(without.balanceAtRetirementReal[i] + 1e-6);
      if (on.balanceAtRetirementReal[i] < without.balanceAtRetirementReal[i] - 1) lower++;
    }
    expect(lower).toBeGreaterThan(on.runs * 0.9);
  });

  it('expenses reduce sustainable income', () => {
    const s = defaultScenario();
    s.settings.runs = 2_000;
    const off = structuredClone(s);
    off.catastrophes.enabled = false;
    const mOn = summarize(simulate(s), 60_000).medianSustainableIncome;
    const mOff = summarize(simulate(off), 60_000).medianSustainableIncome;
    expect(mOn).toBeLessThan(mOff);
  });
});

describe('summary helpers', () => {
  it('histogram shares sum to 1 and overflow goes in the last bin', () => {
    const h = histogram([5, 15, 15, 25, 999], 10, 30);
    expect(h.map((b) => b.share)).toEqual([0.2, 0.4, 0.4]);
  });

  it('exceedance curve gives chance of at least X', () => {
    expect(exceedanceCurve([1, 2, 3, 4], [0, 2, 4, 5])).toEqual([1, 0.75, 0.25, 0]);
  });

  it('safe spending is the risk-limit percentile: spending it lasts in (1 - risk) of runs', () => {
    const s = defaultScenario();
    s.settings.runs = 2000;
    const r = simulate(s);
    for (const risk of [0.05, 0.1]) {
      const m = summarize(r, s.analysis.targetIncome, risk);
      expect(m.safeIncome).toBeCloseTo(percentile(r.sustainableIncome, risk), 6);
      const lasts = Array.from(r.sustainableIncome).filter((v) => v >= m.safeIncome).length / r.runs;
      expect(lasts).toBeCloseTo(1 - risk, 2);
    }
    expect(summarize(r, 0, 0.05).safeIncome).toBeLessThan(summarize(r, 0, 0.1).safeIncome);
  });

  it('nominal balance metrics are the same balances before adjusting for inflation', () => {
    const s = defaultScenario();
    s.settings.runs = 1000;
    s.market.inflation = { mean: 0.03, persistence: 0, shockSd: 0, initial: 0.03 };
    const r = simulate(s);
    const m = summarize(r, 0);
    const yearsToRetire = s.timeline.retirementAge - s.timeline.currentAge;
    const yearsToEnd = s.timeline.planToAge - s.timeline.currentAge;
    expect(m.medianBalanceAtRetirementNominal).toBeCloseTo(m.medianBalanceAtRetirement * 1.03 ** yearsToRetire, -3);
    expect(m.medianEndingBalanceNominal).toBeCloseTo(m.medianEndingBalance * 1.03 ** yearsToEnd, -3);
  });

  it('runs the default 5,000-run scenario quickly', () => {
    const t0 = performance.now();
    const s = defaultScenario();
    const r = simulate(s);
    const m = summarize(r, s.analysis.targetIncome);
    const ms = performance.now() - t0;
    console.log(`5,000 runs x ${r.years} years: ${ms.toFixed(0)} ms`, {
      successRate: m.successRate.toFixed(3),
      medianSustainableIncome: Math.round(m.medianSustainableIncome),
      shortfallProbability: m.shortfallProbability.toFixed(3),
      medianBalanceAtRetirement: Math.round(m.medianBalanceAtRetirement),
    });
    expect(ms).toBeLessThan(5_000);
  });
});
