/**
 * Optimizer (SPEC §9). Pure functions: candidate generation, scoring and
 * selection. The parallel driver (src/optimizer/runOptimizer.ts) and the
 * single-threaded `optimizeSync` both use them.
 *
 * Every candidate is measured with steady spending (sustainable income), on
 * the same pre-drawn market paths, so candidates differ only by plan.
 */
import { generatePaths, simulate, type MarketPaths } from './simulate';
import { SAFE_RISK, percentileSorted } from './summary';
import type { Allocation, Scenario } from './types';

export type OptMode = 'bestMix' | 'earliestRetirement' | 'leastSaving';
export type Objective = 'median' | 'safe';

export interface OptimizerSettings {
  mode: OptMode;
  objective: Objective;
  /** Also try glide paths (shift from more to less stock over time). */
  includeGlide: boolean;
  /** Earliest-retirement search range (ages). */
  retirementMin: number;
  retirementMax: number;
  /** Least-saving search range (per contribution period, today's dollars). */
  contributionMin: number;
  contributionMax: number;
  /** Runs used for the first, coarse pass (the best plans are then rerun at the full run count). */
  coarseRuns: number;
}

export interface Candidate {
  /** Index of the search level (retirement age or contribution); 0 in best-mix mode. */
  level: number;
  /** Total stock share at the start (US + international). */
  stockShare: number;
  /** Glide path from now to endAge, ending at endShare stocks; null = fixed mix. */
  glide: { endShare: number; endAge: number } | null;
  retirementAge: number;
  contribution: number;
}

export interface Score {
  /** Value being maximized (median or 95% sustainable income). */
  objective: number;
  median: number;
  /** 95% sustainable income (5th percentile). */
  safe: number;
  /** Share of runs with sustainable income below the target. */
  shortfall: number;
}

export type Scored = Candidate & Score;

export interface OptimizerOutcome {
  mode: OptMode;
  objective: Objective;
  maxShortfall: number;
  target: number;
  /** Was any plan within the risk limit (at the full run count)? */
  feasible: boolean;
  /** The recommended plan (or, if none is feasible, the one with the lowest shortfall). */
  best: Scored;
  /**
   * Best-mix mode: up to 5 plans, best first.
   * Other modes: the best plan at each search level, in level order.
   */
  rows: Scored[];
  /** True when the risk limit didn't change the answer (best-mix mode only). */
  limitNotBinding: boolean;
  /** Every candidate from the coarse pass (for the trade-off chart). */
  coarse: Scored[];
  /** The strategy's own plan, scored the same way at the full run count. */
  current: Score;
  coarseRuns: number;
  fullRuns: number;
  candidatesTested: number;
}

const STEP = 0.05;
const EPS = 1e-9;

/** Allocation with the given total stock share, keeping the base's US/international split and cash share; bonds take the rest. */
export function mixFor(base: Allocation, stockShare: number): Allocation {
  const stocks0 = base.usStocks + base.intlStocks;
  const usFrac = stocks0 > 0 ? base.usStocks / stocks0 : 0.7;
  const cash = Math.min(base.cash, 1 - stockShare);
  const us = stockShare * usFrac;
  const intl = stockShare - us;
  return { usStocks: us, intlStocks: intl, bonds: Math.max(0, 1 - stockShare - cash), cash };
}

/** Stock shares to try: 0%, 5%, ... up to 100% minus the cash share. */
export function stockGrid(base: Allocation): number[] {
  const max = 1 - base.cash;
  const out: number[] = [];
  for (let k = 0; k * STEP <= max + EPS; k++) out.push(+(k * STEP).toFixed(4));
  if (max - out[out.length - 1] > EPS) out.push(+max.toFixed(6));
  return out;
}

/** The scenario with a candidate plan applied. */
export function applyCandidate(s: Scenario, c: Candidate): Scenario {
  const out = structuredClone(s);
  const base = s.portfolio.allocation;
  out.portfolio.allocation = mixFor(base, c.stockShare);
  if (c.glide) {
    out.portfolio.glidePath = { enabled: true, startAge: s.timeline.currentAge, endAge: c.glide.endAge, endAllocation: mixFor(base, c.glide.endShare) };
  } else {
    out.portfolio.glidePath = { ...out.portfolio.glidePath, enabled: false };
  }
  out.timeline.retirementAge = c.retirementAge;
  out.contributions.amount = c.contribution;
  return out;
}

