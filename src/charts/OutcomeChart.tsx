/**
 * Outcomes across runs (SPEC §7). Default view: the chance a steady yearly
 * spending level lasts to the plan-to age (from each run's sustainable income),
 * with 95% sustainable income and desired spending marked. Toggle: ending balance, as a
 * histogram (runs that ran out get their own bar) or a "chance of at least" curve.
 */
import { useMemo, useState } from 'react';
import type { SimulationView } from '../engine/view';
import { exceedanceCurve, histogram, percentile } from '../engine/summary';
import { lastsShare, money, niceStep, percent } from '../format';
import { axisStyle, EChart, tooltipStyle, useTheme } from './EChart';

type Metric = 'income' | 'ending';
type Mode = 'histogram' | 'cumulative';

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

const yPercentAxis = (t: ReturnType<typeof useTheme>, name: string) => ({
  type: 'value',
  min: 0,
  max: 1,
  ...axisStyle(t),
  axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => percent(v) },
  name,
  nameTextStyle: { color: t.muted, fontSize: 11, align: 'left' },
});

export function OutcomeChart({ view, risk, desired }: { view: SimulationView; risk: number; desired?: number }) {
  const t = useTheme();
  const [metric, setMetric] = useState<Metric>('income');
  const [mode, setMode] = useState<Mode>('histogram');
  const plan = view.ages[view.ages.length - 1];
  const safe = view.metrics.safeIncome;
  const ranOut = 1 - view.metrics.successRate;

  const incomeOption = useMemo(() => {
    const values = view.sustainableIncome;
    const maxX = Math.max(percentile(values, 0.98), (desired ?? 0) * 1.25, 1);
    const top = Math.ceil(maxX / niceStep(maxX, 24)) * niceStep(maxX, 24);
    const n = 160;
    const xs = Array.from({ length: n + 1 }, (_, i) => (top * i) / n);
    const ys = exceedanceCurve(values, xs);
    const desiredLasts = desired === undefined ? NaN : exceedanceCurve(values, [desired])[0];
    const points: Record<string, unknown>[] = [
      { coord: [safe, 1 - risk], symbol: 'circle', symbolSize: 10, itemStyle: { color: t.series1, borderColor: t.surface, borderWidth: 2 } },
    ];
    if (desired !== undefined) {
      points.push({ coord: [desired, desiredLasts], symbol: 'circle', symbolSize: 10, itemStyle: { color: t.text, borderColor: t.surface, borderWidth: 2 } });
    }
    return {
      option: {
        animation: false,
        grid: { left: 52, right: 24, top: 16, bottom: 40 },
        tooltip: {
          trigger: 'axis',
          ...tooltipStyle(t),
          formatter: (p: { data: [number, number] }[]) => `Spend <b>${money(p[0].data[0])}/yr</b>: lasts in <b>${percent(p[0].data[1], 1)}</b> of runs`,
        },
        xAxis: {
          type: 'value',
          max: top,
          ...axisStyle(t),
          splitLine: { show: false },
          axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => money(v) },
          name: "Steady yearly spending in retirement (today's dollars)",
          nameLocation: 'middle',
          nameGap: 26,
        },
        yAxis: yPercentAxis(t, 'Chance it lasts'),
        series: [
          {
            type: 'line',
            data: xs.map((x, i) => [x, ys[i]]),
            symbol: 'none',
            lineStyle: { width: 2, color: t.series1 },
            areaStyle: { color: t.series1, opacity: 0.1 },
            markLine: {
              symbol: 'none',
              silent: true,
              label: { show: false },
              data: [{ yAxis: 1 - risk, lineStyle: { color: t.muted, type: 'dotted', width: 1 } }],
            },
            markPoint: { silent: true, label: { show: false }, data: points },
          },
        ],
      },
      desiredLasts,
    };
  }, [view, risk, desired, safe, t]);

  const endingOption = useMemo(() => {
    const values = view.endingBalanceReal;
    const maxX = Math.max(percentile(values, 0.98), 1);
    const step = niceStep(maxX, 24);
    const top = Math.ceil(maxX / step) * step;

    if (mode === 'histogram') {
      // Runs that ran out get their own "Ran out" bar instead of being mixed into the lowest balance bar.
      const positive = Array.from(values).filter((v) => v >= 1);
      const scale = values.length ? positive.length / values.length : 0;
      const bins = [{ start: -1, share: 1 - scale, ranOut: true }, ...histogram(positive, step, top).map((b) => ({ ...b, share: b.share * scale, ranOut: false }))];
      const label = (i: number) => (bins[i].ranOut ? 'Ran out of money' : i === bins.length - 1 ? `${money(bins[i].start)}+` : `${money(bins[i].start)}–${money(bins[i].start + step)}`);
      const every = Math.max(1, Math.ceil(bins.length / 8));
      return {
        animation: false,
        grid: { left: 52, right: 16, top: 16, bottom: 40 },
        tooltip: {
          trigger: 'item',
          ...tooltipStyle(t),
          formatter: (p: { dataIndex: number }) => `<div style="font-weight:600">${label(p.dataIndex)}</div>${percent(bins[p.dataIndex].share, 1)} of runs`,
        },
        xAxis: {
          type: 'category',
          data: bins.map((b, i) => (b.ranOut ? 'Ran out' : i === bins.length - 1 ? `${money(b.start)}+` : money(b.start))),
          ...axisStyle(t),
          splitLine: { show: false },
          axisLabel: { ...axisStyle(t).axisLabel, interval: (i: number) => i === 0 || i % every === 1 % every, showMinLabel: true, hideOverlap: false },
          name: "Ending balance (today's dollars)",
          nameLocation: 'middle',
          nameGap: 26,
        },
        yAxis: { type: 'value', ...axisStyle(t), axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => percent(v) }, name: '% of runs', nameTextStyle: { color: t.muted, fontSize: 11, align: 'left' } },
        series: [
          {
            type: 'bar',
            barCategoryGap: '8%',
            data: bins.map((b) => ({ value: b.share, itemStyle: { color: b.ranOut ? t.series2 : t.series1, borderRadius: [4, 4, 0, 0] } })),
          },
        ],
      };
    }

    const n = 120;
    const xs = Array.from({ length: n + 1 }, (_, i) => (top * i) / n);
    // The $0 point means "has any money left", so runs that ran out don't count.
    const ys = exceedanceCurve(values, xs.map((x) => Math.max(x, 1)));
    return {
      animation: false,
      grid: { left: 52, right: 24, top: 16, bottom: 40 },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        formatter: (p: { data: [number, number] }[]) => `${percent(p[0].data[1])} chance of at least <b>${money(p[0].data[0])}</b>`,
      },
      xAxis: {
        type: 'value',
        max: top,
        ...axisStyle(t),
        splitLine: { show: false },
        axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => money(v) },
        name: "Ending balance (today's dollars)",
        nameLocation: 'middle',
        nameGap: 26,
      },
      yAxis: yPercentAxis(t, 'Chance of at least this'),
      series: [{ type: 'line', data: xs.map((x, i) => [x, ys[i]]), symbol: 'none', lineStyle: { width: 2, color: t.series1 }, areaStyle: { color: t.series1, opacity: 0.1 } }],
    };
  }, [view, mode, t]);

  const income = metric === 'income';
  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2>{income ? 'Chance your money lasts at each spending level' : 'Ending balance across all runs'}</h2>
          <div className="desc">
            {income
              ? `For each steady yearly spending level from retirement to age ${plan} (today’s dollars), the share of runs where the money would have lasted. Spend more and the chance drops.`
              : 'Balance left at the plan-to age, after your chosen withdrawal rule, in today’s dollars.'}
          </div>
        </div>
        <div className="controls">
          <Segmented value={metric} onChange={setMetric} options={[{ value: 'income', label: 'Spending that lasts' }, { value: 'ending', label: 'Ending balance' }]} />
          {!income && <Segmented value={mode} onChange={setMode} options={[{ value: 'histogram', label: 'Histogram' }, { value: 'cumulative', label: 'Chance of at least' }]} />}
        </div>
      </div>
      <div className="legend">
        {income ? (
          <>
            <span>
              <i className="dot" style={{ background: t.series1 }} />
              95% sustainable income {money(safe)}/yr: lasts in {lastsShare(risk)} of runs
            </span>
            {desired !== undefined && (
              <span>
                <i className="dot" style={{ background: t.text }} />
                Your desired spending {money(desired)}/yr: lasts in {percent(incomeOption.desiredLasts, 1)}
              </span>
            )}
          </>
        ) : mode === 'histogram' ? (
          <>
            <span>
              <i style={{ background: t.series2 }} />
              Ran out of money before age {plan}: {percent(ranOut, 1)} of runs
            </span>
            <span>
              <i style={{ background: t.series1 }} />
              Money left: {percent(1 - ranOut, 1)}
            </span>
          </>
        ) : (
          <span>Ran out of money before the plan-to age: {percent(ranOut, 1)} of runs, so the curve starts at {percent(1 - ranOut, 1)}</span>
        )}
      </div>
      <EChart
        option={income ? incomeOption.option : endingOption}
        height={280}
        ariaLabel={income ? 'Curve of the chance each steady spending level lasts' : mode === 'histogram' ? 'Histogram of ending balances as percent of runs' : 'Curve of the chance of ending with at least each balance'}
      />
    </div>
  );
}
