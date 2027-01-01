import { GOOGLE_RETURN } from '@citizenrun/shared';

import type { GoogleSignInResult } from '@/platform/auth';

export type GoogleAnswer = {
  intent: 'sign_in' | 'reauth';
  /** Where the person goes on: what sign-in was opened for, or the page they signed in again on. */
  back: string | null;
  /** What a sign-in again was made for (D-1235). */
  confirms: string | null;
  /** The raw nonce its token is sent to the server with. */
  nonce: string;
  result: GoogleSignInResult;
};

const SIGN_IN = '/sign-in';

/** The answer on its way from the page Google leads to, to the sign-in screen. Memory only. */
let handed: GoogleAnswer | null = null;

export function handToSignIn(answer: GoogleAnswer | null): void {
  handed = answer;
}

/** Reading it changes nothing: React may throw a screen's first render away and draw it again. */
export function handedToSignIn(): GoogleAnswer | null {
  return handed;
}

/** What a sign-in at Google was made for, and the page that finishes it. Memory only. */
let confirmed: { confirms: string; path: string } | null = null;

export function handConfirmed(next: { confirms: string; path: string } | null): void {
  confirmed = next;
}

/** What the page at `path` finishes now; good once. */
export function takeConfirmed(path: string): string | null {
  if (confirmed?.path !== path) return null;
  const { confirms } = confirmed;
  confirmed = null;
  return confirms;
}

/** What nobody took is dropped once another page is shown: no later visit begins with it. */
export function followGoogleAnswer(path: string): void {
  if (path === GOOGLE_RETURN.path) return;
  if (path !== SIGN_IN) handed = null;
  if (path !== confirmed?.path) confirmed = null;
}
