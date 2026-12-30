import type { NudgeId } from '@citizenrun/shared';

import { resetAsked, subscribeAsked } from '@/lib/one-question';

import { dropQueuedNudgeEvents } from './events';

/** The nudges that follow an action. */
export type AfterNudgeId = 'after_run' | 'after_follow_office';

/** The visit's memory: one page load, never stored. */
export type VisitState = {
  shown: Set<NudgeId>; // rule 2: ids shown this visit
  holders: Map<NudgeId, symbol>; // the slot instance that first displayed each id
  displayedOnPath: Map<string, NudgeId>; // rule 1: the id displayed on each pathname now
  pending: Map<AfterNudgeId, string>; // requested "after" ids, with the path their button opens
  claimedPaths: Map<AfterNudgeId, string>; // the path a displayed "after" id's button opens, once taken from pending
  followRequested: boolean; // the visit's first office follow has asked for its nudge
  cardShownRecorded: boolean; // nudge_shown for right_rail sent this visit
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
    followRequested: false,
    cardShownRecorded: false,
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

// Rule 2: whoever asks for something first, here or in another feature, is the only one in the visit.
subscribeAsked(notifyVisit);

/** storage.hydrate() has resolved: the bar, the card and the nudges read their stored keys again. */
export function noteStorageHydrated(): void {
  notifyVisit();
}

/** Test seam: starts a new visit. Production code never calls it. */
export function resetNudgeVisitForTests(): void {
  state = freshVisit();
  resetAsked();
  dropQueuedNudgeEvents();
  notifyVisit();
}
