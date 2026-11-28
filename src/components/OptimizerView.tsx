/** Optimizer screen (SPEC §9): settings, run/cancel with progress, and results. */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { buildCandidates, coarseRunsFor, mixFor, type Candidate, type OptimizerOutcome, type OptimizerSettings, type OptMode, type Scored } from '../engine/optimize';
import { validateScenario } from '../engine/simulate';
import type { Scenario } from '../engine/types';
import { money, percent } from '../format';
import { OptimizerChart } from '../charts/OptimizerChart';
import { optimizerKey, type OptimizerState } from '../optimizer/useOptimizer';
import { NumberField, Switch, type FieldContext } from './Fields';
import { InfoTip } from './InfoTip';

const p0 = (v: number) => `${Math.round(v * 100)}%`;

/** "60% stocks / 35% bonds / 5% cash, moving to 30% stocks by 70" */
export function describeMix(s: Scenario, stockShare: number, glide: Candidate['glide']): string {
  const m = mixFor(s.portfolio.allocation, stockShare);
  const parts = [`${p0(stockShare)} stocks`, `${p0(m.bonds)} bonds`];
  if (m.cash > 0.0005) parts.push(`${p0(m.cash)} cash`);
  return parts.join(' / ') + (glide ? `, moving to ${p0(glide.endShare)} stocks by ${glide.endAge}` : '');
}

function describeCurrent(s: Scenario): string {
  const a = s.portfolio.allocation;
  const stocks = a.usStocks + a.intlStocks;
  const parts = [`${p0(stocks)} stocks`, `${p0(a.bonds)} bonds`];
  if (a.cash > 0.0005) parts.push(`${p0(a.cash)} cash`);
  const g = s.portfolio.glidePath;
  return parts.join(' / ') + (g.enabled ? `, moving to ${p0(g.endAllocation.usStocks + g.endAllocation.intlStocks)} stocks by ${g.endAge}` : '');
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Small number input for optimizer-only settings (not part of the scenario). */
function PlainNumber({ label, value, onChange, prefix, suffix, min, max, integer, help }: { label: string; value: number; onChange: (v: number) => void; prefix?: string; suffix?: string; min: number; max: number; integer?: boolean; help: ReactNode }) {
  const fmt = (v: number) => (prefix === '$' ? Math.round(v).toLocaleString('en-US') : String(v));
  const [draft, setDraft] = useState(fmt(value));
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!focused) {
      setDraft(fmt(value));
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, focused]);
  return (
    <label className="field">
      <span className="field-label">
        {label}
        <InfoTip label={label}>
          <h4>{label}</h4>
          {help}
        </InfoTip>
      </span>
      <span className={`input-wrap${error ? ' invalid' : ''}`}>
        {prefix && <span className="affix">{prefix}</span>}
        <input
          inputMode="decimal"
          value={draft}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            setDraft(e.target.value);
            const n = Number(e.target.value.replace(/[,$\s]/g, ''));
            if (e.target.value.trim() === '' || !Number.isFinite(n)) return setError('Enter a number');
            if (integer && !Number.isInteger(n)) return setError('Enter a whole number');
            if (n < min || n > max) return setError(`Between ${fmt(min)} and ${fmt(max)}`);
            setError(null);
            onChange(n);
          }}
        />
        {suffix && <span className="affix">&nbsp;{suffix}</span>}
      </span>
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

const MODE_HELP: Record<OptMode, string> = {
  bestMix: 'Keeps this strategy’s saving and retirement age, and finds the stock/bond mix with the best income that stays within your risk limit.',
  earliestRetirement: 'Finds the earliest retirement age that stays within your risk limit, using the best mix at each age.',
  leastSaving: 'Finds the smallest contribution that stays within your risk limit, using the best mix at each amount.',
};

function settingsErrors(s: Scenario, o: OptimizerSettings): string[] {
  const out: string[] = [];
  if (o.mode === 'earliestRetirement') {
    if (o.retirementMin > o.retirementMax) out.push('The “from” age must be at or before the “to” age.');
    if (o.retirementMax < s.timeline.currentAge || o.retirementMin >= s.timeline.planToAge) out.push(`Search ages must fall between your current age (${s.timeline.currentAge}) and the plan-to age (${s.timeline.planToAge}).`);
  }
  if (o.mode === 'leastSaving' && o.contributionMin >= o.contributionMax) out.push('The lowest contribution must be less than the highest.');
  return out;
}

