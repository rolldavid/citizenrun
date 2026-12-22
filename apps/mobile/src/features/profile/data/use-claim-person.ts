import type { ErrorCode } from '@citizenrun/shared';
import { useClaimPerson as useClaimPersonMutation } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';

import { failureCode, readApiFailure } from '@/lib/view-models/query';
import type { ApiFailure } from '@/lib/view-models/query';

import { PERSON_DETAIL_QUERIES } from './person-cache';

export type ClaimSent = { code: string; senderEmail: string; sendTo: string };
export type ClaimField = 'website' | 'senderEmail';

/** The field a refusal of E-PPL-05 belongs to; null when it is the dialog's own notice (D-798). */
export function claimFieldOf(failure: ApiFailure): ClaimField | null {
  if (failure.kind !== 'api') return null;
  if (failure.code === 'link_invalid') return 'website';
  if (failure.code === 'claim_email_domain_mismatch') return 'senderEmail';
  if (failure.code !== 'invalid_request') return null;
  if (failure.fields.senderEmail !== undefined) return 'senderEmail';
  return failure.fields.website !== undefined ? 'website' : null;
}

/**
 * "Is this you?" (E-PPL-05, D-798): not optimistic. The typed values are sent once and never kept
 * beyond the answer's instruction, never stored and never logged.
 */
export function useClaimPerson(personId: string | null): {
  sending: boolean;
  errorCode: ErrorCode | null;
  errorField: ClaimField | null;
  sent: ClaimSent | null;
  claim: (input: { website: string; senderEmail: string }) => void;
  reset: () => void;
} {
  const client = useQueryClient();
  const { mutate, isPending } = useClaimPersonMutation();
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const [errorField, setErrorField] = useState<ClaimField | null>(null);
  const [sent, setSent] = useState<ClaimSent | null>(null);
  // A second press in the same frame sees the first one in flight.
  const inFlight = useRef(false);

  const claim = useCallback(
    (input: { website: string; senderEmail: string }) => {
      if (personId === null || inFlight.current) return;
      inFlight.current = true;
      setErrorCode(null);
      setErrorField(null);
      mutate(
        { id: personId, data: { website: input.website, senderEmail: input.senderEmail } },
        {
          onSuccess: (answer) => {
            setSent({ code: answer.code, senderEmail: input.senderEmail, sendTo: answer.sendTo });
            // The page reads its pending claim again: viewer.claimStatus and viewer.pendingClaim.
            void client.invalidateQueries(PERSON_DETAIL_QUERIES);
          },
          onError: (error) => {
            const failure = readApiFailure(error);
            setErrorCode(failureCode(failure));
            setErrorField(claimFieldOf(failure));
          },
          onSettled: () => {
            inFlight.current = false;
          },
        },
      );
    },
    [client, mutate, personId],
  );

  const reset = useCallback(() => {
    setErrorCode(null);
    setErrorField(null);
    setSent(null);
  }, []);

  return { sending: isPending, errorCode, errorField, sent, claim, reset };
}
