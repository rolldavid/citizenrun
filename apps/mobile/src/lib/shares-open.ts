import { useCallback, useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';

import { storage } from '@/platform/storage';

import { waysBack } from './opener';
import type { FocusTarget } from './opener';
import type { ShareTarget } from './share-target';

// All that every page holds of sharing: whether it is open, and what its window stands on. The window
// itself and what it remembers load on demand.

// Whether sharing is open, for the pages that offer it. The account's answer says it, so it is closed
// until that has come, and for a visitor, whom no answer tells it: then every page keeps the controls
// it had before.

let account: boolean | null = null;
// The development screens draw every control either way, with no account to ask.
let shown: boolean | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

export function sharesOpen(): boolean {
  return shown ?? account ?? false;
}

/** Whether it has been said yet: before that a page can only keep the place of a control. */
export function sharesOpenSaid(): boolean {
  return (shown ?? account) !== null;
}

function change(next: { account?: boolean | null; shown?: boolean | null }): void {
  const before = sharesOpen();
  account = next.account === undefined ? account : next.account;
  shown = next.shown === undefined ? shown : next.shown;
  if (sharesOpen() !== before) notify();
}

/** Takes what the account's answer says; null while a person with a session waits for it. */
export function setSharesOpen(open: boolean | null): void {
  change({ account: open });
}

/** Draws sharing open or closed whatever the account says, until it is given null. */
export function showSharesOpen(open: boolean | null): void {
  change({ shown: open });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether sharing is open, for what draws differently then. */
export function useSharesOpen(): boolean {
  return useSyncExternalStore(subscribe, sharesOpen, () => false);
}

/** The parts of the page that open the share window. */
let offers = 0;

/**
 * Whether sharing is open, for what opens the share window. It is counted while it is drawn, so the
 * code of the window comes before the press.
 */
export function useShareOffer(): boolean {
  const open = useSharesOpen();
  useEffect(() => {
    if (!open) return undefined;
    offers += 1;
    if (offers === 1) notify();
    return () => {
      offers -= 1;
      if (offers === 0) notify();
    };
  }, [open]);
  return open;
}

/** Whether something on the page opens the share window. */
export function useSharesOffered(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => offers > 0,
    () => false,
  );
}

/** Whether a share waits for an account or an answer: the code of the window opens it again. */
export function shareWaits(): boolean {
  return storage.get('share.waiting') !== null;
}

export type ShareOpening = {
  /** A new number for each opening, so one never shows what another left. */
  seq: number;
  target: ShareTarget;
};

type Shown = { opening: ShareOpening | null; open: boolean };

const CLOSED: Shown = { opening: null, open: false };

let shownNow = CLOSED;
let lastSeq = 0;
let openedFrom: readonly FocusTarget[] = [];
// Whether the code of the window is here, so that a window that is open is also drawn.
let windowHere = false;

export function shareWindow(): Shown {
  return shownNow;
}

/** What is open, or was last while the window goes. */
export function useShareWindow(): Shown {
  return useSyncExternalStore(subscribe, shareWindow, shareWindow);
}

/**
 * Opens the share window on a thing, and says whether the press was taken: while sharing is closed
 * nothing opens, and the page does what it did before. A press while the window stands changes nothing;
 * while its code is on the way the last press counts.
 */
export function openShare(target: ShareTarget): boolean {
  if (!sharesOpen()) return false;
  if (!shownNow.open || !windowHere) {
    lastSeq += 1;
    openedFrom = waysBack();
    shownNow = { opening: { seq: lastSeq, target }, open: true };
    notify();
  }
  return true;
}

export function setShareWindowHere(here: boolean): void {
  if (windowHere === here) return;
  windowHere = here;
  notify();
}

// What a control's press opened, read here and not in the hook: the React compiler takes a variable of
// the module for one that never changes, and would read it after the press instead of before it.
function openedBy(onPress: () => void): number | null {
  const before = lastSeq;
  onPress();
  return lastSeq === before ? null : lastSeq;
}

/** How far the window of an opening has come: on its way, standing, or neither. */
function openingState(seq: number | null): 'waits' | 'stands' | null {
  if (seq === null || !shownNow.open || shownNow.opening?.seq !== seq) return null;
  return windowHere ? 'stands' : 'waits';
}

/** Ends the wait of an opening whose control has gone; one that stands, or that another press took over, stays. */
function endWait(seq: number): void {
  if (openingState(seq) === 'waits') hideShareWindow({ forget: false });
}

export type SharePress = {
  /** From this control's press until the window stands: its code is on the way. */
  waiting: boolean;
  press: () => void;
};

/**
 * What a share control knows of its own press. One that opens something else never waits. `onStands`
 * is called once the window stands: a sheet that holds the control stays, and shows the wait, until
 * then. It is not called where the window's code never comes. A control that goes while it waits, or
 * whose sheet closes (`here` is false then), takes its opening with it: nothing opens after it.
 */
export function useSharePress(onPress: () => void, onStands?: () => void, here = true): SharePress {
  // The opening this control waits for, or waited for last.
  const [mine, setMine] = useState<number | null>(null);
  const read = (): 'waits' | 'stands' | null => openingState(mine);
  const state = useSyncExternalStore(subscribe, read, read);
  const tellStands = useEffectEvent(() => {
    onStands?.();
  });
  useEffect(() => {
    if (state === 'stands') tellStands();
  }, [state]);
  const waitsFor = state === 'waits' && here ? mine : null;
  useEffect(() => {
    if (waitsFor === null) return undefined;
    return () => {
      endWait(waitsFor);
    };
  }, [waitsFor]);
  const press = useCallback(() => {
    setMine(openedBy(onPress));
  }, [onPress]);
  return { waiting: state === 'waits', press };
}

/** What the window was opened from, the nearest first: a control may have left with the sheet it stood in. */
export function shareOpenedFrom(): readonly FocusTarget[] {
  return openedFrom;
}

/** Takes the window away; `forget` leaves nothing of what it stood on. */
export function hideShareWindow({ forget }: { forget: boolean }): void {
  if (forget) openedFrom = [];
  shownNow = forget ? CLOSED : { ...shownNow, open: false };
  notify();
}