function Headline({ outcome, s, describe }: { outcome: OptimizerOutcome; s: Scenario; describe: (c: Scored) => string }) {
  const b = outcome.best;
  const objWord = outcome.objective === 'median' ? 'Median sustainable income' : '95% sustainable income';
  const stats = (
    <>
      {objWord} <b>{money(b.objective)}/yr</b>; <b>{percent(b.shortfall, 1)}</b> chance of falling below {money(outcome.target)}/yr (your limit is {percent(outcome.maxShortfall, 1)}).
    </>
  );
  const freq = s.contributions.frequency === 'monthly' ? 'mo' : 'yr';
  if (!outcome.feasible) {
    const what = outcome.mode === 'earliestRetirement' ? 'No retirement age in the range you searched' : outcome.mode === 'leastSaving' ? 'No contribution in the range you searched' : 'No mix';
    return (
      <div className="banner error" style={{ marginBottom: 12 }}>
        <b>{what} meets your risk limit.</b> The closest is {outcome.mode === 'earliestRetirement' ? `retiring at ${b.retirementAge} with ` : outcome.mode === 'leastSaving' ? `saving ${money(b.contribution)}/${freq} with ` : ''}
        {describe(b)}: a {percent(b.shortfall, 1)} chance of falling below {money(outcome.target)}/yr, against your {percent(outcome.maxShortfall, 1)} limit. To close the gap, try needing less spending, a higher risk limit, more saving or a later retirement
        {outcome.mode === 'bestMix' ? '' : ', or widen the search range'}.
      </div>
    );
  }
  return (
    <div className="opt-headline">
      <div className="opt-answer">
        {outcome.mode === 'earliestRetirement' && <>Earliest retirement: <b>age {b.retirementAge}</b>, with </>}
        {outcome.mode === 'leastSaving' && <>Least saving: <b>{money(b.contribution, false)}/{freq}</b>, with </>}
        {outcome.mode === 'bestMix' && <>Best mix: </>}
        <b>{describe(b)}</b>
      </div>
      <div className="status" style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{stats}</div>
      {outcome.rows.length > 1 && b === outcome.rows[0] && outcome.mode !== 'bestMix' && (
        <p className="hint" style={{ marginTop: 6 }}>
          {outcome.mode === 'earliestRetirement'
            ? 'That’s the earliest age you searched, so an even earlier age might also work. Lower the “earliest age to try” to check.'
            : b.contribution > 0
              ? 'That’s the lowest amount you searched, so saving less might also work. Lower the “lowest contribution” to check.'
              : 'Even saving nothing more stays within your risk limit.'}
        </p>
      )}
      {outcome.limitNotBinding && (
        <p className="hint" style={{ marginTop: 6 }}>
          Your risk limit isn’t what decides this: the mix that scores best overall already stays within it. That usually points toward more stock, and it depends heavily on the median returns you’ve assumed.
        </p>
      )}
    </div>
  );
}

