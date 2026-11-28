import { useEffect, useState } from 'react';
import { MAX_STRATEGIES, type Workspace } from '../state/workspace';
import { strategyColor, useTheme } from '../charts/EChart';

/** Strategy picker at the top of the sidebar: choose which strategy to edit, add, rename, remove. */
export function StrategyBar({
  workspace,
  onSelect,
  onAdd,
  onRemove,
  onRename,
}: {
  workspace: Workspace;
  onSelect: (i: number) => void;
  onAdd: () => void;
  onRemove: (i: number) => void;
  onRename: (name: string) => void;
}) {
  const t = useTheme();
  const { strategies, active } = workspace;
  const current = strategies[active];
  const [draft, setDraft] = useState(current.scenario.name);
  useEffect(() => setDraft(current.scenario.name), [current.id, current.scenario.name]);
  const multi = strategies.length > 1;

  return (
    <div className="strategy-bar">
      <div className="strategy-chips" role="tablist" aria-label="Strategies">
        {strategies.map((st, i) => (
          <button key={st.id} role="tab" aria-selected={i === active} className="chip" onClick={() => onSelect(i)} title={`Edit ${st.scenario.name}`}>
            <i className="swatch" style={{ background: strategyColor(t, st.color) }} />
            {st.scenario.name || 'Untitled'}
          </button>
        ))}
        {strategies.length < MAX_STRATEGIES && (
          <button className="chip add" onClick={onAdd} title="Add another strategy to compare; it starts as a copy of the selected one">
            + Add comparison strategy
          </button>
        )}
      </div>
      <div className="strategy-edit">
        <label className="field" style={{ flex: 1 }}>
          <span className="field-label">{multi ? 'Editing strategy' : 'Strategy name'}</span>
          <span className="input-wrap">
            <i className="swatch" style={{ background: strategyColor(t, current.color) }} />
            <input
              style={{ textAlign: 'left', marginLeft: 6 }}
              value={draft}
              maxLength={40}
              onChange={(e) => {
                setDraft(e.target.value);
                onRename(e.target.value);
              }}
            />
          </span>
        </label>
        {multi && (
          <button className="btn small" onClick={() => confirm(`Remove “${current.scenario.name}”?`) && onRemove(active)}>
            Remove
          </button>
        )}
      </div>
      {multi && <p className="hint">Sections marked <span className="scope plan">This strategy</span> are set separately for each strategy. Anything marked <span className="scope shared">Shared</span> is the same for all strategies, so they all face the same situation and markets.</p>}
    </div>
  );
}
