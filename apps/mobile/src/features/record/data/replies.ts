import { isIssueId } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useDeletePersonReply, usePutPersonReply } from '@citizenrun/shared/api';
import { useCallback, useEffect, useRef } from 'react';

import { failureCode, readApiFailure } from '@/lib/view-models/query';

export type ReplyAnswer = { ok: true } | { ok: false; code: ErrorCode };

/**
 * E-REC-09. Never optimistic: no onMutate and no cache patch; the section refetches after the answer.
 * The mutation is reset once it answers, so the reply's text stays in no cache.
 */
export function usePutPersonReplyMutation(): (input: {
  id: string;
  issueId: string;
  text: string;
}) => Promise<ReplyAnswer> {
  const mutation = usePutPersonReply({ mutation: { retry: false, gcTime: 0 } });
  const latest = useRef(mutation);
  useEffect(() => {
    latest.current = mutation;
  });

  return useCallback(
    async (input: { id: string; issueId: string; text: string }): Promise<ReplyAnswer> => {
      // A topic id the API would refuse is never sent.
      if (!isIssueId(input.issueId)) {
        return { ok: false, code: 'invalid_request' };
      }
      try {
        await latest.current.mutateAsync({
          id: input.id,
          issueId: input.issueId,
          data: { text: input.text },
        });
        return { ok: true };
      } catch (error) {
        return { ok: false, code: failureCode(readApiFailure(error)) };
      } finally {
        latest.current.reset();
      }
    },
    [],
  );
}

/** E-REC-10. Never optimistic: the section refetches after the answer. */
export function useDeletePersonReplyMutation(): (input: {
  id: string;
  issueId: string;
}) => Promise<ReplyAnswer> {
  const mutation = useDeletePersonReply({ mutation: { retry: false, gcTime: 0 } });
  const latest = useRef(mutation);
  useEffect(() => {
    latest.current = mutation;
  });

  return useCallback(async (input: { id: string; issueId: string }): Promise<ReplyAnswer> => {
    if (!isIssueId(input.issueId)) {
      return { ok: false, code: 'invalid_request' };
    }
    try {
      await latest.current.mutateAsync({ id: input.id, issueId: input.issueId });
      return { ok: true };
    } catch (error) {
      return { ok: false, code: failureCode(readApiFailure(error)) };
    } finally {
      latest.current.reset();
    }
  }, []);
}
