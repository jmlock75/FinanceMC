import { useEffect, useState, type ReactNode } from 'react';
import { ASSETS, type Allocation, type Scenario, type WithdrawalRule } from '../engine/types';
import { ASSET_LABELS } from '../params';
import { NumberField, SelectField, Switch, type FieldContext } from './Fields';
import { InfoTip } from './InfoTip';
import { ANNUITY_PRICING, annuityPayoutRate } from '../engine/annuityPricing';
import { SOCIAL_SECURITY, socialSecurityAnnualIncome, socialSecurityFactor } from '../engine/socialSecurity';
import { money } from '../format';

type Scope = 'plan' | 'shared';
const SCOPE_LABEL: Record<Scope, string> = { plan: 'This strategy', shared: 'Shared' };

/** Marks a per-strategy field inside a shared section. */
const PlanTag = () => (
  <span className="scope plan field-tag" title="Set separately for each strategy">
    This strategy
  </span>
);

/** Marks a shared field inside a per-strategy section. */
const SharedTag = () => (
  <span className="scope shared field-tag" title="Same for all strategies">
    Shared
  </span>
);

function Section({ title, children, open = false, scope, multi }: { title: string; children: ReactNode; open?: boolean; scope?: Scope; multi?: boolean }) {
  return (
    <details className="section" open={open}>
      <summary>
        {title}
        {multi && scope && <span className={`scope ${scope === 'plan' ? 'plan' : 'shared'}`}>{SCOPE_LABEL[scope]}</span>}
      </summary>
      <div className="content">{children}</div>
    </details>
  );
}

function SubGroup({ title, enabled, onToggle, children }: { title: string; enabled: boolean; onToggle: (v: boolean) => void; children: ReactNode }) {
  return (
    <div className={`subgroup${enabled ? '' : ' disabled'}`}>
      <div className="subgroup-head">
        <span>{title}</span>
        <div className="segmented onoff" role="group" aria-label={title}>
          <button aria-pressed={!enabled} onClick={() => onToggle(false)}>
            Off
          </button>
          <button aria-pressed={enabled} onClick={() => onToggle(true)}>
            On
          </button>
        </div>
      </div>
      {children}
    </div>
  );
}

function AllocationTotal({ a }: { a: Allocation }) {
  const total = ASSETS.reduce((s, id) => s + a[id], 0);
  const ok = Math.abs(total - 1) < 1e-6;
  return <div className={`alloc-total${ok ? '' : ' bad'}`}>Total: {+(total * 100).toFixed(2)}%{ok ? '' : ' (must be 100%)'}</div>;
}

function CorrelationInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);
  const bad = !(Number.isFinite(Number(draft)) && Math.abs(Number(draft)) <= 1 && draft.trim() !== '');
  return (
    <input
      value={draft}
      inputMode="decimal"
      style={bad ? { borderColor: 'var(--danger)' } : undefined}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        setDraft(e.target.value);
        const n = Number(e.target.value);
        if (e.target.value.trim() !== '' && Number.isFinite(n) && Math.abs(n) <= 1) onCommit(n);
      }}
    />
  );
}

const SHORT: Record<string, string> = { usStocks: 'US', intlStocks: 'Intl', bonds: 'Bonds', cash: 'Cash' };

