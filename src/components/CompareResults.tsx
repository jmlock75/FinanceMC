/** Side-by-side comparison of up to four strategies (SPEC §8). */
import type { ReactNode } from 'react';
import type { Scenario } from '../engine/types';
import type { SimulationView } from '../engine/view';
import { pairedComparison } from '../engine/summary';
import { money, percent } from '../format';
import { SAFE_RISK } from '../engine/summary';
import type { Workspace, Strategy } from '../state/workspace';
import type { StrategyResult } from '../state/useSimulation';
import type { Display } from '../charts/FanChart';
import { strategyColor, useTheme } from '../charts/EChart';
import { CompareBalanceChart, CompareOutcomeChart, CompareSpendingChart, type CompareSeries } from '../charts/CompareCharts';
import { InfoTip } from './InfoTip';
import { annuityAnnualIncome } from '../engine/annuityPricing';
import { socialSecurityAnnualIncome } from '../engine/socialSecurity';

const pct = (v: number) => `${+(v * 100).toFixed(1)}%`;

function mix(a: Scenario['portfolio']['allocation']): string {
  return `${pct(a.usStocks + a.intlStocks)} / ${pct(a.bonds)} / ${pct(a.cash)}`;
}

type Cell = { text: string; sub?: string; value?: number };
interface Row {
  label: string;
  help?: ReactNode;
  cells: Cell[];
  /** Which direction is better, for highlighting the best value. */
  better?: 'higher' | 'lower';
}

function planRows(scenarios: Scenario[]): Row[] {
  return [
    { label: 'Retirement age', cells: scenarios.map((s) => ({ text: String(s.timeline.retirementAge) })) },
    {
      label: 'Pre-retirement saving',
      cells: scenarios.map((s) => ({
        text: `${money(s.contributions.amount)}/${s.contributions.frequency === 'monthly' ? 'mo' : 'yr'}`,
        sub: s.contributions.realGrowth ? `Increases ${pct(s.contributions.realGrowth)}/yr + inflation` : undefined,
      })),
    },
    {
      label: 'Retirement spending',
      cells: scenarios.map((s) => {
        const w = s.withdrawals;
        if (w.rule === 'fixedReal') return { text: `${money(w.fixedRealAmount)}/yr`, sub: 'Fixed dollars' };
        if (w.rule === 'fixedPercent') return { text: `${pct(w.fixedPercent)} of balance`, sub: 'Fixed percent' };
        return { text: `${pct(w.guardrails.initialRate)} to start`, sub: `Guardrails ±${pct(w.guardrails.band)}` };
      }),
    },
    {
      label: 'Stocks / bonds / cash',
      cells: scenarios.map((s) => {
        const g = s.portfolio.glidePath;
        return { text: mix(s.portfolio.allocation), sub: g.enabled ? `→ ${mix(g.endAllocation)} by ${g.endAge}` : undefined };
      }),
    },
    { label: 'Fee', cells: scenarios.map((s) => ({ text: pct(s.portfolio.annualFee) })) },
    {
      label: 'Social Security',
      cells: scenarios.map((s) =>
        s.socialSecurity.enabled ? { text: `From ${s.socialSecurity.startAge}`, sub: `${money(socialSecurityAnnualIncome(s.socialSecurity))}/yr` } : { text: 'Not included' },
      ),
    },
    {
      label: 'Annuity',
      cells: scenarios.map((s) => {
        const a = s.annuity;
        return a.enabled ? { text: `${money(a.premium)} at ${a.purchaseAge}`, sub: `${money(annuityAnnualIncome(a, s.market.inflation.mean))}/yr from ${a.startAge}` } : { text: 'None' };
      }),
    },
  ];
}

