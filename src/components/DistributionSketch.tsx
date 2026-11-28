/** Small SVG picture of a random variable's distribution, shown in tooltips. */
import type { Sketch } from '../params';
import { money } from '../format';

const W = 290;
const H = 78;
const PAD_X = 6;
const PAD_BOTTOM = 16;

const normPdf = (z: number) => Math.exp(-0.5 * z * z);

interface Curve {
  xs: number[];
  ys: number[];
  ticks: { x: number; label: string }[];
  marker?: { x: number; label: string };
  bars?: boolean;
}

function buildCurve(s: Sketch): Curve | null {
  const n = 80;
  if (s.kind === 'lognormalReturn') {
    const m = Math.log(1 + s.median);
    const sd = Math.max(s.vol, 1e-4);
    const lo = Math.max(-0.95, Math.exp(m - 3.5 * sd) - 1);
    const hi = Math.exp(m + 3.5 * sd) - 1;
    const xs = Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1));
    const ys = xs.map((r) => normPdf((Math.log(1 + r) - m) / sd) / (1 + r));
    const ticks = [lo, 0, hi].filter((v, i) => i !== 1 || (v > lo && v < hi)).map((v) => ({ x: v, label: `${Math.round(v * 100)}%` }));
    return { xs, ys, ticks, marker: { x: s.median, label: `median ${(s.median * 100).toFixed(1)}%` } };
  }
  if (s.kind === 'normal') {
    const sd = Math.max(s.sd, 1e-4);
    const lo = s.mean - 3.5 * sd;
    const hi = s.mean + 3.5 * sd;
    const xs = Array.from({ length: n }, (_, i) => lo + ((hi - lo) * i) / (n - 1));
    const ys = xs.map((x) => normPdf((x - s.mean) / sd));
    return {
      xs,
      ys,
      ticks: [lo, hi].map((v) => ({ x: v, label: `${(v * 100).toFixed(1)}%` })),
      marker: { x: s.mean, label: `mean ${(s.mean * 100).toFixed(1)}%` },
    };
  }
  if (s.kind === 'lognormalCost') {
    const m = Math.log(Math.max(s.median, 1));
    const sd = Math.max(s.spread, 1e-3);
    const hi = Math.exp(m + 2.6 * sd);
    const xs = Array.from({ length: n }, (_, i) => (hi * (i + 0.5)) / n);
    const ys = xs.map((x) => normPdf((Math.log(x) - m) / sd) / x);
    return { xs, ys, ticks: [0, hi].map((v) => ({ x: v, label: money(v) })), marker: { x: s.median, label: `median ${money(s.median)}` } };
  }
  if (s.kind === 'geometric') {
    const p = 1 / Math.max(s.mean, 1.0001);
    // Show up to the 95th percentile, at most 24 bars.
    const maxK = Math.min(24, Math.max(3, Math.ceil(Math.log(0.05) / Math.log(1 - p))));
    const xs = Array.from({ length: maxK }, (_, i) => i + 1);
    const ys = xs.map((k) => (1 - p) ** (k - 1) * p);
    const unit = s.unit === 'months' ? 'mo' : 'yr';
    return { xs, ys, bars: true, ticks: [{ x: 1, label: `1 ${unit}` }, { x: maxK, label: `${maxK} ${unit}` }], marker: { x: s.mean, label: `avg ${s.mean} ${unit}` } };
  }
  return null;
}

export function DistributionSketch({ sketch }: { sketch: Sketch }) {
  const c = buildCurve(sketch);
  if (!c) return null;
  const xMin = c.xs[0];
  const xMax = c.xs[c.xs.length - 1];
  const yMax = Math.max(...c.ys) || 1;
  const sx = (x: number) => PAD_X + ((x - xMin) / (xMax - xMin || 1)) * (W - 2 * PAD_X);
  const sy = (y: number) => H - PAD_BOTTOM - (y / yMax) * (H - PAD_BOTTOM - 14);
  const base = H - PAD_BOTTOM;

  let shape: JSX.Element;
  if (c.bars) {
    const bw = Math.max(2, (W - 2 * PAD_X) / c.xs.length - 2);
    shape = (
      <g fill="var(--series-1)">
        {c.xs.map((x, i) => (
          <rect key={x} x={sx(x) - bw / 2} y={sy(c.ys[i])} width={bw} height={base - sy(c.ys[i])} rx={1.5} />
        ))}
      </g>
    );
  } else {
    const line = c.xs.map((x, i) => `${i ? 'L' : 'M'}${sx(x).toFixed(1)},${sy(c.ys[i]).toFixed(1)}`).join(' ');
    shape = (
      <>
        <path d={`${line} L${sx(xMax)},${base} L${sx(xMin)},${base} Z`} fill="var(--series-1)" opacity={0.15} />
        <path d={line} fill="none" stroke="var(--series-1)" strokeWidth={2} strokeLinejoin="round" />
      </>
    );
  }
  const mx = c.marker ? Math.min(W - PAD_X, Math.max(PAD_X, sx(c.marker.x))) : 0;
  return (
    <svg width={W} height={H} role="img" aria-label="Shape of this random variable's distribution" style={{ display: 'block', margin: '6px 0' }}>
      <line x1={PAD_X} x2={W - PAD_X} y1={base} y2={base} stroke="var(--axis)" />
      {shape}
      {c.marker && (
        <>
          <line x1={mx} x2={mx} y1={12} y2={base} stroke="var(--text-secondary)" strokeDasharray="3 3" />
          <text x={mx} y={9} fontSize={10.5} textAnchor={mx > W * 0.7 ? 'end' : mx < W * 0.3 ? 'start' : 'middle'} fill="var(--text-secondary)">
            {c.marker.label}
          </text>
        </>
      )}
      {c.ticks.map((t, i) => (
        <text key={i} x={sx(t.x)} y={H - 3} fontSize={10.5} fill="var(--text-muted)" textAnchor={i === 0 ? 'start' : i === c.ticks.length - 1 ? 'end' : 'middle'}>
          {t.label}
        </text>
      ))}
    </svg>
  );
}
