// The office a person asked to run for, from the press until the plan opens. Memory only: a page load
// starts with nothing asked.
import type { ErrorCode, OfficeSummary } from '@citizenrun/shared';
import { useSyncExternalStore } from 'react';

import type { Href } from '@/lib/view-models/common.types';

/** One press on Run. The object is the press: a later one is another object. */
export type RunAsk = {
  office: OfficeSummary;
  /** The page it was asked on. The question belongs to it and leaves with it. */
  path: Href;
  /** True: the plan opens at the end. False on the plan's own page, which then shows it. */
  openPlan: boolean;
  /** Called once, when the server has said yes. */
  onRan: (() => void) | null;
};

export type RunStep =
  | { at: 'asking' }
  | { at: 'sending' }
  | { at: 'failed'; reason: ErrorCode | 'offline' }
  | { at: 'celebrating' };

export type RunMoment = { ask: RunAsk; step: RunStep };

let moment: RunMoment | null = null;
const listeners = new Set<() => void>();

function set(next: RunMoment | null): void {
  moment = next;
  for (const listener of [...listeners]) {
    listener();
  }
}

/** The moment as it stands, for code outside React. */
export function runMoment(): RunMoment | null {
  return moment;
}

/**
 * Opens the question for an office. A later press takes the place of an earlier one, but not while
 * the server is being asked or the yes is celebrated.
 */
export function askToRun(ask: RunAsk): void {
  if (moment !== null && (moment.step.at === 'sending' || moment.step.at === 'celebrating')) {
    return;
  }
  set({ ask, step: { at: 'asking' } });
}

/** Moves the ask on; false when it is over or another took its place. */
export function stepRun(ask: RunAsk, step: RunStep): boolean {
  if (moment?.ask !== ask) {
    return false;
  }
  set({ ask, step });
  return true;
}

/** Ends the ask; false when it was over already. */
export function endRun(ask: RunAsk): boolean {
  if (moment?.ask !== ask) {
    return false;
  }
  set(null);
  return true;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useRunMoment(): RunMoment | null {
  return useSyncExternalStore(subscribe, runMoment, runMoment);
}

/** Restores the module's default. Called by tests. */
export function resetRunMoment(): void {
  set(null);
}
