import type { NonceResult } from '@citizenrun/shared';

import { auth } from '@/platform/auth';
import type { GoogleSignInResult } from '@/platform/auth';
import { storage } from '@/platform/storage';

import type { SignInIntent } from './sign-in-requests';

export type GoogleReturn = {
  intent: SignInIntent;
  /** Where the person goes on: what sign-in was opened for, or the page they signed in again on. */
  back: string | null;
  /** The raw nonce its token is sent to the server with. */
  nonce: string;
  result: GoogleSignInResult;
};

/** Keeps what a sign-in at Google is checked against, as the page is left for it. */
export function keepGoogleRedirect(
  { nonce, nonceHash, state }: Pick<NonceResult, 'nonce' | 'nonceHash' | 'state'>,
  { intent, back }: Pick<GoogleReturn, 'intent' | 'back'>,
): void {
  storage.set('google.redirect', {
    nonce,
    nonceHash,
    state,
    intent,
    back,
    startedAt: new Date().toISOString(),
  });
}

/** What the page came back from Google with, once; null where it was opened in another way. */
export function takeGoogleReturn(): GoogleReturn | null {
  const sent = storage.get('google.redirect');
  storage.remove('google.redirect');
  const result = auth.takeGoogleReturn(sent);
  if (result === null) return null;
  return {
    intent: sent?.intent ?? 'sign_in',
    back: sent?.back ?? null,
    nonce: sent?.nonce ?? '',
    result,
  };
}

/** The answer on its way from the page Google leads to, to the sign-in screen. Memory only. */
let handed: GoogleReturn | null = null;

export function handToSignIn(answer: GoogleReturn | null): void {
  handed = answer;
}

/** Reading it changes nothing: React may throw a screen's first render away and draw it again. */
export function handedToSignIn(): GoogleReturn | null {
  return handed;
}