function CorrelationMatrix({ ctx }: { ctx: FieldContext }) {
  const m = ctx.scenario.market.correlations;
  const set = (i: number, j: number, v: number) => {
    const next = m.map((row) => [...row]);
    next[i][j] = v;
    next[j][i] = v;
    ctx.update('market.correlations', next);
  };
  return (
    <div className="field">
      <span className="field-label">
        Correlations
        <InfoTip label="Correlations">
          <h4>Correlations between assets</h4>
          <p>How closely two assets move together, from −1 (opposite) to 1 (in lockstep). Monthly returns are drawn jointly with these correlations, so diversification is modeled realistically.</p>
          <p className="ref">Defaults: US–international stocks 0.8 (they have moved more closely together since the 2000s), stocks–bonds 0.2, cash 0. The stock–bond correlation swings by era: about +0.35 in 1970–99, −0.3 in 2000–22 and positive again since 2022, so 0.2 leans cautious (Alpha Architect; Dimensional; Morningstar).</p>
        </InfoTip>
      </span>
      <table className="corr-table">
        <thead>
          <tr>
            <th />
            {ASSETS.map((id) => (
              <th key={id}>{SHORT[id]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ASSETS.map((rowId, i) => (
            <tr key={rowId}>
              <th>{SHORT[rowId]}</th>
              {ASSETS.map((colId, j) => (
                <td key={colId}>{j > i ? <CorrelationInput value={m[i][j]} onCommit={(v) => set(i, j, v)} /> : <div className="diag">{i === j ? '1' : m[i][j]}</div>}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Calculated Social Security benefit at the chosen start age. */
function SocialSecurityIncome({ s }: { s: Scenario }) {
  const ss = s.socialSecurity;
  const valid = Number.isInteger(ss.startAge) && ss.startAge >= SOCIAL_SECURITY.earliestAge && ss.startAge <= SOCIAL_SECURITY.latestAge;
  if (!valid) return <p className="field-error">Benefits can start from age {SOCIAL_SECURITY.earliestAge} to {SOCIAL_SECURITY.latestAge}.</p>;
  const factor = socialSecurityFactor(ss.startAge);
  return (
    <p className="hint">
      Starting at {ss.startAge}: <b>{money(socialSecurityAnnualIncome(ss), false)}/yr</b> in today’s dollars ({Math.round(factor * 100)}% of the full benefit), rising with inflation.
      {ss.startAge < s.timeline.retirementAge ? ' Benefits received before you retire are added to your savings.' : ''}
      {ss.startAge > s.timeline.retirementAge ? ` From retirement at ${s.timeline.retirementAge} until ${ss.startAge}, your savings pay everything.` : ''}
    </p>
  );
}

const GRID_STARTS = [55, 60, 65, 70, 75, 80, 85, 90];
const GRID_DEFERRALS = [0, 5, 10, 15, 20, 25, 30];

/** Calculated annuity income, with the payout-rate grid in its tooltip. */
function AnnuityIncome({ s }: { s: Scenario }) {
  const a = s.annuity;
  const deferral = a.startAge - a.purchaseAge;
  const valid = deferral >= 0 && deferral <= ANNUITY_PRICING.maxDeferralYears;
  const growth = a.inflationAdjusted ? Math.max(0, s.market.inflation.mean) : 0;
  const rate = valid ? annuityPayoutRate(a.purchaseAge, a.startAge, growth) : NaN;
  const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
  return (
    <div className="field">
      <span className="field-label">
        Income per year
        <InfoTip label="Income per year" wide>
          <h4>How the income is calculated</h4>
          <p>
            Income = cost × payout rate. The payout rate depends on the age income starts and how many years you wait after buying. Waiting longer pays more, because the insurer invests your money longer and some buyers won’t live to collect.
          </p>
          <p className="dist">
            Yearly payout as % of cost{a.inflationAdjusted ? `, inflation-protected (income rises ${pct(growth)}/yr)` : ', fixed dollars'}
          </p>
          <table className="grid-table">
            <thead>
              <tr>
                <th>Starts at ↓ / years waited →</th>
                {GRID_DEFERRALS.map((d) => (
                  <th key={d}>{d}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {GRID_STARTS.map((start) => (
                <tr key={start}>
                  <th>{start}</th>
                  {GRID_DEFERRALS.map((d) => (
                    <td key={d} className={valid && start === a.startAge && d === deferral ? 'hl' : undefined}>
                      {(annuityPayoutRate(start - d, start, growth) * 100).toFixed(1)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="ref">
            Approximation of a life-only annuity (payments stop at death, no refund), unisex. Assumes buyer mortality with a typical lifespan of about 90, improving 1%/yr, and insurer interest of 4.5% (4% while you wait). Calibrated to typical 2025–26 quotes, such as about 7.3% for an immediate annuity at 65. Real quotes vary with interest rates, sex, health and the insurer: get a quote before buying.
          </p>
        </InfoTip>
      </span>
      <div className="computed">
        {valid ? (
          <>
            <b>{money(a.premium * rate, false)}</b>
            <span className="sub">{pct(rate)} of cost per year</span>
          </>
        ) : (
          <span className="field-error">Income must start 0–{ANNUITY_PRICING.maxDeferralYears} years after buying</span>
        )}
      </div>
    </div>
  );
}

const RULE_HELP: Record<WithdrawalRule, string> = {
  fixedReal: 'Spend the same amount every year in today’s dollars (raised with inflation). Predictable, but can run out in bad markets.',
  fixedPercent: 'Spend a fixed share of the balance each year. Never runs out, but spending swings with the market.',
  guardrails: 'Start at a set rate and keep spending steady, but cut it after bad years and raise it after good ones when the withdrawal rate drifts too far.',
};

export function InputPanel({ ctx, multi = false }: { ctx: FieldContext; multi?: boolean }) {
  const s: Scenario = ctx.scenario;
  const { update } = ctx;
  const cat = s.catastrophes;
  const rule = s.withdrawals.rule;

  return (
    <div>
      <Section title="Timeline" scope="shared" multi={multi} open>
        <div className="grid2">
          <NumberField path="timeline.currentAge" ctx={ctx} />
          <NumberField path="timeline.startingBalance" ctx={ctx} />
          <NumberField path="timeline.planToAge" ctx={ctx} />
        </div>
      </Section>

      <Section title="Pre-retirement saving" scope="plan" multi={multi} open>
        <div className="grid2">
          <NumberField path="contributions.amount" ctx={ctx} />
          <NumberField path="contributions.realGrowth" ctx={ctx} />
        </div>
        {s.contributions.realGrowth > 0.03 + 1e-9 && (
          <p className="field-warn" role="status">
            Note: contributions already rise with inflation, and this increase comes <b>on top of that</b>. With your {(s.market.inflation.mean * 100).toFixed(1)}% inflation assumption, {(s.contributions.realGrowth * 100).toFixed(1)}% here means contributions rise about{' '}
            {(((1 + s.contributions.realGrowth) * (1 + s.market.inflation.mean) - 1) * 100).toFixed(1)}% a year in actual dollars, which roughly doubles them every {Math.round(Math.log(2) / Math.log((1 + s.contributions.realGrowth) * (1 + s.market.inflation.mean)))} years.
          </p>
        )}
      </Section>

      <Section title="Retirement" scope="plan" multi={multi} open>
        <div className="grid2">
          <NumberField path="timeline.retirementAge" ctx={ctx} />
        </div>
        <SelectField
          label="Withdrawal rule"
          help={
            <>
              {(Object.keys(RULE_HELP) as WithdrawalRule[]).map((r) => (
                <p key={r}>
                  <b>{{ fixedReal: 'Fixed dollars', fixedPercent: 'Fixed percent', guardrails: 'Guardrails' }[r]}:</b> {RULE_HELP[r]}
                </p>
              ))}
            </>
          }
          value={rule}
          options={[
            { value: 'fixedReal', label: 'Fixed dollars (inflation-adjusted)' },
            { value: 'fixedPercent', label: 'Fixed percent of balance' },
            { value: 'guardrails', label: 'Guardrails' },
          ]}
          onChange={(v) => update('withdrawals.rule', v)}
        />
        <p className="hint">{RULE_HELP[rule]}</p>
        <div className="grid2">
          {rule === 'fixedReal' && <NumberField path="withdrawals.fixedRealAmount" ctx={ctx} />}
          {rule === 'fixedPercent' && <NumberField path="withdrawals.fixedPercent" ctx={ctx} />}
          {rule === 'guardrails' && (
            <>
              <NumberField path="withdrawals.guardrails.initialRate" ctx={ctx} />
              <NumberField path="withdrawals.guardrails.band" ctx={ctx} />
              <NumberField path="withdrawals.guardrails.adjustment" ctx={ctx} />
            </>
          )}
        </div>
        <p className="hint">
          {rule === 'fixedReal'
            ? s.socialSecurity.enabled
              ? 'Your total spending: Social Security (below) covers part of it and your savings pay the rest. Subtract any pension.'
              : 'Social Security is off, so enter what your savings must cover after Social Security and any pension.'
            : 'Social Security and any annuity income are spent on top of this withdrawal.'}
        </p>
      </Section>

      <Section title="Social Security" scope="shared" multi={multi} open>
        <SubGroup title="Include Social Security" enabled={s.socialSecurity.enabled} onToggle={(v) => update('socialSecurity.enabled', v)}>
          <div className="grid2">
            <NumberField path="socialSecurity.benefitAtFullAge" ctx={ctx} />
            <NumberField path="socialSecurity.startAge" ctx={ctx} tag={multi ? <PlanTag /> : undefined} />
          </div>
          <SocialSecurityIncome s={s} />
        </SubGroup>
      </Section>

      <Section title="Portfolio" scope="plan" multi={multi} open>
        <p className="hint">How much goes in each asset, and the median yearly return you expect from it. Hover the ~ icons for historical figures.{multi ? ' Median returns are marked Shared: they’re the same for all strategies.' : ''}</p>
        <div className="grid2">
          {ASSETS.map((id) => (
            <div key={id} style={{ display: 'contents' }}>
              <NumberField path={`portfolio.allocation.${id}`} ctx={ctx} />
              <NumberField path={`market.assets.${id}.median`} ctx={ctx} label="Median return" tag={multi ? <SharedTag /> : undefined} />
            </div>
          ))}
        </div>
        <AllocationTotal a={s.portfolio.allocation} />
        <div className="grid2">
          <SelectField
            label="Rebalancing"
            help={<p>How often the portfolio is reset to its target mix. Without rebalancing, the mix drifts toward whatever has grown most.</p>}
            value={s.portfolio.rebalance}
            options={[
              { value: 'annual', label: 'Annual' },
              { value: 'quarterly', label: 'Quarterly' },
              { value: 'none', label: 'None' },
            ]}
            onChange={(v) => update('portfolio.rebalance', v)}
          />
          <NumberField path="portfolio.annualFee" ctx={ctx} />
        </div>
        <SubGroup title="Glide path (shift mix with age)" enabled={s.portfolio.glidePath.enabled} onToggle={(v) => update('portfolio.glidePath.enabled', v)}>
          <p className="hint">The target mix moves in a straight line from the allocation above to this end allocation.{s.portfolio.rebalance === 'none' ? ' With no rebalancing, only new contributions follow it.' : ''}</p>
          <div className="grid2">
            <NumberField path="portfolio.glidePath.startAge" ctx={ctx} />
            <NumberField path="portfolio.glidePath.endAge" ctx={ctx} />
            {ASSETS.map((id) => (
              <NumberField key={id} path={`portfolio.glidePath.endAllocation.${id}`} ctx={ctx} label={`End: ${ASSET_LABELS[id]}`} />
            ))}
          </div>
          <AllocationTotal a={s.portfolio.glidePath.endAllocation} />
        </SubGroup>
      </Section>

      <Section title="Annuity" scope="plan" multi={multi}>
        <SubGroup title="Buy an annuity" enabled={s.annuity.enabled} onToggle={(v) => update('annuity.enabled', v)}>
          <p className="hint">Pay a lump sum from the portfolio at one age for guaranteed lifetime income starting then or up to 30 years later.</p>
          <div className="grid2">
            <NumberField path="annuity.purchaseAge" ctx={ctx} />
            <NumberField path="annuity.startAge" ctx={ctx} />
            <NumberField path="annuity.premium" ctx={ctx} />
            <AnnuityIncome s={s} />
          </div>
          <Switch checked={s.annuity.inflationAdjusted} onChange={(v) => update('annuity.inflationAdjusted', v)} label="Inflation protection (income rises with prices)" />
          <p className="hint">
            {s.withdrawals.rule === 'fixedReal'
              ? 'With fixed-dollar spending, the annuity covers part of your yearly spending and the portfolio pays the rest.'
              : 'With this withdrawal rule, annuity income is spent on top of the portfolio withdrawal.'}
          </p>
        </SubGroup>
      </Section>

      <Section title="Life events (catastrophes)" scope="shared" multi={multi}>
        <Switch checked={cat.enabled} onChange={(v) => update('catastrophes.enabled', v)} label="Include random life events" />
        <p className="hint">Sudden costs and income interruptions, each with its own odds. Market crashes are already part of normal volatility.</p>
        <div style={cat.enabled ? undefined : { opacity: 0.45, pointerEvents: 'none' }}>
          <div className="content" style={{ padding: 0 }}>
            <SubGroup title="Unplanned expense" enabled={cat.unplannedExpense.enabled} onToggle={(v) => update('catastrophes.unplannedExpense.enabled', v)}>
              <p className="hint">Medical bills, home or car repairs, helping family and other one-off costs, paid from the portfolio.</p>
              <div className="grid2">
                <NumberField path="catastrophes.unplannedExpense.annualProbability" ctx={ctx} />
                <NumberField path="catastrophes.unplannedExpense.medianCost" ctx={ctx} />
                <NumberField path="catastrophes.unplannedExpense.spread" ctx={ctx} />
              </div>
            </SubGroup>
            <SubGroup title="Job loss" enabled={cat.jobLoss.enabled} onToggle={(v) => update('catastrophes.jobLoss.enabled', v)}>
              <div className="grid2">
                <NumberField path="catastrophes.jobLoss.annualProbability" ctx={ctx} />
                <NumberField path="catastrophes.jobLoss.meanMonths" ctx={ctx} />
              </div>
            </SubGroup>
            <SubGroup title="Disability" enabled={cat.disability.enabled} onToggle={(v) => update('catastrophes.disability.enabled', v)}>
              <div className="grid2">
                <NumberField path="catastrophes.disability.annualProbability" ctx={ctx} />
                <NumberField path="catastrophes.disability.meanYears" ctx={ctx} />
                <NumberField path="catastrophes.disability.annualDraw" ctx={ctx} />
              </div>
            </SubGroup>
            <SubGroup title="Late-life care" enabled={cat.lateLifeCare.enabled} onToggle={(v) => update('catastrophes.lateLifeCare.enabled', v)}>
              <div className="grid2">
                <NumberField path="catastrophes.lateLifeCare.startAge" ctx={ctx} />
                <NumberField path="catastrophes.lateLifeCare.annualProbability" ctx={ctx} />
                <NumberField path="catastrophes.lateLifeCare.annualCost" ctx={ctx} />
                <NumberField path="catastrophes.lateLifeCare.meanYears" ctx={ctx} />
              </div>
            </SubGroup>
          </div>
        </div>
      </Section>

      <Section title="Market assumptions" scope="shared" multi={multi}>
        <p className="hint">How much each asset’s return swings from year to year (median returns are set under Portfolio). Hover the ~ icons to see each random variable.</p>
        <div className="grid2">
          {ASSETS.map((id) => (
            <NumberField key={id} path={`market.assets.${id}.volatility`} ctx={ctx} label={`${ASSET_LABELS[id]} volatility`} />
          ))}
        </div>
        <CorrelationMatrix ctx={ctx} />
        <div className="subgroup">
          <div className="subgroup-head">Inflation</div>
          <div className="grid2">
            <NumberField path="market.inflation.mean" ctx={ctx} />
            <NumberField path="market.inflation.persistence" ctx={ctx} />
            <NumberField path="market.inflation.shockSd" ctx={ctx} />
            <NumberField path="market.inflation.initial" ctx={ctx} />
          </div>
        </div>
      </Section>

      <Section title="Simulation" scope="shared" multi={multi}>
        <div className="grid2" style={{ alignItems: 'start' }}>
          <NumberField path="settings.runs" ctx={ctx} />
          <div className="field" style={{ alignContent: 'start' }}>
            <NumberField path="settings.seed" ctx={ctx} />
            <button className="btn small" style={{ marginTop: 4, justifySelf: 'start' }} onClick={() => update('settings.seed', 1000 + Math.floor(Math.random() * 9000))}>
              New random seed
            </button>
          </div>
        </div>
      </Section>
    </div>
  );
}
