/** Trade-off chart: every plan tested, objective vs. chance of falling below the target (SPEC §9.4). */
import { useMemo } from 'react';
import type { OptimizerOutcome, Scored } from '../engine/optimize';
import { money, percent } from '../format';
import { axisStyle, EChart, tooltipStyle, useTheme } from './EChart';

export function OptimizerChart({ outcome, describe, currentLabel }: { outcome: OptimizerOutcome; describe: (c: Scored) => string; currentLabel: string }) {
  const t = useTheme();
  const objName = outcome.objective === 'median' ? 'Median sustainable income' : 'Bad-case (10th percentile) income';
  const option = useMemo(() => {
    const X = outcome.maxShortfall;
    const all = [...outcome.coarse.map((c) => c.shortfall), outcome.best.shortfall, outcome.current.shortfall];
    const xMax = Math.min(1, Math.max(X * 1.5, ...all) * 1.08 + 0.01);
    const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c] as string);
    const tip = (title: string, d: { objective: number; shortfall: number }) =>
      `<div style="font-weight:600;margin-bottom:2px">${esc(title)}</div>${objName}: <b>${money(d.objective)}/yr</b><br/>Chance of falling short: <b>${percent(d.shortfall, 1)}</b>`;
    return {
      animation: false,
      grid: { left: 64, right: 20, top: 36, bottom: 44 },
      tooltip: { trigger: 'item', ...tooltipStyle(t) },
      xAxis: {
        type: 'value',
        min: 0,
        max: +xMax.toFixed(2),
        ...axisStyle(t),
        splitLine: { show: false },
        axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => percent(v) },
        name: `Chance of falling below ${money(outcome.target)}/yr`,
        nameLocation: 'middle',
        nameGap: 28,
      },
      yAxis: {
        type: 'value',
        scale: true,
        ...axisStyle(t),
        axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => money(v) },
        name: `${objName} (today's $/yr)`,
        nameTextStyle: { color: t.muted, fontSize: 11, align: 'left' },
      },
      series: [
        {
          type: 'scatter',
          name: 'tested',
          data: outcome.coarse.map((c) => [c.shortfall, c.objective]),
          symbolSize: 6,
          itemStyle: { color: t.series1, opacity: 0.45 },
          tooltip: { formatter: (p: { dataIndex: number }) => tip(describe(outcome.coarse[p.dataIndex]), outcome.coarse[p.dataIndex]) + `<div style="color:${t.muted};margin-top:2px">Quick pass, ${outcome.coarseRuns.toLocaleString()} runs</div>` },
          markArea: {
            silent: true,
            itemStyle: { color: t.series1, opacity: 0.07 },
            label: { show: false },
            data: [[{ xAxis: 0 }, { xAxis: X }]],
          },
        },
        {
          type: 'scatter',
          name: 'current',
          data: [[outcome.current.shortfall, outcome.current.objective]],
          symbol: 'diamond',
          symbolSize: 14,
          z: 4,
          itemStyle: { color: t.text, borderColor: t.surface, borderWidth: 2 },
          tooltip: { formatter: () => tip(`Your current plan: ${currentLabel}`, outcome.current) },
        },
        {
          type: 'scatter',
          name: 'best',
          data: [[outcome.best.shortfall, outcome.best.objective]],
          symbolSize: 14,
          z: 5,
          itemStyle: { color: t.series2, borderColor: t.surface, borderWidth: 2 },
          tooltip: { formatter: () => tip(`${outcome.feasible ? 'Recommended' : 'Closest to your limit'}: ${describe(outcome.best)}`, outcome.best) },
        },
      ],
    };
  }, [outcome, t, describe, currentLabel, objName]);

  return (
    <>
      <div className="legend">
        <span>
          <i style={{ background: t.series1, opacity: 0.45, borderRadius: '50%' }} />
          Plans tested ({outcome.candidatesTested.toLocaleString()}, quick pass)
        </span>
        <span>
          <i style={{ background: t.series2, borderRadius: '50%' }} />
          {outcome.feasible ? 'Recommended' : 'Closest to your limit'}
        </span>
        <span>
          <i style={{ background: t.text, transform: 'rotate(45deg) scale(0.85)' }} />
          Your current plan
        </span>
        <span>
          <i style={{ background: t.series1, opacity: 0.15 }} />
          Within your {percent(outcome.maxShortfall, 1)} risk limit
        </span>
      </div>
      <EChart option={option} height={320} ariaLabel="Scatter chart of every plan tested: income versus chance of falling below the target, with the risk limit shaded" />
    </>
  );
}
