import { useCallback, useEffect, useEffectEvent, useState, useSyncExternalStore } from 'react';

import { waysBack } from './opener';
import type { FocusTarget } from './opener';
import { onSessionEnd } from './session-generation';
import type { ShareTarget } from './share-target';

// All that every page holds of sharing: whether it is open, and what its window stands on. The window
// itself loads on demand.

// Whether sharing is open, for the pages that offer it: for a person with an account, once it is known
// that somebody is here. A visitor's pages keep the device's own ways to share.

let account: boolean | null = null;
// The development screens draw every control either way, with no account to ask.
let shown: boolean | null = null;
const listeners = new Set<() => void>();
/** What a press does that came before it was said whether somebody is here. */
let asked: ((open: boolean) => void) | null = null;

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
  if (asked === null || !sharesOpenSaid()) return;
  const press = asked;
  asked = null;
  press(sharesOpen());
}

/** Whether a person with an account is here; null while a session waits for that answer. */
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
 * Opens the share window on a thing, and says whether the press was taken. While sharing is closed the
 * page does `otherwise`, which is what a visitor gets. A press before it is known who is here waits
 * for that, and the last one counts. A press while the window stands changes nothing; while its code
 * is on the way the last press counts.
 */
export function openShare(target: ShareTarget, otherwise?: () => void): boolean {
  if (!sharesOpen()) {
    if (
      otherwise !== undefined &&
      untilSharesSaid(() => {
        openShare(target, otherwise);
      })
    ) {
      return true;
    }
    otherwise?.();
    return false;
  }
  if (!shownNow.open || !windowHere) {
    lastSeq += 1;
    openedFrom = waysBack();
    shownNow = { opening: { seq: lastSeq, target }, open: true };
    notify();
  }
  return true;
}

/**
 * Holds a press until it is known who is here, and then tells it whether that is somebody with an
 * account. False, and nothing is held, where that is known already.
 */
export function untilSharesSaid(press: (open: boolean) => void): boolean {
  if (sharesOpenSaid()) return false;
  asked = press;
  return true;
}

/** Forgets a press that still waits to know who is here: its page has gone. */
export function dropAskedShare(): void {
  asked = null;
}

export function setShareWindowHere(here: boolean): void {
  if (windowHere === here) return;
  windowHere = here;
  notify();
}

// The menu a visitor's press opens: whether its code is still on the way, and which press asked for it.
let menuAwaited = false;
let lastPress = 0;

/** Says that the menu somebody pressed for waits for its code, or that it stands or was given up. */
export function setShareMenuAwaited(awaited: boolean): void {
  if (menuAwaited === awaited) return;
  menuAwaited = awaited;
  notify();
}

/** The press whose menu is still on its way; 0 while none is. */
function awaitedPress(): number {
  return menuAwaited ? lastPress : 0;
}

function countPress(): number {
  lastPress += 1;
  return lastPress;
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
  /** From this control's press until what it opens stands: its code is on the way. */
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
  // A visitor's press opens a menu and no window.
  const [pressed, setPressed] = useState(0);
  const awaited = useSyncExternalStore(subscribe, awaitedPress, () => 0);
  const press = useCallback(() => {
    setPressed(countPress());
    setMine(openedBy(onPress));
  }, [onPress]);
  return { waiting: state === 'waits' || (awaited !== 0 && awaited === pressed), press };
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
// What one person had open is never another's.
onSessionEnd(() => {
  dropAskedShare();
  hideShareWindow({ forget: true });
});
