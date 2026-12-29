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
  officeHref: Href;
}): WithdrawDeclaration {
  const { declarationId, officeId, officeSlug, officeHref } = input;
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
    if (!online || inFlight.current) {
      return;
    }
    inFlight.current = true;
    setPending(true);
    setErrorCode(null);
    const isSameSession = holdSession();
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
      await forgetDeclaration(client, { declarationId, officeId, officeSlug }, isSameSession);
      inFlight.current = false;
      if (mounted.current) {
        setPending(false);
      }
      if (!isSameSession()) {
        return;
      }
      dismissTo(officeHref);
    };
    void run();
  }, [online, client, declarationId, officeId, officeSlug, officeHref]);

  return useMemo(() => ({ withdraw, pending, errorCode }), [withdraw, pending, errorCode]);
}
