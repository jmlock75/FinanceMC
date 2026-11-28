/**
 * Workspace: up to four strategies that share one situation (ages, balance,
 * market, life events, goal, simulation settings) and differ only in their
 * plan (retirement age, saving, spending, portfolio, annuity). SPEC §8.
 *
 * Each strategy holds a full Scenario so the engine needs no changes; shared
 * fields are kept identical across strategies by `updateField`.
 */
import { defaultScenario } from '../engine/defaults';
import type { Scenario } from '../engine/types';
import { setIn } from '../params';

export const MAX_STRATEGIES = 4;

export interface Strategy {
  id: string;
  /** Categorical color slot 0..3, fixed for the life of the strategy. */
  color: number;
  scenario: Scenario;
}

export type ViewMode = 'single' | 'compare' | 'optimize';

export interface Workspace {
  strategies: Strategy[];
  /** Index of the strategy shown in the single view and edited in the sidebar. */
  active: number;
  mode: ViewMode;
}

/** Paths (and their children) that belong to one strategy. Everything else is shared. */
export const PLAN_PATHS = ['name', 'timeline.retirementAge', 'contributions', 'withdrawals', 'portfolio', 'annuity', 'socialSecurity.startAge'] as const;

export function isPlanPath(path: string): boolean {
  return PLAN_PATHS.some((p) => path === p || path.startsWith(`${p}.`));
}

export interface Plan {
  name: string;
  retirementAge: number;
  contributions: Scenario['contributions'];
  withdrawals: Scenario['withdrawals'];
  portfolio: Scenario['portfolio'];
  annuity: Scenario['annuity'];
  /** Age Social Security starts (the benefit amount is shared). */
  ssStartAge: number;
}

export function planOf(s: Scenario): Plan {
  return structuredClone({
    name: s.name,
    retirementAge: s.timeline.retirementAge,
    contributions: s.contributions,
    withdrawals: s.withdrawals,
    portfolio: s.portfolio,
    annuity: s.annuity,
    ssStartAge: s.socialSecurity.startAge,
  });
}

/** The shared situation from `base` with the given plan. */
export function withPlan(base: Scenario, plan: Plan): Scenario {
  const s = structuredClone(base);
  const p = structuredClone(plan);
  s.name = p.name;
  s.timeline.retirementAge = p.retirementAge;
  s.contributions = p.contributions;
  s.withdrawals = p.withdrawals;
  s.portfolio = p.portfolio;
  s.annuity = p.annuity;
  s.socialSecurity.startAge = p.ssStartAge;
  return s;
}

let idCounter = 0;
export const newId = () => `s${Date.now().toString(36)}${(idCounter++).toString(36)}`;

export function workspaceFrom(s: Scenario): Workspace {
  return { strategies: [{ id: newId(), color: 0, scenario: s }], active: 0, mode: 'single' };
}

export function defaultWorkspace(): Workspace {
  return workspaceFrom(defaultScenario());
}

/** Set a field. Plan fields change only the active strategy; shared fields change every strategy. */
export function updateField(w: Workspace, path: string, value: unknown): Workspace {
  const plan = isPlanPath(path);
  return {
    ...w,
    strategies: w.strategies.map((st, i) => (plan && i !== w.active ? st : { ...st, scenario: setIn(st.scenario, path, value) })),
  };
}

const LETTERS = 'ABCDEFGH';

function nextName(w: Workspace): string {
  const used = new Set(w.strategies.map((s) => s.scenario.name));
  for (const L of LETTERS) if (!used.has(`Strategy ${L}`)) return `Strategy ${L}`;
  return `Strategy ${w.strategies.length + 1}`;
}

/** Add a copy of the active strategy (new name, next free color) and make it active. */
export function addStrategy(w: Workspace): Workspace {
  if (w.strategies.length >= MAX_STRATEGIES) return w;
  const used = new Set(w.strategies.map((s) => s.color));
  let color = 0;
  while (used.has(color)) color++;
  const scenario = structuredClone(w.strategies[w.active].scenario);
  scenario.name = nextName(w);
  const strategies = [...w.strategies, { id: newId(), color, scenario }];
  return { ...w, strategies, active: strategies.length - 1 };
}

export function removeStrategy(w: Workspace, index: number): Workspace {
  if (w.strategies.length <= 1) return w;
  const strategies = w.strategies.filter((_, i) => i !== index);
  let active = w.active;
  if (index < active || active >= strategies.length) active = Math.max(0, active - 1);
  return { ...w, strategies, active, mode: strategies.length === 1 && w.mode === 'compare' ? 'single' : w.mode };
}

/** Reset the shared situation and the active strategy's plan to defaults; other strategies keep their plans. */
export function resetToDefaults(w: Workspace): Workspace {
  const d = defaultScenario();
  return {
    ...w,
    strategies: w.strategies.map((st, i) => ({
      ...st,
      scenario: i === w.active ? { ...d, name: st.scenario.name } : withPlan(d, planOf(st.scenario)),
    })),
  };
}

// ---- Serialization (share links and autosave) ----

export interface SerializedWorkspace {
  v: 3;
  active: number;
  mode: ViewMode;
  /** Shared situation (and the first strategy's plan). */
  base: Scenario;
  /** One entry per strategy, in order. */
  plans: { color: number; plan: Plan }[];
}

export function serialize(w: Workspace): SerializedWorkspace {
  return {
    v: 3,
    active: w.active,
    mode: w.mode,
    base: w.strategies[0].scenario,
    plans: w.strategies.map((s) => ({ color: s.color, plan: planOf(s.scenario) })),
  };
}

/**
 * Rebuild a workspace from saved data. `merge` fills in fields missing from
 * older saves. Accepts the v3 workspace format and the older single-scenario format.
 */
export function deserialize(data: unknown, merge: <T>(base: T, saved: unknown) => T): Workspace {
  const d = data as Partial<SerializedWorkspace> & Record<string, unknown>;
  if (d && d.v === 3 && d.base && Array.isArray(d.plans) && d.plans.length > 0) {
    const base = merge(defaultScenario(), d.base);
    // Saved before Social Security existed: those plans' spending already excluded it, so start with it off.
    if (!(d.base as unknown as Record<string, unknown>).socialSecurity) base.socialSecurity.enabled = false;
    const defaultPlan = planOf(defaultScenario());
    const seen = new Set<number>();
    const strategies = d.plans.slice(0, MAX_STRATEGIES).map((p) => {
      let color = Number.isInteger(p?.color) && p.color >= 0 && p.color < MAX_STRATEGIES && !seen.has(p.color) ? p.color : -1;
      if (color < 0) for (color = 0; seen.has(color); color++);
      seen.add(color);
      return { id: newId(), color, scenario: withPlan(base, merge(defaultPlan, p?.plan)) };
    });
    const active = Number.isInteger(d.active) && (d.active as number) >= 0 && (d.active as number) < strategies.length ? (d.active as number) : 0;
    const mode: ViewMode = d.mode === 'optimize' ? 'optimize' : d.mode === 'compare' && strategies.length > 1 ? 'compare' : 'single';
    return { strategies, active, mode };
  }
  const s = merge(defaultScenario(), data);
  if (data && typeof data === 'object' && !(data as Record<string, unknown>).socialSecurity) s.socialSecurity.enabled = false;
  return workspaceFrom(s);
}
