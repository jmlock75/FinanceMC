import { describe, expect, it } from 'vitest';
import { defaultScenario } from './defaults';
import { generatePaths, simulate } from './simulate';
import {
  applyCandidate,
  buildCandidates,
  contributionLevels,
  defaultOptimizerSettings,
  mixFor,
  optimizeSync,
  select,
  stockGrid,
  type OptimizerSettings,
  type Scored,
} from './optimize';
import { ASSETS, type Scenario } from './types';

/** A smaller scenario so the optimizer tests run quickly. */
function small(): Scenario {
  const s = defaultScenario();
  // Fixed inputs so the tests don't depend on the app's default numbers.
  s.timeline = { currentAge: 50, retirementAge: 65, planToAge: 90, startingBalance: 400_000 };
  s.contributions.amount = 20_000;
  s.withdrawals.fixedRealAmount = 60_000;
  s.portfolio.allocation = { usStocks: 0.5, intlStocks: 0.2, bonds: 0.25, cash: 0.05 };
  s.portfolio.glidePath.startAge = 50;
  s.market.assets.usStocks.median = 0.09;
  s.market.assets.intlStocks.median = 0.08;
  s.analysis.targetIncome = 60_000;
  s.socialSecurity.enabled = false;
  s.settings.runs = 300;
  return s;
}
const settings = (s: Scenario, o: Partial<OptimizerSettings> = {}): OptimizerSettings => ({ ...defaultOptimizerSettings(s), coarseRuns: 150, ...o });
const sum = (a: Record<string, number>) => Object.values(a).reduce((x, y) => x + y, 0);

describe('pre-drawn paths', () => {
  it('give exactly the same results as drawing on the fly, for any slice of runs', () => {
    const s = small();
    s.settings.runs = 60;
    const full = simulate(s);
    const viaPaths = simulate(s, { paths: generatePaths(s, 0, 60) });
    expect(Array.from(viaPaths.sustainableIncome)).toEqual(Array.from(full.sustainableIncome));
    expect(Array.from(viaPaths.balanceReal)).toEqual(Array.from(full.balanceReal));
    const slice = simulate(s, { paths: generatePaths(s, 20, 15), lean: true });
    expect(Array.from(slice.sustainableIncome)).toEqual(Array.from(full.sustainableIncome.subarray(20, 35)));
    expect(slice.balanceReal.length).toBe(0);
  });

  it('can be reused for a different plan', () => {
    const s = small();
    s.settings.runs = 40;
    const paths = generatePaths(s, 0, 40);
    const other = applyCandidate(s, { level: 0, stockShare: 0.3, glide: null, retirementAge: 62, contribution: 5000 });
    expect(Array.from(simulate(other, { paths }).sustainableIncome)).toEqual(Array.from(simulate({ ...other, settings: { ...other.settings, runs: 40 } }).sustainableIncome));
  });

  it('reject a mismatched timeline', () => {
    const s = small();
    const paths = generatePaths(s, 0, 5);
    expect(() => simulate({ ...s, timeline: { ...s.timeline, planToAge: 95 } }, { paths })).toThrow(/do not match/);
  });
});

describe('candidate plans', () => {
  it('mixFor keeps the US/international split and cash, bonds take the rest', () => {
    const base = { usStocks: 0.5, intlStocks: 0.2, bonds: 0.25, cash: 0.05 };
    const m = mixFor(base, 0.35);
    expect(m.usStocks / (m.usStocks + m.intlStocks)).toBeCloseTo(0.5 / 0.7, 10);
    expect(m.usStocks + m.intlStocks).toBeCloseTo(0.35, 10);
    expect(m.cash).toBe(0.05);
    expect(m.bonds).toBeCloseTo(0.6, 10);
    expect(sum(m)).toBeCloseTo(1, 12);
    expect(mixFor({ usStocks: 0, intlStocks: 0, bonds: 1, cash: 0 }, 0.5).usStocks).toBeCloseTo(0.35, 10);
  });

  it('stock grid runs from 0% to 100% minus cash in 5% steps', () => {
    const g = stockGrid({ usStocks: 0.5, intlStocks: 0.2, bonds: 0.25, cash: 0.05 });
    expect(g[0]).toBe(0);
    expect(g[g.length - 1]).toBeCloseTo(0.95, 10);
    expect(g).toHaveLength(20);
    const g2 = stockGrid({ usStocks: 0.5, intlStocks: 0.2, bonds: 0.25, cash: 0.07 });
    expect(g2[g2.length - 1]).toBeCloseTo(0.93, 10);
  });

  it('every candidate is a valid scenario; glide paths end lower than they start', () => {
    const s = small();
    const cands = buildCandidates(s, settings(s, { includeGlide: true }));
    expect(cands.length).toBeGreaterThan(100);
    for (const c of cands) {
      const sc = applyCandidate(s, c);
      expect(Math.abs(sum(sc.portfolio.allocation) - 1)).toBeLessThan(1e-9);
      expect(ASSETS.every((id) => sc.portfolio.allocation[id] >= 0)).toBe(true);
      if (c.glide) {
        expect(c.glide.endShare).toBeLessThan(c.stockShare);
        expect(sc.portfolio.glidePath.enabled).toBe(true);
        expect(sc.portfolio.glidePath.endAge).toBeGreaterThan(s.timeline.currentAge);
      }
    }
    expect(buildCandidates(s, settings(s))).toHaveLength(20);
  });

  it('contribution levels are ascending, rounded, and span the range', () => {
    const lv = contributionLevels(0, 40_000);
    expect(lv[0]).toBe(0);
    expect(lv[lv.length - 1]).toBe(40_000);
    expect(lv.length).toBeGreaterThan(8);
    expect(lv.length).toBeLessThanOrEqual(18);
    for (let i = 1; i < lv.length; i++) expect(lv[i]).toBeGreaterThan(lv[i - 1]);
  });
});

