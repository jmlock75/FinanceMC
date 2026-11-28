/// <reference lib="webworker" />
/**
 * Optimizer worker: evaluates a list of scenarios (candidate plans) on one
 * slice of runs. Paths for the slice are drawn once per message and shared by
 * every scenario in it.
 */
import { evaluateScenarios } from '../engine/optimize';
import { generatePaths } from '../engine/simulate';
import type { Scenario } from '../engine/types';

export type OptWorkerRequest = { id: number; scenarios: Scenario[]; runStart: number; runCount: number };
export type OptWorkerResponse =
  | { id: number; type: 'progress'; done: number }
  | { id: number; type: 'done'; incomes: Float64Array }
  | { id: number; type: 'error'; message: string };

self.onmessage = (e: MessageEvent<OptWorkerRequest>) => {
  const { id, scenarios, runStart, runCount } = e.data;
  try {
    const paths = generatePaths(scenarios[0], runStart, runCount);
    let last = 0;
    const results = evaluateScenarios(scenarios, paths, (done) => {
      const now = performance.now();
      if (now - last > 100 || done === scenarios.length) {
        last = now;
        self.postMessage({ id, type: 'progress', done } satisfies OptWorkerResponse);
      }
    });
    const incomes = new Float64Array(scenarios.length * runCount);
    results.forEach((r, k) => incomes.set(r, k * runCount));
    (self as unknown as Worker).postMessage({ id, type: 'done', incomes } satisfies OptWorkerResponse, [incomes.buffer]);
  } catch (err) {
    self.postMessage({ id, type: 'error', message: (err as Error).message } satisfies OptWorkerResponse);
  }
};
