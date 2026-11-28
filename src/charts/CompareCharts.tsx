/**
 * Overlaid charts for comparing strategies (SPEC §8). One color per strategy,
 * fixed to the strategy. Lines only: overlapping bands and histograms would
 * be unreadable with several strategies.
 */
import { useMemo, useState } from 'react';
import type { SimulationView } from '../engine/view';
import { exceedanceCurve, percentile } from '../engine/summary';
import { money, niceStep, percent } from '../format';
import type { Display } from './FanChart';
import { axisStyle, EChart, tooltipStyle, useTheme, type ThemeColors } from './EChart';

export interface CompareSeries {
  name: string;
  color: string;
  view: SimulationView;
  retirementAge: number;
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="group">
      {options.map((o) => (
        <button key={o.value} aria-pressed={value === o.value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

function tipTable(t: ThemeColors, title: string, header: string[], rows: { color: string; name: string; values: string[] }[]): string {
  const th = header.map((h) => `<td style="color:${t.muted};text-align:right;padding-left:12px">${h}</td>`).join('');
  const body = rows
    .map(
      (r) =>
        `<tr><td><span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${r.color};margin-right:6px"></span>${esc(r.name)}</td>${r.values
          .map((v) => `<td style="text-align:right;padding-left:12px;font-weight:600">${v}</td>`)
          .join('')}</tr>`,
    )
    .join('');
  return `<div style="font-weight:600;margin-bottom:4px">${title}</div><table><tr><td></td>${th}</tr>${body}</table>`;
}

/** Direct label at the right end of a line, in text ink (identity comes from the line beside it). */
const endLabel = (t: ThemeColors, name: string) => ({ show: true, formatter: name, color: t.textSecondary, fontSize: 11, distance: 6 });

export function CompareBalanceChart({ series, display }: { series: CompareSeries[]; display: Display }) {
  const t = useTheme();
  const ages = series[0].view.ages;
  const sameRetirement = series.every((s) => s.retirementAge === series[0].retirementAge);
  const option = useMemo(() => {
    const pick = (v: SimulationView) => (display === 'real' ? v.balanceReal : v.balanceNominal);
    const lines = series.flatMap((s, idx) => {
      const b = pick(s.view);
      const median: Record<string, unknown> = {
        type: 'line',
        name: s.name,
        data: b[2],
        symbol: 'none',
        smooth: 0.2,
        z: 3,
        lineStyle: { width: 2, color: s.color, cap: 'round', join: 'round' },
        itemStyle: { color: s.color },
        endLabel: endLabel(t, s.name),
        labelLayout: { moveOverlap: 'shiftY' },
      };
      if (!sameRetirement || idx === 0) {
        median.markLine = {
          symbol: 'none',
          silent: true,
          lineStyle: { color: sameRetirement ? t.textSecondary : s.color, type: 'dashed', width: 1 },
          label: { show: false },
          data: [{ xAxis: String(s.retirementAge) }],
        };
      }
      const p10 = {
        type: 'line',
        name: `${s.name} (10th percentile)`,
        data: b[0],
        symbol: 'none',
        smooth: 0.2,
        z: 2,
        lineStyle: { width: 1.5, color: s.color, type: [4, 4], opacity: 0.8 },
        itemStyle: { color: s.color },
      };
      return [median, p10];
    });
    return {
      animation: false,
      grid: { left: 64, right: 96, top: 20, bottom: 32 },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        axisPointer: { type: 'line', lineStyle: { color: t.axis } },
        formatter: (params: { dataIndex: number }[]) => {
          const i = params[0].dataIndex;
          return tipTable(
            t,
            `Age ${ages[i]}`,
            ['Median', '10th pct'],
            series.map((s) => ({ color: s.color, name: s.name, values: [money(pick(s.view)[2][i]), money(pick(s.view)[0][i])] })),
          );
        },
      },
      xAxis: { type: 'category', data: ages.map(String), boundaryGap: false, name: 'Age', nameLocation: 'middle', nameGap: 22, ...axisStyle(t), splitLine: { show: false } },
      yAxis: { type: 'value', ...axisStyle(t), axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => money(v) } },
      series: lines,
    };
  }, [series, display, t, ages, sameRetirement]);

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2>Portfolio value by age</h2>
          <div className="desc">
            {display === 'real' ? 'In today’s dollars.' : 'In nominal dollars.'} Solid lines are the median run; dashed lines are the 10th percentile, a bad-but-plausible path (only 1 run in 10 did worse).
          </div>
        </div>
      </div>
      <StrategyLegend series={series} />
      <div className="legend">
        <span>
          <i className="line" style={{ background: 'var(--text-secondary)' }} />
          Median
        </span>
        <span>
          <i className="dashed" style={{ borderColor: 'var(--text-secondary)' }} />
          10th percentile
        </span>
        <span>
          <i className="vline" style={{ borderColor: sameRetirement ? 'var(--text-secondary)' : 'var(--text-muted)' }} />
          {sameRetirement ? `Retirement at ${series[0].retirementAge}` : 'Vertical lines: each strategy’s retirement age'}
        </span>
      </div>
      <EChart option={option} height={340} ariaLabel="Line chart of median and 10th-percentile portfolio value by age for each strategy" />
    </div>
  );
}

function StrategyLegend({ series, extra }: { series: CompareSeries[]; extra?: (s: CompareSeries) => string }) {
  return (
    <div className="legend">
      {series.map((s) => (
        <span key={s.name + s.color}>
          <i className="line" style={{ background: s.color }} />
          <b style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{s.name}</b>
          {extra && <span>{extra(s)}</span>}
        </span>
      ))}
    </div>
  );
}

type Metric = 'income' | 'ending';

export function CompareOutcomeChart({ series, risk }: { series: CompareSeries[]; risk: number }) {
  const t = useTheme();
  const [metric, setMetric] = useState<Metric>('income');
  const valuesOf = (s: CompareSeries) => (metric === 'income' ? s.view.sustainableIncome : s.view.endingBalanceReal);
  const income = metric === 'income';
  const unit = metric === 'income' ? '/yr' : '';

  const option = useMemo(() => {
    const p98 = Math.max(...series.map((s) => percentile(valuesOf(s), 0.98)));
    const maxX = Math.max(p98, 1);
    const step = niceStep(maxX, 24);
    const top = Math.ceil(maxX / step) * step;
    const n = 120;
    const xs = Array.from({ length: n + 1 }, (_, i) => (top * i) / n);
    // For ending balance, the $0 point means "has any money left", so runs that ran out don't count.
    const thresholds = metric === 'ending' ? xs.map((x) => Math.max(x, 1)) : xs;
    const curves = series.map((s) => exceedanceCurve(valuesOf(s), thresholds));
    const lines = series.map((s, k) => {
      const line: Record<string, unknown> = {
        type: 'line',
        name: s.name,
        data: xs.map((x, i) => [x, curves[k][i]]),
        symbol: 'none',
        lineStyle: { width: 2, color: s.color },
        itemStyle: { color: s.color },
      };
      if (income) {
        // Each strategy's 95% sustainable income: where its curve crosses 95%.
        line.markPoint = { silent: true, label: { show: false }, data: [{ coord: [s.view.metrics.safeIncome, 1 - risk], symbol: 'circle', symbolSize: 9, itemStyle: { color: s.color, borderColor: t.surface, borderWidth: 2 } }] };
        if (k === 0) line.markLine = { symbol: 'none', silent: true, lineStyle: { color: t.muted, type: 'dotted', width: 1 }, label: { show: false }, data: [{ yAxis: 1 - risk }] };
      }
      return line;
    });
    const option = {
      animation: false,
      grid: { left: 52, right: 24, top: 16, bottom: 40 },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        formatter: (p: { dataIndex: number }[]) => {
          const i = p[0].dataIndex;
          return tipTable(
            t,
            `Chance of at least ${money(xs[i])}${unit}`,
            [],
            series.map((s, k) => ({ color: s.color, name: s.name, values: [percent(curves[k][i])] })),
          );
        },
      },
      xAxis: {
        type: 'value',
        max: top,
        ...axisStyle(t),
        splitLine: { show: false },
        axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => money(v) },
        name: metric === 'income' ? "Steady yearly spending in retirement (today's dollars)" : "Ending balance (today's dollars)",
        nameLocation: 'middle',
        nameGap: 26,
      },
      yAxis: {
        type: 'value',
        min: 0,
        max: 1,
        ...axisStyle(t),
        axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => percent(v) },
        name: 'Chance of at least this',
        nameTextStyle: { color: t.muted, fontSize: 11, align: 'left' },
      },
      series: lines,
    };
    return option;
    // valuesOf depends only on metric
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, metric, risk, t, income, unit]);

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2>{metric === 'income' ? 'Chance your money lasts at each spending level' : 'Chance of ending with at least each balance'}</h2>
          <div className="desc">
            Each line shows, for every amount on the x-axis, the share of runs that reached at least that much. A line further up and to the right is better.
          </div>
        </div>
        <div className="controls">
          <Segmented value={metric} onChange={setMetric} options={[{ value: 'income', label: 'Spending that lasts' }, { value: 'ending', label: 'Ending balance' }]} />
        </div>
      </div>
      <StrategyLegend series={series} extra={income ? (s) => `95% sustainable income ${money(s.view.metrics.safeIncome)}/yr` : undefined} />
      {income && (
        <div className="legend">
          <span>Dots mark 95% sustainable income: where each line crosses 95%</span>
        </div>
      )}
      <EChart option={option} height={300} ariaLabel="Curves of the chance of reaching at least each outcome, one per strategy" />
    </div>
  );
}

