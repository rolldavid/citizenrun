// The office a person asked to run for, from the press until the plan opens. Memory only: a page load
// starts with nothing asked.
import type { DeclarationView, ErrorCode, OfficeSummary } from '@citizenrun/shared';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { currentPath } from '@/lib/current-path';
import { onSessionEnd } from '@/lib/session-generation';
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

/**
 * `opening`: the person's runs are read, and nothing is drawn yet. Of the reasons, `offline` sent
 * nothing, and `lost` sent the request and cannot tell what became of it.
 */
export type RunStep =
  | { at: 'opening' }
  | { at: 'asking' }
  | { at: 'sending' }
  | { at: 'failed'; reason: ErrorCode | 'offline' | 'lost' }
  | { at: 'celebrating' };

export type RunMoment = {
  ask: RunAsk;
  /** The page the person was on when it was asked: its own, or one on the way there. */
  from: string;
  step: RunStep;
  /** The offices the person runs for, as last read; null where they are not known. */
  runs: readonly DeclarationView[] | null;
  /** The run to be dropped for this one, where the runs are as many as an account may have. */
  chosen: string | null;
};

let moment: RunMoment | null = null;
/** The Run buttons on the screen that can be pressed. */
let offers = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) {
    listener();
  }
}

function set(next: RunMoment | null): void {
  moment = next;
  notify();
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
  set({ ask, from: currentPath(), step: { at: 'opening' }, runs: null, chosen: null });
}

/** Moves the ask on; false when it is over or another took its place. */
export function stepRun(ask: RunAsk, step: RunStep): boolean {
  if (moment?.ask !== ask) {
    return false;
  }
  set({ ...moment, step });
  return true;
}

/** Asks with the person's runs as they are now; false when the ask is over. */
export function askWithRuns(ask: RunAsk, runs: RunMoment['runs']): boolean {
  if (moment?.ask !== ask) {
    return false;
  }
  const { chosen, from } = moment;
  const stays = runs?.some((run) => run.id === chosen) ?? false;
  set({ ask, from, step: { at: 'asking' }, runs, chosen: stays ? chosen : null });
  return true;
}

/** Chooses the run to be dropped. */
export function chooseRunToDrop(ask: RunAsk, id: string): void {
  if (moment?.ask === ask && (moment.step.at === 'asking' || moment.step.at === 'failed')) {
    set({ ...moment, step: { at: 'asking' }, chosen: id });
  }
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

function isRunOffered(): boolean {
  return offers > 0;
}

/** True while a Run button that can be pressed is on the screen. */
export function useRunOffered(): boolean {
  return useSyncExternalStore(subscribe, isRunOffered, isRunOffered);
}

function offerRun(): () => void {
  offers += 1;
  if (offers === 1) notify();
  return () => {
    offers -= 1;
    if (offers === 0) notify();
  };
}

export type RunPress = {
  /** From this button's press until its question stands: its code loads and the runs are read. */
  waiting: boolean;
  press: () => void;
};

/**
 * What a Run button knows of its own press. `offered` is false where the button cannot be pressed
 * or the office is run for already.
 */
export function useRunPress(onRun: () => void, offered: boolean): RunPress {
  const [ask, setAsk] = useState<RunAsk | null>(null);
  const isWaiting = (): boolean =>
    ask !== null && moment?.ask === ask && moment.step.at === 'opening';
  const waiting = useSyncExternalStore(subscribe, isWaiting, isWaiting);
  useEffect(() => (offered ? offerRun() : undefined), [offered]);
  const press = useCallback(() => {
    onRun();
    // A visitor's press asks for an account instead, and leaves no ask.
    setAsk(moment?.ask ?? null);
  }, [onRun]);
  return { waiting, press };
}

/** Ends whatever is asked: at the end of the session it was asked in, and between tests. */
export function resetRunMoment(): void {
  set(null);
}
onSessionEnd(resetRunMoment);
