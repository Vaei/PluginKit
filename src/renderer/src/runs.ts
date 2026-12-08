import { useEffect, useReducer } from 'react';
import type { Problem, RunEvent, RunSummary, StepState } from '../../core/types';

export interface RunData {
  steps: Record<string, StepState>;
  order: string[];
  lines: Record<string, string[]>;
  problems: Record<string, Problem[]>;
  running: boolean;
  summary?: RunSummary;
}

/** Live and last run output per plugin, kept outside React so streamed lines are not copied on every event. */
class RunStore {
  private runs = new Map<string, RunData>();
  private listeners = new Set<() => void>();
  private scheduled = false;
  version = 0;

  get(plugin: string): RunData | undefined {
    return this.runs.get(plugin.toLowerCase());
  }

  begin(plugin: string): void {
    this.runs.set(plugin.toLowerCase(), { steps: {}, order: [], lines: {}, problems: {}, running: true });
    this.changed();
  }

  discard(plugin: string): void {
    this.runs.delete(plugin.toLowerCase());
    this.changed();
  }

  apply(plugin: string, events: RunEvent[]): void {
    let run = this.get(plugin);
    if (!run) {
      this.begin(plugin);
      run = this.get(plugin)!;
    }
    for (const e of events) {
      if (e.type === 'step') {
        const prev = run.steps[e.step.key];
        if (!prev) run.order.push(e.step.key);
        // A retried engine starts a fresh log, as its log file does.
        if (prev && prev.status !== 'running' && e.step.status === 'running') {
          run.lines[e.step.key] = [];
          run.problems[e.step.key] = [];
        }
        run.steps[e.step.key] = e.step;
      } else if (e.type === 'lines') {
        (run.lines[e.key] ??= []).push(...e.lines);
      } else if (e.type === 'problems') {
        (run.problems[e.key] ??= []).push(...e.problems);
      } else if (e.type === 'done') {
        run.running = false;
        run.summary = e.summary;
      }
    }
    this.changed();
  }

  private changed(): void {
    this.version++;
    if (this.scheduled) return;
    this.scheduled = true;
    requestAnimationFrame(() => {
      this.scheduled = false;
      this.listeners.forEach((l) => l());
    });
  }

  subscribe(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

export const runs = new RunStore();

/** Re-renders the caller whenever run data changes, at most once a frame. */
export function useRuns(): number {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => runs.subscribe(bump), []);
  return runs.version;
}
