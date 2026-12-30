import { ApiError } from '@citizenrun/shared';
import type { ErrorCode, RoomView } from '@citizenrun/shared';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { assertRouterPath } from '@/lib/router-path';
import { userHref } from '@/lib/view-models/user-href';

import { useGroupActions, useMembers, useSentInvitations } from '../data/use-groups';

import { canChange, groupPeople } from './group.build';
import type { GroupEntry, GroupQuestion, GroupStep, GroupViewModel } from './group.types';
import { nameErrorOf, refusedName, refusedPeople } from './new-chat.build';
import type { SheetToast } from './new-chat.types';
import { useChosenPeople } from './use-chosen-people';
import { usePeopleSearch } from './use-people-search';

/**
 * The sheet of a group: its members and what may be done about them, invitations, and its name. Each
 * opening is one of its own. `onLeave` is what leaves the room, once somebody else owns it.
 */
export function useGroupViewModel({
  room,
  open,
  entry,
  onClose,
  onLeave,
}: {
  room: RoomView;
  open: boolean;
  entry: GroupEntry;
  onClose: () => void;
  onLeave: () => void;
}): GroupViewModel {
  const router = useRouter();
  const viewerId = useMe().me?.id ?? null;
  const actions = useGroupActions();
  const roomId = room.id;
  const runs = room.role !== 'member';
  const [step, setStep] = useState<GroupStep>(entry);
  const [ref, setRef] = useState<string | null>(null);
  const [question, setQuestion] = useState<GroupQuestion | null>(null);
  const [name, setName] = useState(room.title);
  const [nameError, setNameError] = useState<GroupViewModel['nameError']>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<SheetToast | null>(null);
  const showError = useCallback((code: ErrorCode) => {
    setToast((held) => ({ seq: (held?.seq ?? 0) + 1, code }));
  }, []);

  const members = useMembers(roomId, open);
  const sent = useSentInvitations(roomId, open && runs);
  const search = usePeopleSearch(open && step === 'invite', showError);
  const chosen = useChosenPeople(search);
  const { data } = members;
  const people = useMemo(
    () =>
      groupPeople(data?.pages.flatMap((page) => page.members) ?? [], {
        id: viewerId,
        role: room.role,
      }),
    [data, room.role, viewerId],
  );
  // The next pages come by themselves: a group is small, and somebody looks for one person in it.
  const { hasNextPage, isFetching, isError, fetchNextPage, refetch } = members;
  useEffect(() => {
    if (open && hasNextPage && !isFetching && !isError) void fetchNextPage();
  }, [open, hasNextPage, isFetching, isError, fetchNextPage]);

  const latest = useRef({ people, name, title: room.title, ids: chosen.ids, ref, question });
  useEffect(() => {
    latest.current = { people, name, title: room.title, ids: chosen.ids, ref, question };
  });

  const isBusy = useRef(false);
  /** One change at a time. What failed is said, and the members are read again: they may have changed. */
  const run = useCallback(
    (ask: () => Promise<unknown>, then: () => void, refused?: (error: unknown) => boolean) => {
      if (isBusy.current) return;
      isBusy.current = true;
      setBusy(true);
      ask()
        .then(then, (error: unknown) => {
          if (refused?.(error) === true) return;
          showError(error instanceof ApiError ? error.code : 'internal');
          void refetch();
        })
        .finally(() => {
          isBusy.current = false;
          setBusy(false);
        });
    },
    [refetch, showError],
  );
  const toMembers = useCallback(() => {
    setStep('members');
  }, []);

  const onProfile = useCallback(() => {
    const user = latest.current.people.find((each) => each.ref === latest.current.ref)?.user;
    if (user == null) return;
    const href: string = userHref(user);
    assertRouterPath(href);
    onClose();
    router.push(href);
  }, [onClose, router]);

  const { setRefused, clear } = chosen;
  const person = people.find((each) => each.ref === ref) ?? null;
  const back: Readonly<Record<GroupStep, GroupStep | null>> = {
    members: null,
    successor: null,
    person: 'members',
    confirm: question === 'handOver' ? 'successor' : 'person',
    invite: 'members',
    name: 'members',
  };
  // Nothing of a step is left for somebody who may not take it any more.
  const isOver =
    (step === 'person' && (person === null || !canChange(person))) ||
    (step === 'confirm' && person === null) ||
    (!runs && (step === 'invite' || step === 'name'));
  const before = back[isOver ? 'members' : step];
  return {
    open,
    step: isOver ? 'members' : step,
    status: data !== undefined ? 'ready' : isError ? 'failed' : 'loading',
    people,
    invited: useMemo(
      () =>
        runs
          ? (sent.data?.invitations.map(({ id, invitee }) => ({ id, user: invitee })) ?? [])
          : [],
      [runs, sent.data],
    ),
    runs,
    person,
    question,
    search,
    chosen,
    name,
    nameError,
    busy,
    onRetry: useCallback(() => {
      void refetch();
    }, [refetch]),
    onPerson: useCallback(
      (next: string) => {
        const found = latest.current.people.find((each) => each.ref === next);
        if (found === undefined) return;
        setRef(next);
        if (step === 'successor') {
          setQuestion('handOver');
          setStep('confirm');
        } else if (canChange(found)) {
          setStep('person');
        } else if (found.user !== null) {
          const href: string = userHref(found.user);
          assertRouterPath(href);
          onClose();
          router.push(href);
        }
      },
      [onClose, router, step],
    ),
    onProfile,
    onSetAdmin: useCallback(
      (isAdmin: boolean) => {
        const target = latest.current.ref;
        if (target === null) return;
        run(() => actions.setRole(roomId, target, isAdmin ? 'admin' : 'member'), toMembers);
      },
      [actions, roomId, run, toMembers],
    ),
    onAsk: useCallback((next: 'remove' | 'owner') => {
      setQuestion(next);
      setStep('confirm');
    }, []),
    onConfirm: useCallback(() => {
      const { ref: target, question: asked } = latest.current;
      if (target === null || asked === null) return;
      if (asked === 'remove') run(() => actions.removeMember(roomId, target), toMembers);
      else if (asked === 'owner') run(() => actions.transfer(roomId, target), toMembers);
      else {
        run(
          () => actions.transfer(roomId, target),
          () => {
            onClose();
            onLeave();
          },
        );
      }
    }, [actions, onClose, onLeave, roomId, run, toMembers]),
    onInvite: useCallback(() => {
      setStep('invite');
    }, []),
    onSendInvitations: useCallback(() => {
      const { ids } = latest.current;
      if (ids.length === 0) return;
      run(
        () => actions.invite(roomId, ids),
        () => {
          clear();
          toMembers();
        },
        (error) => {
          const refused = refusedPeople(error, ids);
          setRefused(refused);
          return refused.length > 0;
        },
      );
    }, [actions, clear, roomId, run, setRefused, toMembers]),
    onTakeBack: useCallback(
      (invitationId: string) => {
        run(
          () => actions.withdraw(roomId, invitationId),
          () => undefined,
        );
      },
      [actions, roomId, run],
    ),
    onRename: useCallback(() => {
      setName(latest.current.title);
      setNameError(null);
      setStep('name');
    }, []),
    onName: useCallback((next: string) => {
      setName(next);
      setNameError(null);
    }, []),
    onSaveName: useCallback(() => {
      const raw = latest.current.name;
      const wrong = nameErrorOf(raw);
      setNameError(wrong);
      if (wrong !== null) return;
      run(
        () => actions.rename(roomId, raw),
        toMembers,
        (error) => {
          const refusal = refusedName(error);
          setNameError(refusal);
          return refusal !== null;
        },
      );
    }, [actions, roomId, run, toMembers]),
    onBack:
      before === null
        ? null
        : () => {
            setStep(before);
          },
    onClose,
    toast,
  };
}
