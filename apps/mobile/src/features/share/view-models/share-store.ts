import { useSyncExternalStore } from 'react';

import type { ShareTarget } from './share-sheet.types';

// What the share window is open on, and the words written in it. Memory only: the words reach no
// device storage, no log and no address, and a reload forgets them.

export type ShareOpening = {
  /** A new number for each opening, so one never shows what another left. */
  seq: number;
  target: ShareTarget;
};

type Shown = { opening: ShareOpening | null; open: boolean };

let shown: Shown = { opening: null, open: false };
let lastSeq = 0;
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

/** Opens the share window on a thing. A second press while it is open changes nothing. */
export function openShare(target: ShareTarget): void {
  if (shown.open) return;
  lastSeq += 1;
  publish({ opening: { seq: lastSeq, target }, open: true });
}

export function closeShare(): void {
  if (shown.open) publish({ ...shown, open: false });
}

// The words written about the last thing, so closing the window by accident loses none of them.
let words: { of: string; text: string } | null = null;

function nameOf(target: ShareTarget): string {
  return `${target.type}|${target.key}`;
}

export function keepWords(target: ShareTarget, text: string): void {
  words = text === '' ? null : { of: nameOf(target), text };
}

export function keptWords(target: ShareTarget): string {
  return words?.of === nameOf(target) ? words.text : '';
}

/** How long a visitor's share waits for them to come back with an account. */
export const WAITING_MS = 3_600_000;

type Waiting = { target: ShareTarget; since: number; atSignIn: boolean };
let waiting: Waiting | null = null;

/** Keeps a visitor's share while they sign up or log in. */
export function waitForAccount(target: ShareTarget, now: number): void {
  waiting = { target, since: now, atSignIn: false };
}

/** Follows a visitor: one who leaves sign-in without an account has given the share up. */
export function followWaiting(inSignIn: boolean): void {
  if (waiting === null) return;
  if (inSignIn) waiting = { ...waiting, atSignIn: true };
  else if (waiting.atSignIn) waiting = null;
}

/** The waiting share, once: it is forgotten as it is read, and one that waited too long is dropped. */
export function takeWaiting(now: number): ShareTarget | null {
  const held = waiting;
  waiting = null;
  if (held === null || now - held.since > WAITING_MS || now < held.since) return null;
  return held.target;
}

/** Forgets everything: after signing out, and between tests. */
export function resetShareStore(): void {
  words = null;
  waiting = null;
  publish({ opening: null, open: false });
}

const OPENER = { open: openShare } as const;

/** What a page opens the window with. The same object at every render. */
export function useShare(): { open: (target: ShareTarget) => void } {
  return OPENER;
}