/** Contribution levels to try: about 15 evenly spaced, rounded, amounts from min to max. */
export function contributionLevels(min: number, max: number): number[] {
  if (max <= min) return [min];
  const raw = (max - min) / 15;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((v) => v >= raw) ?? raw;
  const out: number[] = [];
  for (let v = min; v < max - EPS; v += step) out.push(Math.round(v));
  out.push(max);
  return out;
}

export function searchLevels(s: Scenario, o: OptimizerSettings): { retirementAge: number; contribution: number }[] {
  const t = s.timeline;
  if (o.mode === 'earliestRetirement') {
    const lo = Math.max(t.currentAge, Math.round(o.retirementMin));
    const hi = Math.min(t.planToAge - 1, Math.round(o.retirementMax));
    const out = [];
    for (let a = lo; a <= hi; a++) out.push({ retirementAge: a, contribution: s.contributions.amount });
    return out;
  }
  if (o.mode === 'leastSaving') {
    return contributionLevels(Math.max(0, o.contributionMin), Math.max(0, o.contributionMax)).map((c) => ({ retirementAge: t.retirementAge, contribution: c }));
  }
  return [{ retirementAge: t.retirementAge, contribution: s.contributions.amount }];
}

export function buildCandidates(s: Scenario, o: OptimizerSettings): Candidate[] {
  const grid = stockGrid(s.portfolio.allocation);
  const { currentAge, planToAge } = s.timeline;
  const out: Candidate[] = [];
  searchLevels(s, o).forEach((lv, level) => {
    const R = lv.retirementAge;
    // Glide end ages: around retirement in best-mix mode; at retirement in the other modes (keeps the search small).
    const endAges = (o.mode === 'bestMix' ? [R - 5, R, R + 5, R + 10] : [R]).filter((a) => a > currentAge && a <= planToAge);
    for (const share of grid) {
      out.push({ level, stockShare: share, glide: null, ...lv });
      if (!o.includeGlide) continue;
      // Glide paths from every 5% start share in best-mix mode; every 10% in the per-level modes (keeps the search fast).
      if (o.mode !== 'bestMix' && Math.abs(share * 10 - Math.round(share * 10)) > 1e-6) continue;
      // End shares in 10% steps, strictly below the starting share.
      for (let k = 0; k * 0.1 < share - 0.1 + EPS; k++) {
        const endShare = +(k * 0.1).toFixed(4);
        for (const endAge of endAges) out.push({ level, stockShare: share, glide: { endShare, endAge }, ...lv });
      }
    }
  });
  return out;
}

/** Sustainable income per run for each scenario, on shared pre-drawn paths. */
export function evaluateScenarios(scenarios: Scenario[], paths: MarketPaths, onEach?: (done: number) => void): Float64Array[] {
  return scenarios.map((sc, i) => {
    const r = simulate(sc, { paths, lean: true });
    onEach?.(i + 1);
    return r.sustainableIncome;
  });
}

export function score(incomes: ArrayLike<number>, target: number, objective: Objective, risk = SAFE_RISK): Score {
  const sorted = Float64Array.from(incomes).sort();
  let below = 0;
  for (let i = 0; i < sorted.length && sorted[i] < target; i++) below++;
  const median = percentileSorted(sorted, 0.5);
  const safe = percentileSorted(sorted, risk);
  return { median, safe, shortfall: sorted.length ? below / sorted.length : 1, objective: objective === 'median' ? median : safe };
}

/**
 * Runs for the quick pass: up to settings.coarseRuns, scaled down for large
 * searches (to about 400,000 plan-runs in total), but never below 500.
 */
export function coarseRunsFor(s: Scenario, o: OptimizerSettings, candidateCount: number): number {
  const budget = Math.round(400_000 / Math.max(1, candidateCount) / 100) * 100;
  return Math.min(s.settings.runs, o.coarseRuns, Math.max(500, budget));
}

/** Margin on the coarse pass, so borderline plans still get a full-run check. */
const COARSE_MARGIN = 0.03;

const byObjective = (a: Scored, b: Scored) => b.objective - a.objective || a.shortfall - b.shortfall;
const byShortfall = (a: Scored, b: Scored) => a.shortfall - b.shortfall || b.objective - a.objective;

