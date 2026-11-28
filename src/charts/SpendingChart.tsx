/** Yearly retirement spending by age, in nominal and today's dollars side by side (SPEC §7). */
import { useMemo } from 'react';
import type { SimulationView } from '../engine/view';
import { money } from '../format';
import { axisStyle, EChart, tooltipStyle, useTheme, type ThemeColors } from './EChart';
import { fanSeries } from './FanChart';

function sliceBands(b: number[][], from: number, to: number) {
  return b.map((row) => row.slice(from, to));
}

function spendingOption(t: ThemeColors, ages: number[], b: number[][], title: string) {
  return {
    animation: false,
    grid: { left: 56, right: 12, top: 12, bottom: 32 },
    tooltip: {
      trigger: 'axis',
      ...tooltipStyle(t),
      axisPointer: { type: 'line', lineStyle: { color: t.axis } },
      formatter: (params: { dataIndex: number }[]) => {
        const i = params[0].dataIndex;
        return `<div style="font-weight:600;margin-bottom:4px">Age ${ages[i]}, ${title}</div>
          <table>
          <tr><td style="color:${t.textSecondary};padding-right:12px">90th percentile</td><td style="text-align:right">${money(b[4][i])}</td></tr>
          <tr><td style="color:${t.textSecondary}">Median</td><td style="text-align:right;font-weight:600">${money(b[2][i])}</td></tr>
          <tr><td style="color:${t.textSecondary}">10th percentile</td><td style="text-align:right">${money(b[0][i])}</td></tr>
          </table>`;
      },
    },
    xAxis: { type: 'category', data: ages.map(String), boundaryGap: false, ...axisStyle(t), splitLine: { show: false }, name: 'Age', nameLocation: 'middle', nameGap: 22 },
    yAxis: { type: 'value', min: 0, ...axisStyle(t), axisLabel: { ...axisStyle(t).axisLabel, formatter: (v: number) => money(v) } },
    series: fanSeries(b, t.series1, 'spend'),
  };
}

export function SpendingChart({ view, annuityNote }: { view: SimulationView; annuityNote?: string }) {
  const t = useTheme();
  const start = view.retirementAge - view.ages[0];
  const ages = view.ages.slice(start, view.years);
  const real = useMemo(() => sliceBands(view.spendingReal, start, view.years), [view, start]);
  const nominal = useMemo(() => sliceBands(view.spendingNominal, start, view.years), [view, start]);
  const optReal = useMemo(() => spendingOption(t, ages, real, 'today’s dollars'), [t, ages, real]);
  const optNominal = useMemo(() => spendingOption(t, ages, nominal, 'nominal dollars'), [t, ages, nominal]);

  const tableAges = ages.filter((a, i) => i === 0 || (a - ages[0]) % 5 === 0 || i === ages.length - 1);
  const uniqueAges = Array.from(new Set(tableAges));

  return (
    <div className="card">
      <div className="card-head">
        <div>
          <h2>Yearly retirement spending</h2>
          <div className="desc">
            What your withdrawal rule actually paid out each year{annuityNote ? ', including Social Security and annuity income' : ''}. Nominal is the dollar amount in that year; today’s dollars adjusts it back for inflation so you can compare it with spending now. Each chart has its own scale; the table lines them up.
          </div>
        </div>
      </div>
      {annuityNote && <p className="status" style={{ margin: '0 0 6px' }}>{annuityNote}</p>}
      <div className="legend">
        <span>
          <i className="line" style={{ background: t.series1 }} />
          Median
        </span>
        <span>
          <i style={{ background: t.series1, opacity: 0.45 }} />
          25th–75th percentile
        </span>
        <span>
          <i style={{ background: t.series1, opacity: 0.2 }} />
          10th–90th percentile
        </span>
      </div>
      <div className="two-col">
        <div>
          <div className="chart-title">Today’s dollars</div>
          <EChart option={optReal} height={220} ariaLabel="Yearly spending by age in today's dollars, with percentile bands" />
        </div>
        <div>
          <div className="chart-title">Nominal dollars</div>
          <EChart option={optNominal} height={220} ariaLabel="Yearly spending by age in nominal dollars, with percentile bands" />
        </div>
      </div>
      <table className="data-table">
        <thead>
          <tr>
            <th>Age</th>
            <th>Median, today’s $</th>
            <th>Median, nominal $</th>
            <th>10th pct., today’s $</th>
            <th>90th pct., today’s $</th>
          </tr>
        </thead>
        <tbody>
          {uniqueAges.map((a) => {
            const i = a - ages[0];
            return (
              <tr key={a}>
                <td>{a}</td>
                <td>{money(real[2][i], false)}</td>
                <td>{money(nominal[2][i], false)}</td>
                <td>{money(real[0][i], false)}</td>
                <td>{money(real[4][i], false)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
