import { useEffect, useRef, useState } from 'react';
import * as echarts from 'echarts/core';
import { BarChart, LineChart, ScatterChart } from 'echarts/charts';
import { GridComponent, MarkAreaComponent, MarkLineComponent, MarkPointComponent, TooltipComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import { LabelLayout } from 'echarts/features';
import type { EChartsCoreOption } from 'echarts/core';

echarts.use([LineChart, BarChart, ScatterChart, GridComponent, TooltipComponent, MarkLineComponent, MarkPointComponent, MarkAreaComponent, CanvasRenderer, LabelLayout]);

export interface ThemeColors {
  text: string;
  textSecondary: string;
  muted: string;
  grid: string;
  axis: string;
  surface: string;
  series1: string;
  series2: string;
  /** Categorical slots for strategies, in fixed order. */
  categorical: string[];
}

function readTheme(): ThemeColors {
  const cs = getComputedStyle(document.documentElement);
  const v = (name: string) => cs.getPropertyValue(name).trim();
  return {
    text: v('--text-primary'),
    textSecondary: v('--text-secondary'),
    muted: v('--text-muted'),
    grid: v('--grid'),
    axis: v('--axis'),
    surface: v('--surface-raised'),
    series1: v('--series-1'),
    series2: v('--series-2'),
    categorical: [v('--series-1'), v('--series-2'), v('--series-3'), v('--series-4')],
  };
}

/** Color for a strategy's fixed slot. */
export const strategyColor = (t: ThemeColors, slot: number) => t.categorical[slot % t.categorical.length];

/** Theme colors from CSS variables; updates when the OS light/dark setting changes. */
export function useTheme(): ThemeColors {
  const [theme, setTheme] = useState(readTheme);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setTheme(readTheme());
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return theme;
}

/** Shared axis styling: recessive grid and labels. */
export function axisStyle(t: ThemeColors) {
  return {
    axisLine: { lineStyle: { color: t.axis } },
    axisTick: { show: false },
    axisLabel: { color: t.muted, fontSize: 11 },
    splitLine: { lineStyle: { color: t.grid } },
    nameTextStyle: { color: t.muted, fontSize: 11 },
  };
}

export function tooltipStyle(t: ThemeColors) {
  return {
    backgroundColor: t.surface,
    borderColor: t.axis,
    textStyle: { color: t.text, fontSize: 12 },
    extraCssText: 'box-shadow: 0 6px 18px rgba(0,0,0,.15); border-radius: 8px;',
  };
}

export function EChart({ option, height, ariaLabel }: { option: EChartsCoreOption; height: number; ariaLabel: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(ref.current);
    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption(option, true);
  }, [option]);

  return <div ref={ref} role="img" aria-label={ariaLabel} style={{ width: '100%', height }} />;
}