/** Which coarse candidates to rerun at the full run count (indexes into `coarse`). */
export function pickForRefinement(coarse: Scored[], mode: OptMode, maxShortfall: number): number[] {
  const idx = coarse.map((_, i) => i);
  const pick = new Set<number>();
  const near = (i: number) => coarse[i].shortfall <= maxShortfall + COARSE_MARGIN;
  const addBest = (group: number[], n: number) => {
    const ok = group.filter(near).sort((a, b) => byObjective(coarse[a], coarse[b]));
    ok.slice(0, n).forEach((i) => pick.add(i));
    // Always include the lowest-shortfall plans too, in case nothing passes at full runs.
    [...group].sort((a, b) => byShortfall(coarse[a], coarse[b])).slice(0, 2).forEach((i) => pick.add(i));
  };
  if (mode === 'bestMix') addBest(idx, 8);
  else {
    const levels = new Map<number, number[]>();
    for (const i of idx) levels.set(coarse[i].level, [...(levels.get(coarse[i].level) ?? []), i]);
    for (const group of levels.values()) addBest(group, 2);
  }
  return [...pick];
}

/** Choose the answer from full-run scores. */
export function select(
  s: Scenario,
  o: OptimizerSettings,
  coarse: Scored[],
  refined: Scored[],
  current: Score,
  fullRuns: number,
): OptimizerOutcome {
  const X = s.analysis.maxShortfall;
  const feasible = (c: Scored) => c.shortfall <= X + EPS;
  let best: Scored;
  let rows: Scored[];
  let limitNotBinding = false;
  if (o.mode === 'bestMix') {
    const ok = refined.filter(feasible).sort(byObjective);
    rows = (ok.length ? ok : [...refined].sort(byShortfall)).slice(0, 5);
    best = rows[0];
    // Not binding if the plan that scores best ignoring the limit already meets it.
    const unconstrained = [...coarse].sort(byObjective)[0];
    limitNotBinding = ok.length > 0 && unconstrained.shortfall <= X + EPS;
  } else {
    const levels = new Map<number, Scored[]>();
    for (const c of refined) levels.set(c.level, [...(levels.get(c.level) ?? []), c]);
    rows = [...levels.keys()]
      .sort((a, b) => a - b)
      .map((lv) => {
        const group = levels.get(lv)!;
        const ok = group.filter(feasible).sort(byObjective);
        return ok.length ? ok[0] : [...group].sort(byShortfall)[0];
      });
    best = rows.find(feasible) ?? [...rows].sort(byShortfall)[0];
  }
  return {
    mode: o.mode,
    objective: o.objective,
    maxShortfall: X,
    target: s.analysis.targetIncome,
    feasible: feasible(best),
    best,
    rows,
    limitNotBinding,
    coarse,
    current,
    coarseRuns: coarseRunsFor(s, o, coarse.length),
    fullRuns,
    candidatesTested: coarse.length,
  };
}

/** Single-threaded optimizer (used by tests; the app runs the same steps across workers). */
export function optimizeSync(s: Scenario, o: OptimizerSettings): OptimizerOutcome {
  const target = s.analysis.targetIncome;
  const candidates = buildCandidates(s, o);
  const coarseRuns = coarseRunsFor(s, o, candidates.length);
  const coarseIncomes = evaluateScenarios(candidates.map((c) => applyCandidate(s, c)), generatePaths(s, 0, coarseRuns));
  const coarse = candidates.map((c, i) => ({ ...c, ...score(coarseIncomes[i], target, o.objective) }));
  const pick = pickForRefinement(coarse, o.mode, s.analysis.maxShortfall);
  const fullIncomes = evaluateScenarios([...pick.map((i) => applyCandidate(s, candidates[i])), s], generatePaths(s, 0, s.settings.runs));
  const refined = pick.map((i, k) => ({ ...candidates[i], ...score(fullIncomes[k], target, o.objective) }));
  const current = score(fullIncomes[pick.length], target, o.objective);
  return select(s, o, coarse, refined, current, s.settings.runs);
}

export function defaultOptimizerSettings(s: Scenario): OptimizerSettings {
  const t = s.timeline;
  const c = s.contributions.amount;
  return {
    mode: 'bestMix',
    objective: 'median',
    includeGlide: false,
    retirementMin: Math.max(t.currentAge, t.retirementAge - 10),
    retirementMax: Math.min(t.planToAge - 1, t.retirementAge + 5),
    contributionMin: 0,
    contributionMax: c > 0 ? c * 2 : s.contributions.frequency === 'monthly' ? 4000 : 50_000,
    coarseRuns: 1000,
  };
}
