import type { BallotLine, ErrorCode } from '@citizenrun/shared';
import {
  getGetDeclarationQueryKey,
  getGetOfficeQueryKey,
  getListDeclarationFormsQueryKey,
  getListMyDeclarationsInfiniteQueryKey,
  getListMyDeclarationsQueryKey,
  getListOfficeDeclarationsInfiniteQueryKey,
  getListOfficeDeclarationsQueryKey,
  updateDeclaration,
} from '@citizenrun/shared/api';
import type { UpdateDeclarationBody } from '@citizenrun/shared/api';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { failureCode, readApiFailure, useIsOnline } from '@/lib/view-models/query';

export type DeclarationChange =
  | { kind: 'step'; stepId: string; done: boolean }
  | { kind: 'ballotLine'; line: BallotLine | null }
  | { kind: 'public'; isPublic: boolean }
  | { kind: 'alerts'; nameInAlerts: boolean }
  | { kind: 'petition'; collected: number | null }
  | {
      kind: 'filed';
      filed: boolean;
      // Who set it: the runner's own tick ('user') or the close of the filing question
      // ('claimSurvey'). Never sent.
      source?: 'user' | 'claimSurvey';
      // The declaration's `filed` when the change was made. Never sent.
      wasFiled?: boolean;
    };

/** E-RUN-04's body for one change: exactly one key. */
export function bodyOf(change: DeclarationChange): UpdateDeclarationBody {
  switch (change.kind) {
    case 'step':
      return { steps: { [change.stepId]: change.done } };
    case 'ballotLine':
      return { ballotLine: change.line };
    case 'public':
      return { isPublic: change.isPublic };
    case 'alerts':
      return { nameInAlerts: change.nameInAlerts };
    case 'petition':
      return { petitionCollected: change.collected };
    case 'filed':
      return { filed: change.filed };
  }
}

export type UpdateDeclaration = {
  change: (change: DeclarationChange) => void;
  saving: DeclarationChange['kind'] | null;
  errorCode: ErrorCode | null;
};

/**
 * Every change of the run plan (E-RUN-04). Not optimistic: the plan changes when the server answers.
 * Changes share one mutation scope, so they are sent one after another and land in order.
 */
export function useUpdateDeclaration(input: {
  declarationId: string;
  officeId: string;
  officeSlug: string;
  /** Called once for each change the server accepted. */
  onSaved?: (change: DeclarationChange) => void;
}): UpdateDeclaration {
  const { declarationId, officeId, officeSlug, onSaved } = input;
  const client = useQueryClient();
  const online = useIsOnline();
  const [saving, setSaving] = useState<DeclarationChange['kind'] | null>(null);
  const [errorCode, setErrorCode] = useState<ErrorCode | null>(null);
  // The changes sent or queued and not yet answered.
  const queued = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const { mutate } = useMutation({
    mutationKey: ['run', 'updateDeclaration', declarationId],
    scope: { id: `declaration:${declarationId}` },
    mutationFn: (change: DeclarationChange) => updateDeclaration(declarationId, bodyOf(change)),
    onSuccess: (detail, change) => {
      client.setQueryData(getGetDeclarationQueryKey(declarationId), detail);
      if (change.kind === 'ballotLine') {
        // L-forms-match: the forms follow the line.
        void client.invalidateQueries({ queryKey: getListDeclarationFormsQueryKey(declarationId) });
      }
      if (change.kind === 'public') {
        void client.invalidateQueries({ queryKey: getGetOfficeQueryKey(officeSlug) });
        void client.invalidateQueries({ queryKey: getListOfficeDeclarationsQueryKey(officeId) });
        void client.invalidateQueries({
          queryKey: getListOfficeDeclarationsInfiniteQueryKey(officeId),
        });
        void client.invalidateQueries({ queryKey: getListMyDeclarationsQueryKey() });
        void client.invalidateQueries({ queryKey: getListMyDeclarationsInfiniteQueryKey() });
      }
      onSaved?.(change);
    },
    onError: (error) => {
      const code = failureCode(readApiFailure(error));
      if (mounted.current) {
        setErrorCode(code);
      }
      if (code === 'declaration_ended') {
        // The answer then carries endedAt; the office is left as it is, so the ended plan stays.
        void client.invalidateQueries({
          queryKey: getGetDeclarationQueryKey(declarationId),
          exact: true,
        });
      }
    },
    onSettled: () => {
      queued.current -= 1;
      if (queued.current === 0 && mounted.current) {
        setSaving(null);
      }
    },
  });

  const change = useCallback(
    (next: DeclarationChange) => {
      if (!online) {
        return;
      }
      setErrorCode(null);
      queued.current += 1;
      setSaving(next.kind);
      mutate(next);
    },
    [online, mutate],
  );

  return useMemo(() => ({ change, saving, errorCode }), [change, saving, errorCode]);
}
