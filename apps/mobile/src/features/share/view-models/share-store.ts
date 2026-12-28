import { hideShareWindow, shareWindow } from '@/lib/shares-open';
import { storage } from '@/platform/storage';

import type { ShareTarget } from './share-sheet.types';

// The words written in the share window, and the share that waits for an account or an answer. It loads
// with the window; a page opens that through '@/lib/shares-open'. The words reach no log and no
// address. They are in memory alone, but for two: a visitor's on the way to an account, and those of
// a share that got no answer. The visit's store holds them until they are read back, for an hour at
// the most.

/** Closes the window. A share that got no answer is not waited for any longer. */
export function closeShare(): void {
  if (!shareWindow().open) return;
  forgetWaiting();
  hideShareWindow({ forget: false });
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

/**
 * Reads back the words a reload left in the visit's store, so a window that is opened before the
 * waiting share stands with them, and closing it for another thing loses none. The share waits on.
 */
export function readBackWords(): void {
  const held = storage.get(WAITING);
  if (held === null || waiting !== null) return;
  const { type, key, path, note } = held;
  waiting = { type, key, ...(path === null ? {} : { path }) };
  if (note !== '') words.set(nameOf(waiting), note);
}

/** Forgets everything: after signing out, and between tests. */
export function resetShareStore(): void {
  words.clear();
  forgetWaiting();
  hideShareWindow({ forget: true });
}
