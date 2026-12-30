import type { InlineNudgeId } from '../view-models/nudge.types';

import { dropQueuedNudgeEvents } from './events';

/** The visit's memory: one page load, never stored. */
export type VisitState = {
  shown: Set<InlineNudgeId>; // rule 2: ids shown this visit
  holders: Map<InlineNudgeId, symbol>; // the slot instance that first displayed each id
  displayedOnPath: Map<string, InlineNudgeId>; // rule 1: the id displayed on each pathname now
  pending: Map<InlineNudgeId, string>; // requested ids, with the path their button opens
  claimedPaths: Map<InlineNudgeId, string>; // the path a displayed id's button opens, once taken from pending
  bar: {
    closedAtLoad: boolean | null;
    firstPath: string | null;
    hadView: boolean; // the page stood as the server drew it, with the bar's place
    reserveSpent: boolean;
  };
};

function freshVisit(): VisitState {
  return {
    shown: new Set(),
    holders: new Map(),
    displayedOnPath: new Map(),
    pending: new Map(),
    claimedPaths: new Map(),
    bar: { closedAtLoad: null, firstPath: null, hadView: false, reserveSpent: false },
  };
}

let state: VisitState = freshVisit();
let version = 0;
const listeners = new Set<() => void>();

export function visit(): VisitState {
  return state;
}

export function subscribeVisit(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Increases on every notifyVisit(); the useSyncExternalStore snapshot. */
export function visitVersion(): number {
  return version;
}

export function notifyVisit(): void {
  version += 1;
  for (const listener of [...listeners]) {
    listener();
  }
}

/** storage.hydrate() has resolved: the bar and the nudge read their stored keys again. */
export function noteStorageHydrated(): void {
  notifyVisit();
}

/** Test seam: starts a new visit. Production code never calls it. */
export function resetNudgeVisitForTests(): void {
  state = freshVisit();
  dropQueuedNudgeEvents();
  notifyVisit();
}