export function CompareSpendingChart({ series, display }: { series: CompareSeries[]; display: Display }) {
  const t = useTheme();
  const option = useMemo(() => {
    const ages = series[0].view.ages.slice(0, series[0].view.years);
    const from = Math.max(0, ages.indexOf(Math.min(...series.map((s) => s.retirementAge))));
    const shown = ages.slice(from);
    const pick = (v: SimulationView) => (display === 'real' ? v.spendingReal : v.spendingNominal)[2].slice(from);
    return {
      animation: false,
      grid: { left: 64, right: 96, top: 20, bottom: 32 },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        axisPointer: { type: 'line', lineStyle: { color: t.axis } },
        formatter: (params: { dataIndex: number }[]) => {
          const i = params[0].dataIndex;
          return tipTable(t, `Age ${shown[i]}`, ['Median spending'], series.map((s) => ({ color: s.color, name: s.name, values: [shown[i] < s.retirementAge ? 'Not retired' : `${money(pick(s.view)[i])}/yr`] })));
        },
      },
      xAxis: { type: 'category', data: shown.map(String), boundaryGap: false, name: 'Age', nameLocation: 'middle', nameGap: 22, ...axisStyle(t), splitLine: { show: false } },
      yAxis: { type: 'value', ...axisStyle(t), axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => money(v) } },
      series: series.map((s) => ({
        type: 'line',
        name: s.name,
        // Blank before this strategy retires, so lines don't jump up from $0.
        data: pick(s.view).map((v, i) => (shown[i] < s.retirementAge ? null : v)),
        symbol: 'none',
        lineStyle: { width: 2, color: s.color },
        itemStyle: { color: s.color },
        endLabel: endLabel(t, s.name),
        labelLayout: { moveOverlap: 'shiftY' },
      })),
    };
  }, [series, display, t]);

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2>Median yearly spending in retirement</h2>
          <div className="desc">
            {display === 'real' ? 'In today’s dollars.' : 'In nominal dollars.'} What each strategy’s withdrawal rule (plus any annuity) actually paid out: the median across runs at each age.
          </div>
        </div>
      </div>
      <StrategyLegend series={series} />
      <EChart option={option} height={260} ariaLabel="Line chart of median yearly spending by age for each strategy" />
    </div>
  );
}
