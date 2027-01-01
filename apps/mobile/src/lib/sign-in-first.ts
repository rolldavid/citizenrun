import type { ErrorCode } from '@citizenrun/shared';
import { useSyncExternalStore } from 'react';

// Something of the private chats wants a sign-in of the last minutes. What asks for it is not on a page,
// so the page that is open lends its sign-in sheet.

/** Why the server wants a sign-in with another way, and for how long the one at hand will not do. */
export type SignInRefusal = { code: ErrorCode; retryAfterSeconds: number | null };

/** `refusal`: what the sheet says at once. */
type Sheet = (done: (isSignedIn: boolean) => void, refusal: SignInRefusal | null) => void;

/** Two panes lend one each. The last one is used. */
const sheets: Sheet[] = [];
let pending: ((isSignedIn: boolean) => void) | null = null;
const listeners = new Set<() => void>();

function settle(isSignedIn: boolean): void {
  const answer = pending;
  pending = null;
  for (const listener of [...listeners]) listener();
  answer?.(isSignedIn);
}

/** Whether the person has signed in again. No where they closed the sheet, and where no page has one. */
export function signInFirst(refusal: SignInRefusal | null = null): Promise<boolean> {
  settle(false);
  const lent = sheets.at(-1);
  if (lent === undefined) return Promise.resolve(false);
  return new Promise((resolve) => {
    pending = resolve;
    for (const listener of [...listeners]) listener();
    lent((isSignedIn) => {
      if (pending === resolve) settle(isSignedIn);
    }, refusal);
  });
}

/** Lends the sheet of a page; returns what takes it back. */
export function lendSignIn(next: Sheet): () => void {
  sheets.push(next);
  return () => {
    const isUsed = sheets.at(-1) === next;
    sheets.splice(sheets.indexOf(next), 1);
    if (isUsed) settle(false);
  };
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const isAsked = (): boolean => pending !== null;

/** One sheet at a time: the one that led here stands aside meanwhile. */
export function useIsSigningInFirst(): boolean {
  return useSyncExternalStore(subscribe, isAsked, () => false);
}