function outcomeRows(scenarios: Scenario[], views: (SimulationView | null)[], names: string[], display: Display): Row[] {
  const nominal = display === 'nominal';
  const plan = scenarios[0].timeline.planToAge;
  const cell = (v: SimulationView | null, f: (v: SimulationView) => number, fmt: (n: number) => string): Cell => {
    if (!v) return { text: '–' };
    const n = f(v);
    return { text: fmt(n), value: n };
  };
  const yr = (n: number) => `${money(n)}/yr`;
  const base = views[0];
  return [
    {
      label: '95% sustainable income',
      better: 'higher',
      help: <p>The highest steady yearly spending that lasts in 95% of runs, in today’s dollars.</p>,
      cells: views.map((v) => cell(v, (x) => x.metrics.safeIncome, yr)),
    },
    {
      label: 'Median sustainable income',
      better: 'higher',
      help: <p>In each run, the highest steady yearly spending (today’s dollars) that lasts from retirement to age {plan}. This is the median across runs.</p>,
      cells: views.map((v) => cell(v, (x) => x.metrics.medianSustainableIncome, yr)),
    },
    {
      label: 'Withdrawal plan success',
      better: 'higher',
      help: <p>Share of runs where the strategy’s withdrawal rule, and any life-event costs, never ran the portfolio dry before age {plan}.</p>,
      cells: views.map((v) => cell(v, (x) => x.metrics.successRate, (n) => percent(n, 1))),
    },
    {
      label: 'Median balance at retirement',
      help: <p>{nominal ? 'Nominal dollars (the actual amount in that year).' : 'Today’s dollars.'} Strategies that retire at different ages are measured at their own retirement age.</p>,
      cells: views.map((v) => cell(v, (x) => (nominal ? x.metrics.medianBalanceAtRetirementNominal : x.metrics.medianBalanceAtRetirement), money)),
    },
    {
      label: 'Median ending balance',
      help: <p>Balance left at age {plan} after the withdrawal rule, in {nominal ? 'nominal dollars (the actual amount in that year)' : 'today’s dollars'}. More isn’t always better: it can mean you spent less than you could have.</p>,
      cells: views.map((v) => cell(v, (x) => (nominal ? x.metrics.medianEndingBalanceNominal : x.metrics.medianEndingBalance), money)),
    },
    {
      label: `Run by run vs ${names[0]}`,
      help: (
        <>
          <p>Every strategy faces exactly the same simulated markets and life events, run for run. This shows how often each strategy’s sustainable income came out higher or lower than {names[0]}’s in the same run.</p>
          <p>Differences under $1/yr count as ties.</p>
        </>
      ),
      cells: views.map((v, i) => {
        if (i === 0) return { text: 'Baseline' };
        if (!v || !base) return { text: '–' };
        const c = pairedComparison(v.sustainableIncome, base.sustainableIncome);
        return { text: `Higher in ${percent(c.higher)}`, sub: `Lower in ${percent(c.lower)}` };
      }),
    },
  ];
}

function bestIndexes(row: Row): Set<number> {
  if (!row.better) return new Set();
  const vals = row.cells.map((c) => c.value).filter((v): v is number => v !== undefined && Number.isFinite(v));
  if (vals.length < 2) return new Set();
  const best = row.better === 'higher' ? Math.max(...vals) : Math.min(...vals);
  if (vals.every((v) => Math.abs(v - best) < 1e-9)) return new Set();
  const out = new Set<number>();
  row.cells.forEach((c, i) => c.value !== undefined && Math.abs(c.value - best) < 1e-9 && out.add(i));
  return out;
}

function RowView({ row }: { row: Row }) {
  const best = bestIndexes(row);
  const key = (c: Cell) => `${c.text}|${c.sub ?? ''}`;
  const same = !row.better && row.cells.every((c) => key(c) === key(row.cells[0]));
  return (
    <tr className={same ? 'same' : undefined}>
      <td>
        <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>
          {row.label}
          {row.help && (
            <InfoTip label={row.label}>
              <h4>{row.label}</h4>
              {row.help}
            </InfoTip>
          )}
        </span>
      </td>
      {row.cells.map((c, i) => (
        <td key={i} className={best.has(i) ? 'best' : undefined}>
          {c.text}
          {c.sub && <span className="sub">{c.sub}</span>}
        </td>
      ))}
    </tr>
  );
}

export function CompareResults({
  workspace,
  results,
  display,
  onSelect,
}: {
  workspace: Workspace;
  results: Record<string, StrategyResult>;
  display: Display;
  onSelect: (i: number) => void;
}) {
  const t = useTheme();
  const strategies: Strategy[] = workspace.strategies;
  const scenarios = strategies.map((s) => s.scenario);
  const views = strategies.map((s) => results[s.id]?.view ?? null);
  const names = scenarios.map((s) => s.name || 'Untitled');
  const series: CompareSeries[] = strategies
    .map((s, i) => ({ name: names[i], color: strategyColor(t, s.color), view: views[i], retirementAge: s.scenario.timeline.retirementAge }))
    .filter((x): x is CompareSeries => x.view !== null);

  return (
    <>
      <div className="card">
        <div className="card-head">
          <div>
            <h2>Strategies side by side</h2>
            <div className="desc">
              All strategies share the same situation, market assumptions and {scenarios[0].settings.runs.toLocaleString()} simulated runs, so differences come from the plan, not luck. Click a strategy’s name to edit it. ▲ marks the best value in a row.
            </div>
          </div>
        </div>
        <table className="compare-table">
          <thead>
            <tr>
              <th />
              {strategies.map((s, i) => (
                <th key={s.id} className={i === workspace.active ? 'active' : undefined}>
                  <button onClick={() => onSelect(i)} title={`Edit ${names[i]} in the sidebar`}>
                    <i className="swatch" style={{ background: strategyColor(t, s.color) }} />
                    {names[i]}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr className="group">
              <td colSpan={strategies.length + 1}>Plan</td>
            </tr>
            {planRows(scenarios).map((r) => (
              <RowView key={r.label} row={r} />
            ))}
            <tr className="group">
              <td colSpan={strategies.length + 1}>Outcomes</td>
            </tr>
            {outcomeRows(scenarios, views, names, display).map((r) => (
              <RowView key={r.label} row={r} />
            ))}
          </tbody>
        </table>
      </div>

      {series.length > 0 && (
        <>
          <CompareOutcomeChart series={series} risk={SAFE_RISK} />
          <CompareBalanceChart series={series} display={display} />
          <CompareSpendingChart series={series} display={display} />
        </>
      )}
    </>
  );
}
