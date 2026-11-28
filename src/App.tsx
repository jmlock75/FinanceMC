import { useCallback, useEffect, useMemo, useState } from 'react';
import { InputPanel } from './components/InputPanel';
import { Results } from './components/Results';
import { CompareResults } from './components/CompareResults';
import { StrategyBar } from './components/StrategyBar';
import type { Display } from './charts/FanChart';
import { useSimulations } from './state/useSimulation';
import { loadInitialWorkspace, saveWorkspace, shareLink } from './state/persistence';
import { addStrategy, MAX_STRATEGIES, removeStrategy, resetToDefaults, updateField, type ViewMode, type Workspace } from './state/workspace';
import { OptimizerView } from './components/OptimizerView';
import { money } from './format';
import { applyCandidate, type Candidate, type OptimizerSettings } from './engine/optimize';
import { loadOptimizerSettings, saveOptimizerSettings, useOptimizer } from './optimizer/useOptimizer';

const NOTICE_KEY = 'financemc.noticeDismissed';

export function App() {
  const [ws, setWs] = useState<Workspace>(loadInitialWorkspace);
  const [display, setDisplay] = useState<Display>('real');
  const [copied, setCopied] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(() => localStorage.getItem(NOTICE_KEY) !== '1');

  const active = ws.strategies[ws.active];
  const scenario = active.scenario;
  const optimizing = ws.mode === 'optimize';
  const comparing = ws.mode === 'compare' && ws.strategies.length > 1;
  // The optimizer view doesn't show simulation results, so nothing runs in the background there.
  const items = useMemo(
    () => (optimizing ? [] : comparing ? ws.strategies : [active]).map((st) => ({ id: st.id, scenario: st.scenario })),
    [optimizing, comparing, ws.strategies, active],
  );
  const sim = useSimulations(items);
  const optimizer = useOptimizer();
  const [optSettings, setOptSettings] = useState<OptimizerSettings>(() => loadOptimizerSettings(loadInitialWorkspace().strategies[0].scenario));

  useEffect(() => saveWorkspace(ws), [ws]);
  useEffect(() => saveOptimizerSettings(optSettings), [optSettings]);

  /** Add an optimizer result as a new strategy (a copy of the optimized one with the plan applied), then compare. */
  const addOptimized = (c: Candidate) =>
    setWs((w) => {
      if (w.strategies.length >= MAX_STRATEGIES) return w;
      const src = w.strategies[w.active].scenario;
      const added = addStrategy(w);
      const st = added.strategies[added.active];
      const sc = applyCandidate(src, c);
      const label =
        optSettings.mode === 'earliestRetirement'
          ? `Retire at ${c.retirementAge}`
          : optSettings.mode === 'leastSaving'
            ? `Save ${money(c.contribution)}/${src.contributions.frequency === 'monthly' ? 'mo' : 'yr'}`
            : `${Math.round(c.stockShare * 100)}% stocks${c.glide ? ' + glide' : ''}`;
      sc.name = `${label} (optimized)`.slice(0, 40);
      const strategies = added.strategies.map((x, i) => (i === added.active ? { ...st, scenario: sc } : x));
      return { ...added, strategies, mode: 'compare' };
    });

  const update = useCallback((path: string, value: unknown) => setWs((w) => updateField(w, path, value)), []);
  const setMode = (mode: ViewMode) => setWs((w) => ({ ...w, mode }));

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareLink(ws));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      prompt('Copy this link:', shareLink(ws));
    }
  };

  // In-page confirmation: the browser's confirm() dialog doesn't work in every browser (some embedded ones ignore the answer).
  const [askReset, setAskReset] = useState(false);
  const resetQuestion =
    ws.strategies.length > 1 ? `Reset the shared inputs and “${scenario.name}” to the defaults?` : 'Reset all inputs to the defaults?';
  const resetDetail = ws.strategies.length > 1 ? 'Other strategies keep their own plan settings.' : 'Your current inputs will be replaced.';

  // Errors: show each strategy's, labeled by name when comparing.
  const errorLines: string[] = [];
  for (const st of comparing ? ws.strategies : [active]) {
    for (const e of sim.results[st.id]?.errors ?? []) {
      const line = comparing ? `${st.scenario.name}: ${e}` : e;
      if (!errorLines.includes(line)) errorLines.push(line);
    }
  }
  const activeView = sim.results[active.id]?.view ?? null;
  const anyStale = items.some((it) => sim.results[it.id]?.stale);
  const status = sim.running
    ? sim.total > 1
      ? `Simulating ${Math.min(sim.done + 1, sim.total)} of ${sim.total}…`
      : 'Simulating…'
    : activeView
      ? `${activeView.runs.toLocaleString()} runs${sim.elapsedMs ? ` in ${(sim.elapsedMs / 1000).toFixed(1)}s` : ''}`
      : null;

  return (
    <div className="app">
      <header className="header">
        <div>
          <h1>FinanceMC</h1>
          <div className="subtitle">Monte Carlo simulation of saving and retirement outcomes</div>
        </div>
        <div className="spacer" />
        <span className="status">
          {sim.running && <span className="running-dot" />}
          {status}
        </span>
        <div className="segmented" role="group" aria-label="View">
          <button aria-pressed={!comparing && !optimizing} onClick={() => setMode('single')}>
            One strategy
          </button>
          <button
            aria-pressed={comparing}
            onClick={() => (ws.strategies.length > 1 ? setMode('compare') : setWs((w) => ({ ...addStrategy(w), mode: 'compare' })))}
            title={ws.strategies.length > 1 ? 'Compare all strategies side by side' : 'Adds a second strategy (a copy of this one) to compare against'}
          >
            Compare
          </button>
          <button aria-pressed={optimizing} onClick={() => setMode('optimize')} title="Search for the best mix, earliest retirement or least saving for the selected strategy">
            Optimize
          </button>
        </div>
        <div className="segmented" role="group" aria-label="Dollar display">
          <button aria-pressed={display === 'real'} onClick={() => setDisplay('real')}>
            Today’s dollars
          </button>
          <button aria-pressed={display === 'nominal'} onClick={() => setDisplay('nominal')}>
            Nominal
          </button>
        </div>
        <button className="btn" onClick={copyLink}>
          {copied ? 'Link copied' : 'Copy share link'}
        </button>
        {askReset ? (
          <div className="reset-confirm" role="alertdialog" aria-label="Confirm reset">
            <span title={resetDetail}>{resetQuestion}</span>
            <button
              className="btn primary"
              autoFocus
              onClick={() => {
                setWs(resetToDefaults);
                setAskReset(false);
              }}
            >
              Reset
            </button>
            <button className="btn" onClick={() => setAskReset(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button className="btn" onClick={() => setAskReset(true)}>
            Reset
          </button>
        )}
      </header>

      <div className="body">
        <aside className="sidebar">
          <StrategyBar
            workspace={ws}
            onSelect={(i) => setWs((w) => ({ ...w, active: i }))}
            onAdd={() => setWs(addStrategy)}
            onRemove={(i) => setWs((w) => removeStrategy(w, i))}
            onRename={(name) => update('name', name)}
          />
          <InputPanel ctx={{ scenario, update }} multi={ws.strategies.length > 1} />
        </aside>
        <main className="main">
          {noticeOpen && (
            <div className="banner notice">
              <span>
                This is an educational simulation, not financial advice. Results depend entirely on the assumptions you enter, and real markets can behave differently. Your inputs stay in this browser.
              </span>
              <button
                className="btn small"
                onClick={() => {
                  localStorage.setItem(NOTICE_KEY, '1');
                  setNoticeOpen(false);
                }}
              >
                Got it
              </button>
            </div>
          )}
          {errorLines.length > 0 && (
            <div className="banner error">
              <b>Fix these inputs to update results:</b>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {errorLines.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </div>
          )}
          {optimizing ? (
            <OptimizerView
              scenario={scenario}
              strategyId={active.id}
              settings={optSettings}
              onSettings={setOptSettings}
              update={update}
              optimizer={optimizer}
              onAdd={addOptimized}
              canAdd={ws.strategies.length < MAX_STRATEGIES}
            />
          ) : comparing ? (
            <div className={sim.running || anyStale ? 'stale' : undefined}>
              <CompareResults
                workspace={ws}
                results={sim.results}
                display={display}
                onSelect={(i) => setWs((w) => ({ ...w, active: i }))}
              />
            </div>
          ) : activeView ? (
            <div className={sim.running || anyStale ? 'stale' : undefined}>
              <Results view={activeView} scenario={scenario} display={display} />
            </div>
          ) : (
            <p className="status">Running the first simulation…</p>
          )}
        </main>
      </div>

      <footer className="footer">Educational tool, not financial advice. All calculations run in your browser; nothing is sent anywhere.</footer>
    </div>
  );
}