describe('selection', () => {
  const mk = (stockShare: number, objective: number, shortfall: number, level = 0): Scored => ({
    level,
    stockShare,
    glide: null,
    retirementAge: 60 + level,
    contribution: 0,
    objective,
    median: objective,
    safe: objective / 2,
    shortfall,
  });
  const cur = { objective: 0, median: 0, safe: 0, shortfall: 1 };

  it('best mix: highest objective within the limit', () => {
    const s = small();
    s.analysis.maxShortfall = 0.1;
    const refined = [mk(0.9, 100, 0.15), mk(0.7, 90, 0.08), mk(0.5, 80, 0.05)];
    const out = select(s, settings(s), refined, refined, cur, 300);
    expect(out.feasible).toBe(true);
    expect(out.best.stockShare).toBe(0.7);
    expect(out.limitNotBinding).toBe(false);
    expect(out.rows.map((r) => r.stockShare)).toEqual([0.7, 0.5]);
  });

  it('best mix: when nothing meets the limit, returns the lowest shortfall', () => {
    const s = small();
    s.analysis.maxShortfall = 0.01;
    const refined = [mk(0.9, 100, 0.15), mk(0.5, 80, 0.05)];
    const out = select(s, settings(s), refined, refined, cur, 300);
    expect(out.feasible).toBe(false);
    expect(out.best.stockShare).toBe(0.5);
  });

  it('earliest retirement: the earliest level with a feasible plan', () => {
    const s = small();
    s.analysis.maxShortfall = 0.1;
    const refined = [mk(0.9, 50, 0.3, 0), mk(0.6, 40, 0.2, 0), mk(0.9, 70, 0.12, 1), mk(0.6, 65, 0.09, 1), mk(0.9, 90, 0.05, 2)];
    const out = select(s, settings(s, { mode: 'earliestRetirement' }), refined, refined, cur, 300);
    expect(out.feasible).toBe(true);
    expect(out.best.level).toBe(1);
    expect(out.best.stockShare).toBe(0.6);
    expect(out.rows.map((r) => r.level)).toEqual([0, 1, 2]);
  });
});

describe('optimizeSync', () => {
  it('with an easy target, the limit does not bind and more stock wins on the median', () => {
    const s = small();
    s.analysis.targetIncome = 10_000;
    const out = optimizeSync(s, settings(s));
    expect(out.feasible).toBe(true);
    expect(out.limitNotBinding).toBe(true);
    expect(out.best.stockShare).toBeGreaterThanOrEqual(0.8);
    expect(out.coarse).toHaveLength(20);
    expect(out.current.median).toBeGreaterThan(0);
  });

  it('the recommended plan is within the limit and beats every other feasible plan checked', () => {
    const s = small();
    s.analysis.targetIncome = 70_000;
    s.analysis.maxShortfall = 0.25;
    const out = optimizeSync(s, settings(s, { objective: 'safe' }));
    if (out.feasible) {
      expect(out.best.shortfall).toBeLessThanOrEqual(0.25);
      for (const r of out.rows) if (r.shortfall <= 0.25) expect(out.best.objective).toBeGreaterThanOrEqual(r.objective);
    } else {
      for (const r of out.rows) expect(out.best.shortfall).toBeLessThanOrEqual(r.shortfall);
    }
  });

  it('an impossible target is reported as infeasible', () => {
    const s = small();
    s.analysis.targetIncome = 5_000_000;
    const out = optimizeSync(s, settings(s));
    expect(out.feasible).toBe(false);
    expect(out.best.shortfall).toBe(1);
  });

  it('earliest retirement returns the earliest feasible age; later ages do better', () => {
    const s = small();
    s.analysis.targetIncome = 60_000;
    s.analysis.maxShortfall = 0.2;
    const out = optimizeSync(s, settings(s, { mode: 'earliestRetirement', retirementMin: 58, retirementMax: 72 }));
    expect(out.rows.map((r) => r.retirementAge)).toEqual(Array.from({ length: 15 }, (_, i) => 58 + i));
    expect(out.rows[out.rows.length - 1].median).toBeGreaterThan(out.rows[0].median);
    if (out.feasible) {
      expect(out.best.shortfall).toBeLessThanOrEqual(0.2);
      for (const r of out.rows) if (r.retirementAge < out.best.retirementAge) expect(r.shortfall).toBeGreaterThan(0.2);
    }
  });

  it('least saving returns the smallest feasible contribution', () => {
    const s = small();
    s.analysis.targetIncome = 60_000;
    s.analysis.maxShortfall = 0.2;
    const out = optimizeSync(s, settings(s, { mode: 'leastSaving', contributionMin: 0, contributionMax: 60_000 }));
    if (out.feasible) {
      for (const r of out.rows) if (r.contribution < out.best.contribution) expect(r.shortfall).toBeGreaterThan(0.2);
    }
    expect(out.rows[0].contribution).toBe(0);
  });
});
