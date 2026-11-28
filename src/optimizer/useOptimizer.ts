import { useCallback, useEffect, useRef, useState } from 'react';
import { defaultOptimizerSettings, type OptimizerOutcome, type OptimizerSettings } from '../engine/optimize';
import type { Scenario } from '../engine/types';
import { mergeDefaults } from '../state/persistence';
import { runOptimizer, type OptimizerProgress } from './runOptimizer';

const SETTINGS_KEY = 'financemc.optimizer.v1';

export function loadOptimizerSettings(s: Scenario): OptimizerSettings {
  const defaults = defaultOptimizerSettings(s);
  try {
    const saved = localStorage.getItem(SETTINGS_KEY);
    if (saved) {
      const o = mergeDefaults(defaults, JSON.parse(saved));
      // Older settings called the safe-spending objective 'p10'.
      if ((o.objective as string) === 'p10') o.objective = 'safe';
      return o;
    }
  } catch {
    // ignore
  }
  return defaults;
}

export function saveOptimizerSettings(o: OptimizerSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(o));
  } catch {
    // ignore
  }
}

/** Identifies the inputs a result was computed from (the name doesn't matter). */
export const optimizerKey = (s: Scenario, o: OptimizerSettings) => JSON.stringify({ s: { ...s, name: '' }, o });

export interface OptimizerRun {
  outcome: OptimizerOutcome;
  key: string;
  strategyId: string;
  elapsedMs: number;
}

export interface OptimizerState {
  running: boolean;
  progress: OptimizerProgress | null;
  result: OptimizerRun | null;
  error: string | null;
  run: (s: Scenario, o: OptimizerSettings, strategyId: string) => void;
  cancel: () => void;
}

export function useOptimizer(): OptimizerState {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<OptimizerProgress | null>(null);
  const [result, setResult] = useState<OptimizerRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const run = useCallback((s: Scenario, o: OptimizerSettings, strategyId: string) => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRunning(true);
    setError(null);
    setProgress({ fraction: 0, phase: 'coarse' });
    const t0 = performance.now();
    const key = optimizerKey(s, o);
    runOptimizer(s, o, (p) => !ctrl.signal.aborted && setProgress(p), ctrl.signal)
      .then((outcome) => {
        if (ctrl.signal.aborted) return;
        setResult({ outcome, key, strategyId, elapsedMs: performance.now() - t0 });
      })
      .catch((e: Error) => {
        if (e.name !== 'AbortError') setError(e.message);
      })
      .finally(() => {
        if (abortRef.current === ctrl) {
          setRunning(false);
          setProgress(null);
        }
      });
  }, []);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    setRunning(false);
    setProgress(null);
  }, []);

  return { running, progress, result, error, run, cancel };
}
