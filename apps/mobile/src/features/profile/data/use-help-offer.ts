import type { ErrorCode } from '@citizenrun/shared';
import { useOfferHelp, useWithdrawHelp } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';

import { navigateTo } from '@/lib/navigation';
import type { Href } from '@/lib/view-models/common.types';
import { failureCode, readApiFailure } from '@/lib/view-models/query';

import { signInHrefFor } from '../view-models/person.build';

import { afterOffer } from './help-offer';
import { INBOX_QUERIES, PERSON_DETAIL_QUERIES, USER_PROFILE_QUERIES } from './person-cache';

/**
 * "I'll help" (E-HELP-01) and its withdrawal (E-HELP-02). Not optimistic: `offered` is the input
 * until the refetched read changes it. It reports no feed event itself.
 */
export function useHelpOffer(input: {
  candidateUserId: string | null;
  offered: boolean;
  signedIn: boolean;
  returnPath: Href;
}): { offered: boolean; sending: boolean; errorCode: ErrorCode | null; toggle: () => void } {
  const { candidateUserId, offered, signedIn, returnPath } = input;
  const client = useQueryClient();
  const offer = useOfferHelp();
  const withdraw = useWithdrawHelp();
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  // A second press in the same frame sees the first one in flight.
  const inFlight = useRef(false);
  const offerMutate = offer.mutate;
  const withdrawMutate = withdraw.mutate;

  const toggle = useCallback(() => {
    if (candidateUserId === null || inFlight.current) return;
    if (!signedIn) {
      navigateTo(signInHrefFor(returnPath));
      return;
    }
    inFlight.current = true;
    setErrorCode(null);
    const reread = (): void => {
      void client.invalidateQueries(PERSON_DETAIL_QUERIES);
      void client.invalidateQueries(USER_PROFILE_QUERIES);
      void client.invalidateQueries(INBOX_QUERIES);
    };
    const settled = {
      onError: (error: unknown) => {
        setErrorCode(failureCode(readApiFailure(error)));
      },
      onSettled: () => {
        inFlight.current = false;
      },
    };
    if (offered) {
      withdrawMutate({ id: candidateUserId }, { onSuccess: reread, ...settled });
      return;
    }
    offerMutate(
      { id: candidateUserId },
      {
        onSuccess: (answer) => {
          reread();
          // The thread opens with the fixed first message already sent; with no thread, the page
          // stays and reads the offered state.
          const next = afterOffer(answer.conversationId);
          if (next !== null) navigateTo(next);
        },
        ...settled,
      },
    );
  }, [candidateUserId, client, offered, offerMutate, returnPath, signedIn, withdrawMutate]);

  return { offered, sending: offer.isPending || withdraw.isPending, errorCode, toggle };
}
