import type { ErrorCode } from '@citizenrun/shared';
import { getGetPersonQueryKey, useUpdatePersonLinks } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';

import { failureCode, readApiFailure } from '@/lib/view-models/query';

export type PersonLinksInput = {
  website: string | null;
  donateUrl: string | null;
  volunteerUrl: string | null;
};

/**
 * The owner's "Edit links" (E-PPL-06): the answer holds the proposal in `pendingLinks`, and the live
 * links change only after a review (INV-29). The typed links are never stored or logged.
 */
export function useSavePersonLinks(person: { id: string; slug: string } | null): {
  saving: boolean;
  errorCode: ErrorCode | null;
  save: (links: PersonLinksInput) => void;
} {
  const client = useQueryClient();
  const { mutate, isPending } = useUpdatePersonLinks();
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const inFlight = useRef(false);
  const id = person?.id ?? null;
  const slug = person?.slug ?? null;

  const save = useCallback(
    (links: PersonLinksInput) => {
      if (id === null || slug === null || inFlight.current) return;
      inFlight.current = true;
      setErrorCode(null);
      mutate(
        {
          id,
          data: {
            website: links.website,
            donateUrl: links.donateUrl,
            volunteerUrl: links.volunteerUrl,
          },
        },
        {
          onSuccess: (answer) => {
            // The person as stored now: pendingLinks holds the proposal (INV-29).
            client.setQueryData(getGetPersonQueryKey(slug), answer);
          },
          onError: (error) => {
            setErrorCode(failureCode(readApiFailure(error)));
          },
          onSettled: () => {
            inFlight.current = false;
          },
        },
      );
    },
    [client, id, mutate, slug],
  );

  return { saving: isPending, errorCode, save };
}
