/**
 * Parallel optimizer driver: the same steps as optimizeSync, with each pass
 * split across Web Workers by run range (each worker draws only its own slice
 * of market paths, so memory isn't duplicated).
 */
import { applyCandidate, buildCandidates, coarseRunsFor, pickForRefinement, score, select, type OptimizerOutcome, type OptimizerSettings } from '../engine/optimize';
import type { Scenario } from '../engine/types';
import type { OptWorkerRequest, OptWorkerResponse } from './optWorker';

export interface OptimizerProgress {
  /** 0..1 overall. */
  fraction: number;
  phase: 'coarse' | 'refine';
}

export function workerCount(): number {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  return Math.max(1, Math.min(6, cores - 1));
}

export async function runOptimizer(s: Scenario, o: OptimizerSettings, onProgress: (p: OptimizerProgress) => void, signal: AbortSignal): Promise<OptimizerOutcome> {
  const target = s.analysis.targetIncome;
  const candidates = buildCandidates(s, o);
  if (!candidates.length) throw new Error('Nothing to search: check the search range.');
  const coarseRuns = coarseRunsFor(s, o, candidates.length);
  const fullRuns = s.settings.runs;
  const n = workerCount();
  const workers = Array.from({ length: n }, () => new Worker(new URL('./optWorker.ts', import.meta.url), { type: 'module' }));
  let nextId = 0;

  // Rough split of the work between the two passes, for a single progress bar.
  const levels = new Set(candidates.map((c) => c.level)).size;
  const coarseWork = candidates.length * coarseRuns;
  const refineWork = Math.min(candidates.length, o.mode === 'bestMix' ? 10 : 4 * levels) * fullRuns;
  const coarseShare = coarseWork / (coarseWork + refineWork);

  const runPass = (scenarios: Scenario[], runs: number, base: number, weight: number, phase: OptimizerProgress['phase']) =>
    new Promise<Float64Array[]>((resolve, reject) => {
      if (signal.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
      const out = scenarios.map(() => new Float64Array(runs));
      const per = Math.ceil(runs / n);
      const slices = workers.map((_, w) => ({ start: w * per, count: Math.max(0, Math.min(per, runs - w * per)) })).filter((x) => x.count > 0);
      const done = new Array(slices.length).fill(0);
      const total = scenarios.length * slices.length;
      let finished = 0;
      const onAbort = () => reject(new DOMException('Cancelled', 'AbortError'));
      signal.addEventListener('abort', onAbort, { once: true });
      const fail = (message: string) => {
        signal.removeEventListener('abort', onAbort);
        reject(new Error(message));
      };
      slices.forEach((sl, w) => {
        const id = ++nextId;
        const worker = workers[w];
        worker.onmessage = (e: MessageEvent<OptWorkerResponse>) => {
          const msg = e.data;
          if (msg.id !== id) return;
          if (msg.type === 'progress') {
            done[w] = msg.done;
            onProgress({ fraction: base + (weight * done.reduce((a, b) => a + b, 0)) / total, phase });
          } else if (msg.type === 'error') {
            fail(msg.message);
          } else {
            for (let k = 0; k < scenarios.length; k++) out[k].set(msg.incomes.subarray(k * sl.count, (k + 1) * sl.count), sl.start);
            if (++finished === slices.length) {
              signal.removeEventListener('abort', onAbort);
              resolve(out);
            }
          }
        };
        worker.onerror = (e) => fail(e.message || 'The optimizer stopped unexpectedly.');
        worker.postMessage({ id, scenarios, runStart: sl.start, runCount: sl.count } satisfies OptWorkerRequest);
      });
    });

  try {
    onProgress({ fraction: 0, phase: 'coarse' });
    const coarseIncomes = await runPass(candidates.map((c) => applyCandidate(s, c)), coarseRuns, 0, coarseShare, 'coarse');
    const coarse = candidates.map((c, i) => ({ ...c, ...score(coarseIncomes[i], target, o.objective) }));
    const pick = pickForRefinement(coarse, o.mode, s.analysis.maxShortfall);
    const fullIncomes = await runPass([...pick.map((i) => applyCandidate(s, candidates[i])), s], fullRuns, coarseShare, 1 - coarseShare, 'refine');
    const refined = pick.map((i, k) => ({ ...candidates[i], ...score(fullIncomes[k], target, o.objective) }));
    const current = score(fullIncomes[pick.length], target, o.objective);
    onProgress({ fraction: 1, phase: 'refine' });
    return select(s, o, coarse, refined, current, fullRuns);
  } finally {
    workers.forEach((w) => w.terminate());
  }
}
