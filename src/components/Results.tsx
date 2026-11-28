import type { ReactNode } from 'react';
import type { Scenario } from '../engine/types';
import type { SimulationView } from '../engine/view';
import { money, percent } from '../format';
import { FanChart, FanLegend, type Display } from '../charts/FanChart';
import { OutcomeChart } from '../charts/OutcomeChart';
import { socialSecurityAnnualIncome } from '../engine/socialSecurity';
import { SAFE_RISK } from '../engine/summary';
import { SpendingChart } from '../charts/SpendingChart';
import { useTheme } from '../charts/EChart';
import { InfoTip } from './InfoTip';
import { annuityAnnualIncome } from '../engine/annuityPricing';

function Metric({ label, value, sub, help }: { label: string; value: string; sub?: ReactNode; help: ReactNode }) {
  return (
    <div className="metric">
      <div className="label">
        {label}
        <InfoTip label={label}>
          <h4>{label}</h4>
          {help}
        </InfoTip>
      </div>
      <div className="value">{value}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}

const CAT_LABELS: Record<string, string> = {
  unplannedExpense: 'Unplanned expense',
  jobLoss: 'Job loss',
  disability: 'Disability',
  lateLifeCare: 'Late-life care',
};

function CatastropheCard({ view, scenario }: { view: SimulationView; scenario: Scenario }) {
  const m = view.metrics;
  if (!scenario.catastrophes.enabled) {
    return (
      <div className="card">
        <div className="card-head">
          <h2>Life events</h2>
        </div>
        <p className="status">Life events are turned off. Turn them on under “Life events” to include random costs and income interruptions.</p>
      </div>
    );
  }
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2>Life events</h2>
          <div className="desc">How often each event happened across all runs, and how much it mattered.</div>
        </div>
      </div>
      <table className="data-table">
        <thead>
          <tr>
            <th>Event</th>
            <th>Runs where it happened at least once</th>
          </tr>
        </thead>
        <tbody>
          {m.catastrophes.map((c) => (
            <tr key={c.type}>
              <td>{CAT_LABELS[c.type]}</td>
              <td>{scenario.catastrophes[c.type].enabled ? percent(c.shareOfRuns, 1) : 'Off'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="status" style={{ marginTop: 10 }}>
        Median sustainable income in runs with no life event: <b>{money(m.medianIncomeNoCatastrophe)}/yr</b>; with at least one: <b>{money(m.medianIncomeWithCatastrophe)}/yr</b>.
      </p>
    </div>
  );
}

function incomeNote(view: SimulationView, s: Scenario): string | undefined {
  const parts = [annuityNote(view, s), socialSecurityNote(s)].filter(Boolean);
  return parts.length ? parts.join(' ') : undefined;
}

function socialSecurityNote(s: Scenario): string | undefined {
  const ss = s.socialSecurity;
  return ss.enabled ? `Social Security: ${money(socialSecurityAnnualIncome(ss))}/yr in today’s dollars from age ${ss.startAge}.` : undefined;
}

function annuityNote(view: SimulationView, s: Scenario): string | undefined {
  const a = s.annuity;
  if (!a.enabled) return undefined;
  const base = `Annuity: ${money(a.premium)} at age ${a.purchaseAge} for ${money(annuityAnnualIncome(a, s.market.inflation.mean))}/yr from age ${a.startAge}${a.inflationAdjusted ? ', inflation-protected' : ', fixed in dollars'}.`;
  return view.annuityShortfallShare > 0
    ? `${base} In ${percent(view.annuityShortfallShare, 1)} of runs the portfolio couldn’t cover the full premium, so a smaller annuity was bought.`
    : base;
}

export function Results({ view, scenario, display }: { view: SimulationView; scenario: Scenario; display: Display }) {
  const t = useTheme();
  const m = view.metrics;
  const plan = scenario.timeline.planToAge;
  const nominal = display === 'nominal';
  return (
    <>
      <div className="metrics">
        <Metric
          label="Median balance at retirement"
          value={money(nominal ? m.medianBalanceAtRetirementNominal : m.medianBalanceAtRetirement)}
          sub={nominal ? 'Nominal dollars' : 'Today’s dollars'}
          help={<p>Median portfolio value at age {scenario.timeline.retirementAge}, {nominal ? 'in nominal dollars: the actual amount in that year' : 'adjusted for inflation into today’s dollars'}.</p>}
        />
        <Metric
          label="Median ending balance"
          value={money(nominal ? m.medianEndingBalanceNominal : m.medianEndingBalance)}
          sub={`${nominal ? 'Nominal dollars' : 'Today’s dollars'} · 10th percentile: ${money(nominal ? m.p10EndingBalanceNominal : m.p10EndingBalance)}`}
          help={<p>Median balance left at age {plan} after your withdrawal rule, {nominal ? 'in nominal dollars: the actual amount in that year' : 'in today’s dollars'}.</p>}
        />
        <Metric
          label="Median sustainable income"
          value={`${money(m.medianSustainableIncome)}/yr`}
          sub={`Lasts in half of runs${nominal ? ' · today’s dollars' : ''}`}
          help={<p>In each run, the highest steady yearly spending (today’s dollars) that lasts from retirement to age {plan}, counting Social Security and any annuity income. This is the median across runs: spending this much runs short half the time. It doesn’t depend on your withdrawal rule.</p>}
        />
        <Metric
          label="95% sustainable income"
          value={`${money(m.safeIncome)}/yr`}
          sub={`Lasts in 95% of runs${nominal ? ' · today’s dollars' : ''}`}
          help={<p>The highest steady yearly spending (today’s dollars) from retirement to age {plan} that lasts in 95% of runs, counting Social Security and any annuity income: only a 5% chance of running short. It doesn’t depend on your withdrawal rule.</p>}
        />
        <Metric
          label="Withdrawal plan success"
          value={percent(m.successRate, 1)}
          sub={`Never ran out before ${plan}`}
          help={<p>Share of runs where your chosen withdrawal rule, and any life-event costs, never ran the portfolio dry before age {plan}.</p>}
        />
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h2>Portfolio value by age</h2>
            <div className="desc">
              {display === 'real' ? 'In today’s dollars (adjusted for inflation).' : 'In nominal dollars (the actual amount in each future year).'} Shaded bands show where the middle 50% and 80% of runs fell.
            </div>
          </div>
        </div>
        <FanLegend color={t.series1} retirementAge={view.retirementAge} />
        <FanChart view={view} display={display} />
      </div>

      <OutcomeChart view={view} risk={SAFE_RISK} desired={scenario.withdrawals.rule === 'fixedReal' ? scenario.withdrawals.fixedRealAmount : undefined} />
      <SpendingChart view={view} annuityNote={incomeNote(view, scenario)} />
      <CatastropheCard view={view} scenario={scenario} />
    </>
  );
}
