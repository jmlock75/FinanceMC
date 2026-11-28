/** Portfolio value over time as percentile bands (SPEC §7). */
import { useMemo } from 'react';
import type { SimulationView } from '../engine/view';
import { money } from '../format';
import { axisStyle, EChart, tooltipStyle, useTheme, type ThemeColors } from './EChart';

export type Display = 'real' | 'nominal';

export function fanSeries(bands: number[][], color: string, name: string, opts: { outer?: number; inner?: number } = {}) {
  const [p10, p25, p50, p75, p90] = bands;
  const base = { type: 'line', symbol: 'none', smooth: 0.2, silent: true, lineStyle: { width: 0 } };
  return [
    { ...base, name: `${name}-p10`, data: p10, stack: `${name}-outer` },
    { ...base, name: `${name}-p10-90`, data: p90.map((v, i) => v - p10[i]), stack: `${name}-outer`, areaStyle: { color, opacity: opts.outer ?? 0.14 } },
    { ...base, name: `${name}-p25`, data: p25, stack: `${name}-inner` },
    { ...base, name: `${name}-p25-75`, data: p75.map((v, i) => v - p25[i]), stack: `${name}-inner`, areaStyle: { color, opacity: opts.inner ?? 0.28 } },
    { type: 'line', name: `${name}-median`, data: p50, symbol: 'none', smooth: 0.2, lineStyle: { width: 2, color, cap: 'round', join: 'round' }, itemStyle: { color } },
  ];
}

export function retirementMarker(t: ThemeColors, age: number) {
  return {
    symbol: 'none',
    silent: true,
    lineStyle: { color: t.textSecondary, type: 'dashed', width: 1 },
    label: { show: false },
    data: [{ xAxis: String(age) }],
  };
}

export function FanChart({ view, display }: { view: SimulationView; display: Display }) {
  const t = useTheme();
  const option = useMemo(() => {
    const b = display === 'real' ? view.balanceReal : view.balanceNominal;
    const series = fanSeries(b, t.series1, 'balance');
    (series[4] as Record<string, unknown>).markLine = retirementMarker(t, view.retirementAge);
    return {
      animation: false,
      grid: { left: 64, right: 16, top: 20, bottom: 32 },
      tooltip: {
        trigger: 'axis',
        ...tooltipStyle(t),
        axisPointer: { type: 'line', lineStyle: { color: t.axis } },
        formatter: (params: { dataIndex: number }[]) => {
          const i = params[0].dataIndex;
          const row = (label: string, v: number, bold = false) =>
            `<tr><td style="color:${t.textSecondary};padding-right:12px">${label}</td><td style="text-align:right;${bold ? 'font-weight:600' : ''}">${money(v)}</td></tr>`;
          return `<div style="font-weight:600;margin-bottom:4px">Age ${view.ages[i]}</div><table>${row('90th percentile', b[4][i])}${row('75th', b[3][i])}${row('Median', b[2][i], true)}${row('25th', b[1][i])}${row('10th percentile', b[0][i])}</table>`;
        },
      },
      xAxis: { type: 'category', data: view.ages.map(String), boundaryGap: false, name: 'Age', nameLocation: 'middle', nameGap: 22, ...axisStyle(t), splitLine: { show: false } },
      yAxis: { type: 'value', ...axisStyle(t), axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => money(v) } },
      series,
    };
  }, [view, display, t]);

  return <EChart option={option} height={320} ariaLabel="Fan chart of portfolio value by age, showing the median and the 25th–75th and 10th–90th percentile ranges across all runs" />;
}

export function FanLegend({ color, retirementAge }: { color: string; retirementAge?: number }) {
  return (
    <div className="legend">
      <span>
        <i className="line" style={{ background: color }} />
        Median
      </span>
      <span>
        <i style={{ background: color, opacity: 0.45 }} />
        Middle 50% of runs (25th–75th)
      </span>
      <span>
        <i style={{ background: color, opacity: 0.2 }} />
        80% of runs (10th–90th)
      </span>
      {retirementAge !== undefined && (
        <span>
          <i className="dashed" style={{ borderColor: 'var(--text-secondary)' }} />
          Retirement at {retirementAge}
        </span>
      )}
    </div>
  );
}
