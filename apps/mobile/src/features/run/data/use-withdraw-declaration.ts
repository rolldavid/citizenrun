import { acrossSessionsInit } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { withdrawDeclaration } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { dismissTo } from '@/lib/navigation';
import { holdSession } from '@/lib/session-generation';
import type { Href } from '@/lib/view-models/common.types';
import { failureCode, readApiFailure, useIsOnline } from '@/lib/view-models/query';

import { forgetDeclaration } from './forget-declaration';
import { removeRunDates } from './left-dates';
import type { DatedRun } from './left-dates';

export type WithdrawDeclaration = {
  withdraw: () => void;
  pending: boolean;
  errorCode: ErrorCode | null;
};

/** Stop running (E-RUN-05): the phone's events of the declaration go, the office reads Run again, and the plan closes. */
export function useWithdrawDeclaration(input: {
  declarationId: string;
  officeId: string;
  officeSlug: string;
  /** The office as the plan names it; null until the plan is read. */
  office: DatedRun['office'] | null;
  officeHref: Href;
}): WithdrawDeclaration {
  const { declarationId, officeId, officeSlug, office, officeHref } = input;
  const client = useQueryClient();
  const online = useIsOnline();
  const [pending, setPending] = useState(false);
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  const inFlight = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const withdraw = useCallback(() => {
    if (!online || inFlight.current || office === null) {
      return;
    }
    inFlight.current = true;
    setPending(true);
    setErrorCode(null);
    const isStillHere = holdSession();
    const run = async (): Promise<void> => {
      try {
        // Heard after a logout too: the dates of a run that has ended leave the phone all the same.
        await withdrawDeclaration(declarationId, acrossSessionsInit({}));
      } catch (error) {
        inFlight.current = false;
        if (mounted.current) {
          setPending(false);
          setErrorCode(failureCode(readApiFailure(error)));
        }
        return;
      }
      // The run is over whoever is here now, and its dates go. Nothing waits for the calendar.
      void removeRunDates({ id: declarationId, office }, isStillHere);
      const isSame = isStillHere();
      if (isSame) {
        forgetDeclaration(client, { declarationId, officeId, officeSlug });
      }
      inFlight.current = false;
      if (mounted.current) {
        setPending(false);
      }
      if (!isSame) {
        return;
      }
      dismissTo(officeHref);
    };
    void run();
  }, [online, client, declarationId, officeId, officeSlug, office, officeHref]);

  return useMemo(() => ({ withdraw, pending, errorCode }), [withdraw, pending, errorCode]);
}
