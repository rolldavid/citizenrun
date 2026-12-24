// What a visitor pressed, while the sign-up prompt asks about it in place. Memory only: nothing is kept
// on the device until they choose a way in.
import { useSyncExternalStore } from 'react';

import type { AccountAction, ReturnOptions } from '@/lib/pending-action';
import type { SignUpMethod, SignUpSubject } from '@/lib/view-models/sign-up.types';

export type SignUpRequest = {
  action: AccountAction;
  back: ReturnOptions;
  /** What the prompt shows and names; null where the caller has nothing to show. */
  subject: SignUpSubject | null;
};

let request: SignUpRequest | null = null;
let method: SignUpMethod | null = null;
const listeners = new Set<() => void>();

/** The request as it stands, for code outside React. */
export function signUpRequest(): SignUpRequest | null {
  return request;
}

/** Asks in place, or with null stops asking. A later press replaces an earlier one. */
export function setSignUpRequest(next: SignUpRequest | null): void {
  if (next === request) {
    return;
  }
  request = next;
  for (const listener of [...listeners]) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSignUpRequest(): SignUpRequest | null {
  return useSyncExternalStore(subscribe, signUpRequest, signUpRequest);
}

/** Remembers the way in that was chosen in the prompt, for the sign-in screen it opens. */
export function rememberSignUpMethod(next: SignUpMethod | null): void {
  method = next;
}

/**
 * The way in chosen in the prompt, or null when sign-in was opened in another way. Reading it changes
 * nothing: React may throw a screen's first render away and draw it again.
 */
export function chosenSignUpMethod(): SignUpMethod | null {
  return method;
}

/** Forgets it once the screen that read it is drawn, so the next sign-in starts without one. */
export function forgetSignUpMethod(): void {
  method = null;
}

/** Restores every module default. Called by tests. */
export function resetSignUpRequest(): void {
  setSignUpRequest(null);
  method = null;
}
