import type { NonceResult } from '@citizenrun/shared';

import type { GoogleAnswer } from '@/lib/google-answer';
import { safeInternalPath } from '@/lib/navigation';
import { auth } from '@/platform/auth';
import { storage } from '@/platform/storage';

export type GoogleReturn = GoogleAnswer;

/** Keeps what a sign-in at Google is checked against, as the page is left for it. */
export function keepGoogleRedirect(
  { nonce, nonceHash, state }: Pick<NonceResult, 'nonce' | 'nonceHash' | 'state'>,
  { intent, back, confirms }: Pick<GoogleReturn, 'intent' | 'back' | 'confirms'>,
): void {
  storage.set('google.redirect', {
    nonce,
    nonceHash,
    state,
    intent,
    ...(confirms === null ? {} : { confirms }),
    // An address that leads nowhere here is left out: the person goes on to the start page.
    back: back !== null && safeInternalPath(back) === back ? back : null,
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
    confirms: sent?.confirms ?? null,
    nonce: sent?.nonce ?? '',
    result,
  };
}
