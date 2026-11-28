import { describe, expect, it } from 'vitest';
import { defaultScenario } from '../engine/defaults';
import { simulate } from '../engine/simulate';
import { pairedComparison } from '../engine/summary';
import { mergeDefaults } from './persistence';
import { addStrategy, defaultWorkspace, deserialize, isPlanPath, MAX_STRATEGIES, removeStrategy, resetToDefaults, serialize, updateField, type Workspace } from './workspace';

describe('workspace', () => {
  it('classifies plan vs shared paths', () => {
    expect(isPlanPath('timeline.retirementAge')).toBe(true);
    expect(isPlanPath('portfolio.allocation.bonds')).toBe(true);
    expect(isPlanPath('annuity.enabled')).toBe(true);
    expect(isPlanPath('timeline.currentAge')).toBe(false);
    expect(isPlanPath('market.assets.usStocks.median')).toBe(false);
    expect(isPlanPath('settings.seed')).toBe(false);
    expect(isPlanPath('portfolioX')).toBe(false);
  });

  it('plan edits change only the active strategy; shared edits change all', () => {
    let w = addStrategy(defaultWorkspace());
    expect(w.active).toBe(1);
    w = updateField(w, 'withdrawals.fixedRealAmount', 50_000);
    w = updateField(w, 'market.inflation.mean', 0.025);
    expect(w.strategies[0].scenario.withdrawals.fixedRealAmount).toBe(defaultScenario().withdrawals.fixedRealAmount);
    expect(w.strategies[1].scenario.withdrawals.fixedRealAmount).toBe(50_000);
    expect(w.strategies.map((s) => s.scenario.market.inflation.mean)).toEqual([0.025, 0.025]);
  });

  it('caps at four strategies with fixed, unique colors', () => {
    let w = defaultWorkspace();
    for (let i = 0; i < 6; i++) w = addStrategy(w);
    expect(w.strategies).toHaveLength(MAX_STRATEGIES);
    expect(w.strategies.map((s) => s.color)).toEqual([0, 1, 2, 3]);
    expect(new Set(w.strategies.map((s) => s.scenario.name)).size).toBe(4);
    // Removing B keeps the others' colors; a new strategy reuses the free color.
    w = removeStrategy(w, 1);
    expect(w.strategies.map((s) => s.color)).toEqual([0, 2, 3]);
    w = addStrategy(w);
    expect(w.strategies.map((s) => s.color)).toEqual([0, 2, 3, 1]);
  });

  it('removing down to one strategy leaves compare mode', () => {
    let w: Workspace = { ...addStrategy(defaultWorkspace()), mode: 'compare' };
    w = removeStrategy(w, 0);
    expect(w.strategies).toHaveLength(1);
    expect(w.active).toBe(0);
    expect(w.mode).toBe('single');
  });

  it('reset restores shared inputs and the active plan, keeping other plans', () => {
    let w = updateField(defaultWorkspace(), 'contributions.amount', 1);
    w = addStrategy(w);
    w = updateField(w, 'contributions.amount', 2);
    w = updateField(w, 'timeline.startingBalance', 5);
    w = resetToDefaults(w);
    expect(w.strategies[0].scenario.contributions.amount).toBe(1);
    expect(w.strategies[1].scenario.contributions.amount).toBe(defaultScenario().contributions.amount);
    expect(w.strategies.map((s) => s.scenario.timeline.startingBalance)).toEqual([defaultScenario().timeline.startingBalance, defaultScenario().timeline.startingBalance]);
  });

  it('Social Security start age is per strategy; whether it is on and the benefit are shared', () => {
    let w = addStrategy(defaultWorkspace());
    w = updateField(w, 'socialSecurity.startAge', 70);
    w = updateField(w, 'socialSecurity.benefitAtFullAge', 40_000);
    expect(w.strategies.map((s) => s.scenario.socialSecurity.startAge)).toEqual([defaultScenario().socialSecurity.startAge, 70]);
    expect(w.strategies.map((s) => s.scenario.socialSecurity.benefitAtFullAge)).toEqual([40_000, 40_000]);
    const back = deserialize(JSON.parse(JSON.stringify(serialize(w))), mergeDefaults);
    expect(back.strategies.map((s) => s.scenario.socialSecurity.startAge)).toEqual([defaultScenario().socialSecurity.startAge, 70]);
  });

  it('plans saved before Social Security existed start with it off', () => {
    const old = serialize(defaultWorkspace()) as unknown as { base: Record<string, unknown> };
    delete old.base.socialSecurity;
    const w = deserialize(JSON.parse(JSON.stringify(old)), mergeDefaults);
    expect(w.strategies[0].scenario.socialSecurity.enabled).toBe(false);
    expect(deserialize(serialize(defaultWorkspace()), mergeDefaults).strategies[0].scenario.socialSecurity.enabled).toBe(true);
  });

  it('round-trips through serialization', () => {
    let w = addStrategy(defaultWorkspace());
    w = updateField(w, 'timeline.retirementAge', 62);
    w = updateField(w, 'name', 'Retire early');
    w = { ...w, mode: 'compare' };
    const back = deserialize(JSON.parse(JSON.stringify(serialize(w))), mergeDefaults);
    expect(back.mode).toBe('compare');
    expect(back.active).toBe(1);
    expect(back.strategies.map((s) => s.scenario)).toEqual(w.strategies.map((s) => s.scenario));
    expect(back.strategies.map((s) => s.color)).toEqual([0, 1]);
  });

  it('migrates an old single-scenario save', () => {
    const old = { ...defaultScenario(), name: 'My plan' } as Record<string, unknown>;
    delete old.annuity;
    const w = deserialize(old, mergeDefaults);
    expect(w.strategies).toHaveLength(1);
    expect(w.strategies[0].scenario.name).toBe('My plan');
    expect(w.strategies[0].scenario.annuity.enabled).toBe(false);
    expect(w.mode).toBe('single');
  });

  it('strategies face the same markets: identical before plans diverge', () => {
    let w = addStrategy(updateField(defaultWorkspace(), 'settings.runs', 300));
    w = updateField(w, 'withdrawals.fixedRealAmount', 40_000); // spending only differs in retirement
    const [a, b] = w.strategies.map((s) => simulate(s.scenario));
    const width = a.years + 1;
    const retireCol = a.retirementAge - a.ages[0];
    for (let r = 0; r < a.runs; r++) {
      for (let c = 0; c <= retireCol; c++) expect(b.balanceReal[r * width + c]).toBe(a.balanceReal[r * width + c]);
    }
    // Sustainable income ignores the withdrawal rule, so it is identical run for run.
    expect(Array.from(b.sustainableIncome)).toEqual(Array.from(a.sustainableIncome));
    expect(pairedComparison(b.sustainableIncome, a.sustainableIncome)).toEqual({ higher: 0, lower: 0 });
  });
});

describe('pairedComparison', () => {
  it('counts higher, lower and ties', () => {
    expect(pairedComparison([10, 5, 3, 3.5], [5, 10, 3, 3])).toEqual({ higher: 0.25, lower: 0.25 });
  });
});
