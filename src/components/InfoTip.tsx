/** The (i) icon next to a label; hovering or focusing it shows a tooltip. */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { FieldMeta } from '../params';
import type { Scenario } from '../engine/types';
import { DistributionSketch } from './DistributionSketch';

export function InfoTip({ children, rv = false, label, wide = false }: { children: ReactNode; rv?: boolean; label: string; wide?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!open || !ref.current || !tipRef.current) return;
    const r = ref.current.getBoundingClientRect();
    const t = tipRef.current.getBoundingClientRect();
    let left = r.right + 10;
    if (left + t.width > window.innerWidth - 8) left = Math.max(8, r.left - t.width - 10);
    let top = r.top - 12;
    if (top + t.height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - t.height - 8);
    setPos({ left, top });
  }, [open]);

  return (
    <>
      <span
        ref={ref}
        className={`info${rv ? ' rv' : ''}`}
        tabIndex={0}
        role="button"
        aria-label={`About ${label}`}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      >
        {rv ? '~' : 'i'}
      </span>
      {open &&
        createPortal(
          <div ref={tipRef} className={`tooltip${wide ? ' wide' : ''}`} role="tooltip" style={{ left: pos.left, top: pos.top }}>
            {children}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Standard tooltip body for a field: help text, plus the random-variable description if any. */
export function FieldTipContent({ meta, scenario }: { meta: FieldMeta; scenario: Scenario }) {
  const rv = meta.rv?.(scenario);
  return (
    <>
      <h4>{meta.label}</h4>
      <p>{meta.help}</p>
      {meta.suggested && <p className="ref">{meta.suggested}</p>}
      {rv && (
        <>
          <div className="divider" />
          <h4>{rv.title}</h4>
          <div className="dist">Random variable: {rv.distribution}</div>
          <p>{rv.explanation}</p>
          <table>
            <tbody>
              {rv.params.map(([k, v]) => (
                <tr key={k}>
                  <td>{k}</td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <DistributionSketch sketch={rv.sketch} />
          {rv.reference && <p className="ref">{rv.reference}</p>}
        </>
      )}
    </>
  );
}
