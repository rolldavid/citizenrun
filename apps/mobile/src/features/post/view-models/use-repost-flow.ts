import { ApiError } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';

import { useRepostMutations } from '../data/use-repost-mutations';

import { initialRepostFlowState, repostFlowReducer } from './repost-flow.state';
import type { RepostFlowAction, RepostFlowState } from './repost-flow.state';
import type { RepostFlow, RepostTarget } from './repost-flow.types';

export type RepostFlowOptions = { onDone?: (target: RepostTarget) => void };

function codeOf(error: unknown): ErrorCode {
  return error instanceof ApiError ? error.code : 'internal';
}

/**
 * The repost dialog shared by Home, the post view and the office page: E-POST-07 for a post,
 * E-POST-09 for an office. The note is held only while the dialog is open; it is never logged or
 * stored on the device.
 */
export function useRepostFlow(options?: RepostFlowOptions): RepostFlow {
  const { repost, shareOffice } = useRepostMutations();
  const [state, dispatch] = useReducer(repostFlowReducer, initialRepostFlowState);
  // The same reducer, read at once: a second confirm in the same tick sees 'sending'.
  const live = useRef<RepostFlowState>(initialRepostFlowState);
  const act = useCallback((action: RepostFlowAction) => {
    live.current = repostFlowReducer(live.current, action);
    dispatch(action);
  }, []);
  const onDone = useRef(options?.onDone);
  useEffect(() => {
    onDone.current = options?.onDone;
  });

  const onOpen = useCallback(
    (target: RepostTarget) => {
      act({ type: 'open', target });
    },
    [act],
  );
  const onClose = useCallback(() => {
    act({ type: 'close' });
  }, [act]);
  const onConfirm = useCallback(
    (note: string | null) => {
      const { target, status } = live.current;
      if (target === null || status === 'sending') return;
      const line = note?.trim() ?? '';
      const sent = line === '' ? null : line;
      act({ type: 'send', note: sent });
      const request =
        target.kind === 'post' ? repost(target.postId, sent) : shareOffice(target.officeId, sent);
      request.then(
        () => {
          act({ type: 'succeeded', kind: target.kind });
          onDone.current?.(target);
        },
        (error: unknown) => {
          act({ type: 'failed', code: codeOf(error) });
        },
      );
    },
    [act, repost, shareOffice],
  );

  const { target, status, errorCode, notice } = state;
  return useMemo<RepostFlow>(
    () => ({ target, status, errorCode, notice, onOpen, onConfirm, onClose }),
    [target, status, errorCode, notice, onOpen, onConfirm, onClose],
  );
}
