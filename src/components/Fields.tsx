import { useEffect, useState, type ReactNode } from 'react';
import { FIELDS, getIn, type FieldMeta } from '../params';
import type { Scenario } from '../engine/types';
import { FieldTipContent, InfoTip } from './InfoTip';

export interface FieldContext {
  scenario: Scenario;
  update: (path: string, value: unknown) => void;
}

const toDisplay = (v: number, meta: FieldMeta): string => {
  if (meta.unit === 'pct') return String(+(v * 100).toFixed(4));
  if (meta.unit === 'usd') return Math.round(v).toLocaleString('en-US');
  return String(v);
};

const fromDisplay = (text: string, meta: FieldMeta): number => {
  const n = Number(text.replace(/[,$%\s]/g, ''));
  return meta.unit === 'pct' ? n / 100 : n;
};

const wholeUnits = new Set(['age', 'count', 'months']);

function rangeLabel(v: number, meta: FieldMeta): string {
  if (meta.unit === 'pct') return `${+(v * 100).toFixed(2)}%`;
  if (meta.unit === 'usd') return `$${v.toLocaleString('en-US')}`;
  return String(v);
}

/** Number input bound to a scenario path, using FIELDS metadata for label, units, limits and tooltip. */
export function NumberField({ path, ctx, label, tag }: { path: string; ctx: FieldContext; label?: string; tag?: ReactNode }) {
  const meta = FIELDS[path];
  if (!meta) throw new Error(`No metadata for field ${path}`);
  const value = getIn(ctx.scenario, path) as number;
  const [draft, setDraft] = useState(() => toDisplay(value, meta));
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!focused) {
      setDraft(toDisplay(value, meta));
      setError(null);
    }
  }, [value, focused, meta]);

  const onChange = (text: string) => {
    setDraft(text);
    const n = fromDisplay(text, meta);
    if (text.trim() === '' || !Number.isFinite(n)) return setError('Enter a number');
    if (wholeUnits.has(meta.unit) && !Number.isInteger(n)) return setError('Enter a whole number');
    if (n < meta.min || n > meta.max) return setError(`Between ${rangeLabel(meta.min, meta)} and ${rangeLabel(meta.max, meta)}`);
    setError(null);
    ctx.update(path, n);
  };

  const prefix = meta.unit === 'usd' ? '$' : null;
  const suffix = { pct: '%', age: 'yrs', years: 'yrs', months: 'mo', usd: null, count: null, ratio: null }[meta.unit];
  const shownLabel = label ?? meta.label;
  return (
    <label className="field">
      <span className="field-label">
        {shownLabel}
        <InfoTip rv={!!meta.rv} label={shownLabel}>
          <FieldTipContent meta={meta} scenario={ctx.scenario} />
        </InfoTip>
        {tag}
      </span>
      <span className={`input-wrap${error ? ' invalid' : ''}`}>
        {prefix && <span className="affix">{prefix}</span>}
        <input
          inputMode="decimal"
          value={draft}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          aria-invalid={!!error}
        />
        {suffix && <span className="affix">&nbsp;{suffix}</span>}
      </span>
      {error && <span className="field-error">{error}</span>}
    </label>
  );
}

export function SelectField<T extends string>({
  label,
  help,
  value,
  options,
  onChange,
}: {
  label: string;
  help: ReactNode;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <label className="field">
      <span className="field-label">
        {label}
        <InfoTip label={label}>
          <h4>{label}</h4>
          {help}
        </InfoTip>
      </span>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label className="switch">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
