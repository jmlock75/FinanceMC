/// <reference lib="webworker" />
import { runView, type SimulationView } from '../engine/view';
import { validateScenario } from '../engine/simulate';
import type { Scenario } from '../engine/types';

export type WorkerJob = { key: string; scenario: Scenario };
export type WorkerRequest = { id: number; jobs: WorkerJob[] };
export type WorkerResponse =
  | { id: number; key: string; ok: true; view: SimulationView }
  | { id: number; key: string; ok: false; errors: string[] };

/** Runs each job in turn and posts each result as soon as it's ready. */
self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const { id, jobs } = e.data;
  for (const { key, scenario } of jobs) {
    const errors = validateScenario(scenario);
    if (errors.length) {
      self.postMessage({ id, key, ok: false, errors } satisfies WorkerResponse);
      continue;
    }
    try {
      const view = runView(scenario);
      (self as unknown as Worker).postMessage({ id, key, ok: true, view } satisfies WorkerResponse, [
        view.sustainableIncome.buffer,
        view.endingBalanceReal.buffer,
      ]);
    } catch (err) {
      self.postMessage({ id, key, ok: false, errors: [(err as Error).message] } satisfies WorkerResponse);
    }
  }
};