export function OptimizerView({
  scenario,
  strategyId,
  settings,
  onSettings,
  update,
  optimizer,
  onAdd,
  canAdd,
}: {
  scenario: Scenario;
  strategyId: string;
  settings: OptimizerSettings;
  onSettings: (o: OptimizerSettings) => void;
  update: FieldContext['update'];
  optimizer: OptimizerState;
  onAdd: (c: Candidate) => void;
  canAdd: boolean;
}) {
  const s = scenario;
  const set = <K extends keyof OptimizerSettings>(k: K, v: OptimizerSettings[K]) => onSettings({ ...settings, [k]: v });
  const errors = [...validateScenario(s), ...settingsErrors(s, settings)];
  const planCount = errors.length ? 0 : buildCandidates(s, settings).length;
  const freq = s.contributions.frequency === 'monthly' ? 'month' : 'year';
  const describe = useCallback((c: Scored) => describeMix(s, c.stockShare, c.glide), [s]);
  const res = optimizer.result && optimizer.result.strategyId === strategyId ? optimizer.result : null;
  const stale = res && res.key !== optimizerKey(s, settings);
  const outcome = res?.outcome;

  return (
    <>
      <div className="card">
        <div className="card-head">
          <div>
            <h2>Optimize “{s.name || 'Untitled'}”</h2>
            <div className="desc">
              Searches stock/bond mixes for this strategy. Every plan is measured with steady spending from retirement to age {s.timeline.planToAge}, against the same {s.settings.runs.toLocaleString()} simulated markets. Other settings (spending rule, annuity, fee, life events) stay as they are.
            </div>
          </div>
        </div>

        <div className="opt-form">
          <div className="field">
            <span className="field-label">Search for</span>
            <Segmented
              label="Search for"
              value={settings.mode}
              onChange={(v) => set('mode', v)}
              options={[
                { value: 'bestMix', label: 'Best mix' },
                { value: 'earliestRetirement', label: 'Earliest retirement' },
                { value: 'leastSaving', label: 'Least saving' },
              ]}
            />
            <p className="hint">{MODE_HELP[settings.mode]}</p>
          </div>

          {settings.mode === 'earliestRetirement' && (
            <div className="grid2 opt-range">
              <PlainNumber label="Earliest age to try" value={settings.retirementMin} onChange={(v) => set('retirementMin', v)} suffix="yrs" min={18} max={110} integer help={<p>The search tries every retirement age from this one up to the latest age below.</p>} />
              <PlainNumber label="Latest age to try" value={settings.retirementMax} onChange={(v) => set('retirementMax', v)} suffix="yrs" min={18} max={110} integer help={<p>The highest retirement age the search will consider.</p>} />
            </div>
          )}
          {settings.mode === 'leastSaving' && (
            <div className="grid2 opt-range">
              <PlainNumber label={`Lowest contribution per ${freq}`} value={settings.contributionMin} onChange={(v) => set('contributionMin', v)} prefix="$" min={0} max={1e7} help={<p>Initial annual contribution, in today’s dollars. About 15 evenly spaced amounts are tried between the lowest and highest.</p>} />
              <PlainNumber label={`Highest contribution per ${freq}`} value={settings.contributionMax} onChange={(v) => set('contributionMax', v)} prefix="$" min={1} max={1e7} help={<p>The most the search will consider saving.</p>} />
            </div>
          )}

          <div className="field">
            <span className="field-label">
              Make as high as possible
              <InfoTip label="Objective">
                <h4>What the optimizer maximizes</h4>
                <p><b>Median income:</b> the typical outcome. Tends to favor more stock.</p>
                <p><b>95% sustainable income:</b> the yearly spending that lasts in 95% of runs. Favors steadier mixes.</p>
              </InfoTip>
            </span>
            <Segmented
              label="Objective"
              value={settings.objective}
              onChange={(v) => set('objective', v)}
              options={[
                { value: 'median', label: 'Median income' },
                { value: 'safe', label: '95% sustainable income' },
              ]}
            />
          </div>

          <div className="grid2 opt-range">
            <NumberField path="analysis.targetIncome" ctx={{ scenario: s, update }} />
            <NumberField path="analysis.maxShortfall" ctx={{ scenario: s, update }} label="Risk limit: max chance of falling short" />
          </div>
          <Switch checked={settings.includeGlide} onChange={(v) => set('includeGlide', v)} label="Also try glide paths (shift from more to less stock over time)" />

          {errors.length > 0 && (
            <div className="banner error" style={{ margin: 0 }}>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {errors.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="opt-run">
            {optimizer.running ? (
              <>
                <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((optimizer.progress?.fraction ?? 0) * 100)}>
                  <div style={{ width: `${Math.round((optimizer.progress?.fraction ?? 0) * 100)}%` }} />
                </div>
                <span className="status">
                  {optimizer.progress?.phase === 'refine' ? `Checking the best plans with all ${s.settings.runs.toLocaleString()} runs…` : `Testing ${planCount.toLocaleString()} plans…`}
                </span>
                <button className="btn" onClick={optimizer.cancel}>
                  Cancel
                </button>
              </>
            ) : (
              <>
                <button className="btn primary" disabled={errors.length > 0} onClick={() => optimizer.run(s, settings, strategyId)}>
                  {res ? 'Run again' : 'Run optimizer'}
                </button>
                {planCount > 0 && <span className="status">Tests {planCount.toLocaleString()} plans with a quick pass ({coarseRunsFor(s, settings, planCount).toLocaleString()} runs), then rechecks the best with all runs.</span>}
              </>
            )}
          </div>
          {optimizer.error && <div className="banner error">{optimizer.error}</div>}
        </div>
      </div>

      {outcome && res && (
        <div className={stale ? 'stale' : undefined}>
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Result</h2>
                <div className="desc">
                  {stale ? 'Inputs changed since this run. Run again to update.' : `Tested ${outcome.candidatesTested.toLocaleString()} plans in ${(res.elapsedMs / 1000).toFixed(1)}s.`}
                </div>
              </div>
            </div>
            <Headline outcome={outcome} s={s} describe={describe} />
            <ResultTable outcome={outcome} s={s} describe={describe} onAdd={onAdd} canAdd={canAdd} />
          </div>
          <div className="card">
            <div className="card-head">
              <div>
                <h2>Every plan tested</h2>
                <div className="desc">
                  {outcome.mode === 'bestMix'
                    ? 'Each dot is one plan. Up is more income; left is less chance of falling short. The best plans sit toward the top-left, inside the shaded area.'
                    : `Each dot is one plan at one of the ${outcome.mode === 'earliestRetirement' ? 'retirement ages' : 'contribution amounts'} searched. Up is more income; left is less chance of falling short. The recommendation is the ${outcome.mode === 'earliestRetirement' ? 'earliest age' : 'smallest amount'} with a plan inside the shaded area, so it isn’t necessarily the highest dot.`}
                </div>
              </div>
            </div>
            <OptimizerChart outcome={outcome} describe={describe} currentLabel={describeCurrent(s)} />
          </div>
        </div>
      )}
    </>
  );
}

function ResultTable({ outcome, s, describe, onAdd, canAdd }: { outcome: OptimizerOutcome; s: Scenario; describe: (c: Scored) => string; onAdd: (c: Candidate) => void; canAdd: boolean }) {
  const X = outcome.maxShortfall;
  const levelHead = outcome.mode === 'earliestRetirement' ? 'Retire at' : outcome.mode === 'leastSaving' ? `Saving per ${s.contributions.frequency === 'monthly' ? 'month' : 'year'}` : null;
  const level = (c: Scored) => (outcome.mode === 'earliestRetirement' ? String(c.retirementAge) : money(c.contribution, false));
  const addTitle = canAdd ? 'Add this plan as a new strategy and compare it' : 'You already have 4 strategies. Remove one to add another.';
  return (
    <div className="table-scroll">
    <table className="compare-table opt-table">
      <thead>
        <tr>
          {levelHead && <th>{levelHead}</th>}
          <th style={{ textAlign: 'left' }}>Mix</th>
          <th>Median income</th>
          <th>
            95% income<span className="sub">lasts in 95% of runs</span>
          </th>
          <th>
            Falls short<span className="sub">of {money(outcome.target)}/yr</span>
          </th>
          <th />
        </tr>
      </thead>
      <tbody>
        {outcome.rows.map((c, i) => {
          const ok = c.shortfall <= X + 1e-9;
          const isBest = c === outcome.best;
          return (
            <tr key={i} className={ok ? undefined : 'same'}>
              {levelHead && <td style={{ color: 'var(--text-primary)', fontWeight: isBest ? 700 : 400 }}>{level(c)}</td>}
              <td style={{ textAlign: 'left', color: 'var(--text-primary)' }}>
                {describe(c)}
                {isBest && <span className={`tag ${outcome.feasible ? 'good' : ''}`}>{outcome.feasible ? 'Recommended' : 'Closest'}</span>}
              </td>
              <td className={outcome.objective === 'median' && isBest ? 'em' : undefined}>{money(c.median)}/yr</td>
              <td className={outcome.objective === 'safe' && isBest ? 'em' : undefined}>{money(c.safe)}/yr</td>
              <td>
                {percent(c.shortfall, 1)}
                {!ok && <span className="sub">Over limit</span>}
              </td>
              <td>
                <button className="btn small" disabled={!canAdd} title={addTitle} onClick={() => onAdd(c)}>
                  Add as strategy
                </button>
              </td>
            </tr>
          );
        })}
        <tr className="current-row">
          {levelHead && <td>{outcome.mode === 'earliestRetirement' ? String(s.timeline.retirementAge) : money(s.contributions.amount, false)}</td>}
          <td style={{ textAlign: 'left' }}>
            Your current plan: {describeCurrent(s)}
          </td>
          <td>{money(outcome.current.median)}/yr</td>
          <td>{money(outcome.current.safe)}/yr</td>
          <td>{percent(outcome.current.shortfall, 1)}</td>
          <td />
        </tr>
      </tbody>
    </table>
    </div>
  );
}
