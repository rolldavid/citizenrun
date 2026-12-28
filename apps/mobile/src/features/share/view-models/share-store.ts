import { useSyncExternalStore } from 'react';

import { waysBack } from '@/lib/opener';
import type { FocusTarget } from '@/lib/opener';
import { sharesOpen } from '@/lib/shares-open';
import { storage } from '@/platform/storage';

import type { ShareTarget } from './share-sheet.types';

// What the share window is open on, and the words written in it. The words reach no log and no
// address. They are in memory alone, but for two: a visitor's on the way to an account, and those of
// a share that got no answer. The visit's store holds them until they are read back, for an hour at
// the most.

export type ShareOpening = {
  /** A new number for each opening, so one never shows what another left. */
  seq: number;
  target: ShareTarget;
};

type Shown = { opening: ShareOpening | null; open: boolean };

let shown: Shown = { opening: null, open: false };
let lastSeq = 0;
let openedFrom: readonly FocusTarget[] = [];
const listeners = new Set<() => void>();

function publish(next: Shown): void {
  shown = next;
  for (const listener of [...listeners]) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function shareWindow(): Shown {
  return shown;
}

/** What is open, or was last while the window goes. */
export function useShareWindow(): Shown {
  return useSyncExternalStore(subscribe, shareWindow, shareWindow);
}

/**
 * Opens the share window on a thing, and says whether the press was taken: while sharing is closed
 * nothing opens, and the page does what it did before. A second press while it is open changes nothing.
 */
export function openShare(target: ShareTarget): boolean {
  if (!sharesOpen()) return false;
  if (!shown.open) {
    lastSeq += 1;
    openedFrom = waysBack();
    publish({ opening: { seq: lastSeq, target }, open: true });
  }
  return true;
}

/** What the window was opened from, the nearest first: a control may have left with the sheet it stood in. */
export function shareOpenedFrom(): readonly FocusTarget[] {
  return openedFrom;
}

/** Closes the window. A share that got no answer is not waited for any longer. */
export function closeShare(): void {
  if (!shown.open) return;
  forgetWaiting();
  publish({ ...shown, open: false });
}

// The words written about each thing, so neither closing the window nor sharing something else in
// between loses any of them.
const words = new Map<string, string>();

function nameOf(target: Pick<ShareTarget, 'type' | 'key'>): string {
  return `${target.type}|${target.key}`;
}

export function keepWords(target: ShareTarget, text: string): void {
  if (text === '') words.delete(nameOf(target));
  else words.set(nameOf(target), text);
  // What waits for a reload is what stands in the field.
  if (waiting !== null && nameOf(waiting) === nameOf(target)) hold(target);
}

export function keptWords(target: ShareTarget): string {
  return words.get(nameOf(target)) ?? '';
}

const WAITING = 'share.waiting';
// What the page knew of the waiting thing. A reload forgets it, and the window asks for the card.
let waiting: ShareTarget | null = null;
let atSignIn = false;

function hold(target: ShareTarget): void {
  waiting = target;
  storage.set(WAITING, {
    type: target.type,
    key: target.key,
    path: target.path ?? null,
    note: keptWords(target),
    savedAt: new Date().toISOString(),
  });
}

/** Keeps a visitor's share, with its words, while they sign up or log in; a reload keeps it too. */
export function waitForAccount(target: ShareTarget): void {
  atSignIn = false;
  hold(target);
}

/**
 * Keeps a share that got no answer, with its words, through a reload of the page: the window opens
 * with it again. Closing the window ends that, and so does the share, which closes it.
 */
export function waitForAnswer(target: ShareTarget): void {
  hold(target);
}

function forgetWaiting(): void {
  waiting = null;
  atSignIn = false;
  storage.remove(WAITING);
}

/** Follows a visitor: one who leaves sign-in without an account has given the share up. */
export function followWaiting(inSignIn: boolean): void {
  if (inSignIn) atSignIn = true;
  else if (atSignIn) forgetWaiting();
}

/** The waiting share, once: it is forgotten as it is read, and one that waited too long is dropped. */
export function takeWaiting(): ShareTarget | null {
  const held = storage.get(WAITING);
  const known = waiting;
  forgetWaiting();
  if (held === null) return null;
  const { type, key, path, note } = held;
  const target =
    known !== null && nameOf(known) === nameOf(held)
      ? known
      : { type, key, ...(path === null ? {} : { path }) };
  if (note !== '') keepWords(target, note);
  return target;
}

/** Forgets everything: after signing out, and between tests. */
export function resetShareStore(): void {
  words.clear();
  forgetWaiting();
  openedFrom = [];
  publish({ opening: null, open: false });
}

const OPENER = { open: openShare } as const;

/** What a page opens the window with. The same object at every render. */
export function useShare(): { open: (target: ShareTarget) => boolean } {
  return OPENER;
}
