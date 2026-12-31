import { GOOGLE_RETURN } from '@citizenrun/shared';

import type { GoogleSignInResult } from '@/platform/auth';

export type GoogleAnswer = {
  intent: 'sign_in' | 'reauth';
  /** Where the person goes on: what sign-in was opened for, or the page they signed in again on. */
  back: string | null;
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

/** An answer nobody took is dropped once another page is shown: no later sign-in begins with it. */
export function followGoogleAnswer(path: string): void {
  if (path !== SIGN_IN && path !== GOOGLE_RETURN.path) handed = null;
}
