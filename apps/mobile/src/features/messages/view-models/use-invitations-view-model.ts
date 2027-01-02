import { ApiError } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { chatOfRoom, groupOfChat, useOpenGroups } from '@/lib/private-groups-here';
import { privateInvitation } from '@/lib/private-rooms';
import { assertRouterPath } from '@/lib/router-path';

import { useChosen } from '../data/private-groups';
import { useGroupActions, useInvitations } from '../data/use-groups';
import { useSealedList } from '../data/use-sealed-chats';

import { chatPath } from './chat-paths';
import type { InvitationEntry, InvitationsViewModel } from './inbox.types';
import type { SheetToast } from './new-chat.types';

/** What this person was invited to, with the two answers. */
export function useInvitationsViewModel(): InvitationsViewModel {
  const router = useRouter();
  const actions = useGroupActions();
  const { data, isError, hasNextPage, isFetchingNextPage, isFetching, fetchNextPage, refetch } =
    useInvitations(true);
  const groups = useOpenGroups(useMe().me);
  const press = useChosen(groups);
  const isPrivate = groups !== null;
  const chats = useSealedList(groups).data;
  const items = useMemo(
    () =>
      (data?.pages.flatMap((page) => page.invitations) ?? []).map((invitation): InvitationEntry => {
        const own = isPrivate ? privateInvitation(invitation) : null;
        if (own === null) return invitation;
        // As whoever invites has signed it, where their device was here already.
        const group = groupOfChat(chatOfRoom(chats, own.room));
        const isTheirs =
          group?.stand.is === 'invited' && group.stand.letInBy === invitation.inviter.id;
        return {
          ...invitation,
          groupName: (isTheirs ? group.name : null) ?? invitation.groupName,
          seal: { people: own.people, isFull: own.isFull },
        };
      }),
    [chats, data, isPrivate],
  );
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
      const held = items.find((one) => one.id === id);
      const room = held === undefined ? null : (privateInvitation(held)?.room ?? null);
      // Of a private group this device hears the answer first, with the name that stood over it.
      const accept = (): ReturnType<typeof actions.accept> =>
        room === null || held === undefined
          ? actions.accept(id)
          : press(
              {
                do: 'join',
                room,
                name: held.groupName,
                inviter: held.inviter.id,
                letInBy: null,
              },
              () => actions.accept(id),
            );
      const decline = (): Promise<void> =>
        room === null
          ? actions.decline(id)
          : press({ do: 'decline', room }, () => actions.decline(id));
      const asked =
        way === 'decline'
          ? decline()
          : accept().then((joined) => {
              // Who went on elsewhere finds the group in the list.
              if (!isHere.current) return;
              const path: string = chatPath('group', joined.id);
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
    [actions, items, press, refetch, router],
  );
  return {
    items,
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
