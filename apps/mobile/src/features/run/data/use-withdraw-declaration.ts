import type { ErrorCode } from '@citizenrun/shared';
import {
  getGetDeclarationQueryKey,
  getGetOfficeQueryKey,
  getListMyDeclarationsInfiniteQueryKey,
  getListMyDeclarationsQueryKey,
  getListOfficeDeclarationsInfiniteQueryKey,
  getListOfficeDeclarationsQueryKey,
  withdrawDeclaration,
} from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { patchOfficeViewerEverywhere } from '@/features/office';
import { dismissTo } from '@/lib/navigation';
import { applyFeedPatch } from '@/lib/optimistic-feed';
import type { Href } from '@/lib/view-models/common.types';
import { failureCode, readApiFailure, useIsOnline } from '@/lib/view-models/query';
import { calendar } from '@/platform/calendar';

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
    const run = async (): Promise<void> => {
      try {
        await withdrawDeclaration(declarationId);
      } catch (error) {
        inFlight.current = false;
        if (mounted.current) {
          setPending(false);
          setErrorCode(failureCode(readApiFailure(error)));
        }
        return;
      }
      // D-172: Android deletes the app's events of this declaration; iOS and the web do nothing.
      await calendar.removeDeclarationEvents(declarationId);
      patchOfficeViewerEverywhere(client, officeId, { running: false, declarationId: null });
      applyFeedPatch(client, { entity: 'office', id: officeId, running: false });
      void client.invalidateQueries({ queryKey: getGetOfficeQueryKey(officeSlug) });
      void client.invalidateQueries({ queryKey: getListOfficeDeclarationsQueryKey(officeId) });
      void client.invalidateQueries({
        queryKey: getListOfficeDeclarationsInfiniteQueryKey(officeId),
      });
      void client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
      void client.invalidateQueries({ queryKey: getListMyDeclarationsInfiniteQueryKey() });
      client.removeQueries({ queryKey: getGetDeclarationQueryKey(declarationId), exact: true });
      inFlight.current = false;
      if (mounted.current) {
        setPending(false);
      }
      dismissTo(officeHref);
    };
    void run();
  }, [online, client, declarationId, officeId, officeSlug, officeHref]);

  return useMemo(() => ({ withdraw, pending, errorCode }), [withdraw, pending, errorCode]);
}
