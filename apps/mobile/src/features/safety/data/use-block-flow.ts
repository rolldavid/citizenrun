import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { BlockFlow } from '@/lib/view-models/common.types';
import { useIsOnline } from '@/lib/view-models/query';

import { blockUser } from './block-requests';

type FlowState = Pick<BlockFlow, 'target' | 'status'>;

const CLOSED: FlowState = { target: null, status: 'idle' };

/**
 * The confirming dialog of a block (E-USR-07). After the block every cached query is marked stale,
 * since any list may hold the pair's content (INV-31): the active ones refetch now, the rest on
 * their next use. Nothing is dropped from the cache.
 */
export function useBlockFlow(options?: { onBlocked?: (userId: string) => void }): BlockFlow {
  const client = useQueryClient();
  const online = useIsOnline();
  const [state, setState] = useState<FlowState>(CLOSED);
  const live = useRef<FlowState>(CLOSED);
  const opening = useRef(0);
  const onBlocked = useRef(options?.onBlocked);

  useEffect(() => {
    onBlocked.current = options?.onBlocked;
  });

  const update = useCallback((next: FlowState) => {
    live.current = next;
    setState(next);
  }, []);

  const onOpen = useCallback<BlockFlow['onOpen']>(
    (target) => {
      opening.current += 1;
      update({ target, status: 'idle' });
    },
    [update],
  );

  const onClose = useCallback(() => {
    opening.current += 1;
    update(CLOSED);
  }, [update]);

  const onConfirm = useCallback(() => {
    const { target, status } = live.current;
    if (target === null || status === 'sending' || !online) return;
    const ticket = opening.current;
    update({ target, status: 'sending' });
    void blockUser(target.userId).then((outcome) => {
      if (outcome.ok) {
        // The block holds whether or not the dialog is still open.
        void client.invalidateQueries();
        onBlocked.current?.(target.userId);
      }
      if (opening.current !== ticket) return;
      update(outcome.ok ? { target: null, status: 'done' } : { target, status: 'error' });
    });
  }, [client, online, update]);

  useEffect(
    () => () => {
      opening.current += 1;
    },
    [],
  );

  return useMemo(
    () => ({ ...state, onOpen, onConfirm, onClose }),
    [state, onOpen, onConfirm, onClose],
  );
}
