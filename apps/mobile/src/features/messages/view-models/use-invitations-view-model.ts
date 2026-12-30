import { ApiError } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { assertRouterPath } from '@/lib/router-path';

import { useGroupActions, useInvitations } from '../data/use-groups';

import { chatPath } from './chat-paths';
import type { InvitationsViewModel } from './inbox.types';
import type { SheetToast } from './new-chat.types';

/** What this person was invited to, with the two answers. */
export function useInvitationsViewModel(): InvitationsViewModel {
  const router = useRouter();
  const actions = useGroupActions();
  const { data, isError, hasNextPage, isFetchingNextPage, isFetching, fetchNextPage, refetch } =
    useInvitations(true);
  const [answering, setAnswering] = useState<InvitationsViewModel['answering']>(null);
  const [toast, setToast] = useState<SheetToast | null>(null);
  const isBusy = useRef(false);
  const inFront = useIsFocused();
  const isHere = useRef(inFront);
  useEffect(() => {
    isHere.current = inFront;
    return () => {
      isHere.current = false;
    };
  }, [inFront]);

  const answer = useCallback(
    (id: string, way: 'accept' | 'decline') => {
      if (isBusy.current) return;
      isBusy.current = true;
      setAnswering({ id, way });
      const asked =
        way === 'decline'
          ? actions.decline(id)
          : actions.accept(id).then((room) => {
              // Who went on elsewhere finds the group in the list.
              if (!isHere.current) return;
              const path: string = chatPath('group', room.id);
              assertRouterPath(path);
              router.push(path);
            });
      asked
        .catch((error: unknown) => {
          const code: ErrorCode = error instanceof ApiError ? error.code : 'internal';
          // It was taken back, or has run out: the list says what is left.
          if (code === 'invitation_closed' || code === 'not_found') void refetch();
          setToast((held) => ({
            seq: (held?.seq ?? 0) + 1,
            code: code === 'not_found' ? 'invitation_closed' : code,
          }));
        })
        .finally(() => {
          isBusy.current = false;
          setAnswering(null);
        });
    },
    [actions, refetch, router],
  );
  return {
    items: useMemo(() => data?.pages.flatMap((page) => page.invitations) ?? [], [data]),
    status: data !== undefined ? 'ready' : isError ? 'failed' : 'loading',
    more: hasNextPage ? (isFetchingNextPage ? 'loading' : 'idle') : null,
    answering,
    onAccept: useCallback(
      (id: string) => {
        answer(id, 'accept');
      },
      [answer],
    ),
    onDecline: useCallback(
      (id: string) => {
        answer(id, 'decline');
      },
      [answer],
    ),
    onMore: useCallback(() => {
      if (!isFetching) void fetchNextPage();
    }, [fetchNextPage, isFetching]),
    onRetry: useCallback(() => {
      void refetch();
    }, [refetch]),
    toast,
  };
}
