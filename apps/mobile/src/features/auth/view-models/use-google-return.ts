import { START_PATH } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { handConfirmed, handToSignIn } from '@/lib/google-answer';
import { replaceWith, signInHref } from '@/lib/navigation';
import { failureCode } from '@/lib/view-models/query';

import { takeGoogleReturn } from '../data/google-return';
import type { GoogleReturn } from '../data/google-return';
import { startSession } from '../data/session-start';
import { postGoogleToken, retryAfterOf } from '../data/sign-in-requests';

import type { SignInViewModel } from './sign-in.types';

export type GoogleReturnViewModel = {
  /** Why signing in again did not work; null while it is under way. */
  notice: SignInViewModel['notice'];
  onBack: () => void;
};

/**
 * The page Google leads back to. A sign-in goes on on the sign-in screen, which knows what a new person
 * is asked; signing in again is finished here and leads back to the page it was asked on.
 */
export function useGoogleReturn(): GoogleReturnViewModel {
  const client = useQueryClient();
  const [notice, setNotice] = useState<SignInViewModel['notice']>(null);
  const taken = useRef<GoogleReturn | null | undefined>(undefined);
  const goBack = (): void => {
    replaceWith(taken.current?.back ?? START_PATH);
  };

  useEffect(() => {
    if (taken.current !== undefined) return;
    const answer = takeGoogleReturn();
    taken.current = answer;
    if (answer === null) {
      replaceWith('/sign-in');
      return;
    }
    if (answer.intent === 'sign_in') {
      handToSignIn(answer);
      replaceWith(answer.back === null ? '/sign-in' : signInHref(answer.back));
      return;
    }
    const { result, nonce, back, confirms } = answer;
    if (result.kind === 'cancelled') {
      replaceWith(back ?? START_PATH);
      return;
    }
    void (async () => {
      const outcome =
        result.kind === 'token'
          ? await postGoogleToken({ idToken: result.idToken, nonce, intent: 'reauth', confirms })
          : null;
      if (outcome === null) {
        setNotice({ code: 'generic', retryAfterSeconds: null });
        return;
      }
      if (!outcome.ok) {
        const { failure } = outcome;
        setNotice({ code: failureCode(failure), retryAfterSeconds: retryAfterOf(failure) });
        return;
      }
      if ((await startSession(outcome.value, client)) === 'store_failed') {
        setNotice({ code: 'generic', retryAfterSeconds: null });
        return;
      }
      // The page finishes what the person signed in for: nothing else is pressed.
      if (confirms !== null && back !== null) handConfirmed({ confirms, path: back });
      replaceWith(back ?? START_PATH);
    })();
  }, [client]);

  return { notice, onBack: goBack };
}
