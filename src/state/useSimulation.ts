import { useEffect, useMemo, useRef, useState } from 'react';
import type { Scenario } from '../engine/types';
import type { SimulationView } from '../engine/view';
import type { WorkerRequest, WorkerResponse } from '../worker/simWorker';

type Outcome = { ok: true; view: SimulationView } | { ok: false; errors: string[] };

export interface StrategyResult {
  /** Latest successful view for this strategy (may be from older inputs; see `stale`). */
  view: SimulationView | null;
  errors: string[];
  /** True while the shown view doesn't match the current inputs. */
  stale: boolean;
}

export interface SimulationState {
  results: Record<string, StrategyResult>;
  running: boolean;
  /** Strategies finished out of those requested in the current batch. */
  done: number;
  total: number;
  /** Time spent on the most recent batch, ms. */
  elapsedMs: number;
}

/** Cache key: the scenario minus its name, so renaming doesn't rerun. */
const keyOf = (s: Scenario) => JSON.stringify({ ...s, name: '' });
const CACHE_LIMIT = 16;

/**
 * Runs each item's scenario in a Web Worker whenever it changes (debounced).
 * Results are cached by scenario contents, so only changed strategies rerun.
 * If inputs change mid-batch, that worker is replaced so stale work doesn't
 * delay the new results.
 */
export function useSimulations(items: { id: string; scenario: Scenario }[], debounceMs = 250): SimulationState {
  const keyed = useMemo(() => items.map((it) => ({ id: it.id, key: keyOf(it.scenario), scenario: it.scenario })), [items]);
  const cache = useRef(new Map<string, Outcome>());
  const lastView = useRef(new Map<string, SimulationView>());
  const workerRef = useRef<Worker | null>(null);
  const busyRef = useRef(false);
  const idRef = useRef(0);
  const [, setTick] = useState(0);
  const [progress, setProgress] = useState({ running: true, done: 0, total: 0, elapsedMs: 0 });

  useEffect(() => () => workerRef.current?.terminate(), []);

  const keysSig = keyed.map((k) => k.key).join('\u0000');
  useEffect(() => {
    const jobs = [...new Map(keyed.filter((k) => !cache.current.has(k.key)).map((k) => [k.key, { key: k.key, scenario: k.scenario }])).values()];
    if (!jobs.length) {
      idRef.current++;
      setProgress((p) => ({ ...p, running: false, done: 0, total: 0 }));
      return;
    }
    setProgress((p) => ({ ...p, running: true, done: 0, total: jobs.length }));
    const timer = setTimeout(() => {
      if (busyRef.current && workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      if (!workerRef.current) {
        workerRef.current = new Worker(new URL('../worker/simWorker.ts', import.meta.url), { type: 'module' });
      }
      const worker = workerRef.current;
      const id = ++idRef.current;
      const t0 = performance.now();
      let done = 0;
      busyRef.current = true;
      worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const msg = e.data;
        if (msg.id !== idRef.current) return;
        cache.current.set(msg.key, msg.ok ? { ok: true, view: msg.view } : { ok: false, errors: msg.errors });
        while (cache.current.size > CACHE_LIMIT) cache.current.delete(cache.current.keys().next().value as string);
        done++;
        if (done === jobs.length) busyRef.current = false;
        setTick((t) => t + 1);
        setProgress({ running: done < jobs.length, done, total: jobs.length, elapsedMs: performance.now() - t0 });
      };
      worker.postMessage({ id, jobs } satisfies WorkerRequest);
    }, debounceMs);
    return () => clearTimeout(timer);
    // keysSig captures every change that matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keysSig, debounceMs]);

  const results: Record<string, StrategyResult> = {};
  for (const k of keyed) {
    const outcome = cache.current.get(k.key);
    if (outcome?.ok) lastView.current.set(k.id, outcome.view);
    results[k.id] = {
      view: lastView.current.get(k.id) ?? null,
      errors: outcome && !outcome.ok ? outcome.errors : [],
      stale: !outcome?.ok,
    };
  }
  return { results, ...progress };
}
