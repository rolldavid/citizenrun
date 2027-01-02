import { ApiError } from '@citizenrun/shared';
import type { ErrorCode, RoomView, UserSummary } from '@citizenrun/shared';
import { useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { assertRouterPath } from '@/lib/router-path';
import { userHref } from '@/lib/view-models/user-href';

import type { GroupAct, GroupPeople, GroupStand, GroupWaits } from '@/lib/private-groups';
import { accountOf } from '@/lib/private-rooms';
import type { ChatOnScreen } from '@/lib/protected-chats';

import type { Chosen } from '../data/private-groups';
import { useGroupActions, useMembers, useSentInvitations } from '../data/use-groups';

import { canChange, groupPeople, membersByKeys } from './group.build';
import type { GroupEntry, GroupQuestion, GroupStep, GroupViewModel } from './group.types';
import { nameErrorOf, nameOf, newPeopleADay, refusedName, refusedPeople } from './new-chat.build';
import type { SheetToast } from './new-chat.types';
import { useChosenPeople } from './use-chosen-people';
import { usePeopleSearch } from './use-people-search';

/** A group that is private, as this device holds it. */
export type GroupByKeys = {
  /** Null while this device is not in it: then nothing of it can be changed here. */
  chat: ChatOnScreen | null;
  people: GroupPeople | null;
  /** How the group stands here: who was not let in can still be let in. */
  stand: GroupStand | GroupWaits | null;
  press: Chosen;
};

type Choice<Act = GroupAct> = Act extends { chat: ChatOnScreen } ? Omit<Act, 'chat'> : never;

const codeIn = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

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
  onAnswer,
  onReport,
  byKeys = null,
}: {
  room: RoomView;
  open: boolean;
  entry: GroupEntry;
  onClose: () => void;
  onLeave: () => void;
  /** Puts a question that was answered with no in the place of the message bar. */
  onAnswer?: ((key: string) => void) | undefined;
  onReport?: ((person: UserSummary) => void) | undefined;
  /** Null for a group that is not private. */
  byKeys?: GroupByKeys | null;
}): GroupViewModel {
  const router = useRouter();
  const { me } = useMe();
  const viewerId = me?.id ?? null;
  const madeAt = me?.createdAt ?? null;
  const actions = useGroupActions();
  const roomId = room.id;
  const chat = byKeys?.chat ?? null;
  const canRun = byKeys === null || chat !== null;
  const runs = canRun && room.role !== 'member';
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
  const listed = useMemo(() => data?.pages.flatMap((page) => page.members) ?? [], [data]);
  const keys = byKeys?.people ?? null;
  const stand = byKeys?.stand ?? null;
  const isWhole = data !== undefined && !members.hasNextPage;
  const people = useMemo(
    () =>
      groupPeople(keys === null ? listed : membersByKeys(listed, keys, { isWhole, stand }), {
        id: viewerId,
        role: canRun ? room.role : 'member',
      }),
    [canRun, isWhole, keys, listed, room.role, stand, viewerId],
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
          // The button was out of date: the members say what may be done now.
          if (codeIn(error) !== 'not_allowed') {
            showError(error instanceof ApiError ? error.code : 'internal');
          }
          void refetch();
        })
        .finally(() => {
          isBusy.current = false;
          setBusy(false);
        });
    },
    [refetch, showError],
  );
  const press = byKeys?.press ?? null;
  /** What was chosen with this press. In a private group this device hears of it first. */
  const choose = useCallback(
    (choice: Choice, ask: () => Promise<void>): Promise<void> =>
      press === null || chat === null ? ask() : press({ ...choice, chat }, ask),
    [chat, press],
  );
  /** The same about somebody of the group. */
  const chooseOf = useCallback(
    (target: string, of: (person: string) => Choice, ask: () => Promise<void>): Promise<void> => {
      const held = listed.find((each) => each.ref === target);
      const account = held === undefined ? null : accountOf(held);
      return account === null ? ask() : choose(of(account), ask);
    },
    [choose, listed],
  );
  const invitations = sent.data?.invitations;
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

  const { setRefused, setDayMost, clear } = chosen;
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
    isSealed: byKeys !== null,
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
        } else if (found.asks !== undefined && onAnswer !== undefined) {
          onClose();
          onAnswer(found.asks);
        } else if (found.user !== null) {
          const href: string = userHref(found.user);
          assertRouterPath(href);
          onClose();
          router.push(href);
        }
      },
      [onAnswer, onClose, router, step],
    ),
    onProfile,
    ...(onAnswer === undefined || person?.asks === undefined
      ? {}
      : {
          onAnswer: () => {
            const { asks } = person;
            onClose();
            if (asks !== undefined) onAnswer(asks);
          },
        }),
    ...(onReport === undefined || person?.user == null
      ? {}
      : {
          onReport: () => {
            onClose();
            if (person.user !== null) onReport(person.user);
          },
        }),
    onSetAdmin: useCallback(
      (isAdmin: boolean) => {
        const target = latest.current.ref;
        if (target === null) return;
        const role = isAdmin ? 'admin' : 'member';
        run(
          () =>
            chooseOf(
              target,
              (account) => ({ do: 'role', person: account, role }),
              () => actions.setRole(roomId, target, role),
            ),
          toMembers,
        );
      },
      [actions, chooseOf, roomId, run, toMembers],
    ),
    onAsk: useCallback((next: 'remove' | 'owner') => {
      setQuestion(next);
      setStep('confirm');
    }, []),
    onConfirm: useCallback(() => {
      const { ref: target, question: asked } = latest.current;
      if (target === null || asked === null) return;
      const handOver = (): Promise<void> =>
        chooseOf(
          target,
          (account) => ({ do: 'handOver', person: account }),
          () => actions.transfer(roomId, target),
        );
      if (asked === 'remove') {
        run(
          () =>
            chooseOf(
              target,
              (account) => ({ do: 'remove', people: [account] }),
              () => actions.removeMember(roomId, target),
            ),
          toMembers,
        );
      } else if (asked === 'owner') run(handOver, toMembers);
      else {
        run(handOver, () => {
          onClose();
          onLeave();
        });
      }
    }, [actions, chooseOf, onClose, onLeave, roomId, run, toMembers]),
    onInvite: useCallback(() => {
      setStep('invite');
    }, []),
    onSendInvitations: useCallback(() => {
      const { ids } = latest.current;
      if (ids.length === 0) return;
      run(
        () => choose({ do: 'invite', people: ids }, () => actions.invite(roomId, ids)),
        () => {
          clear();
          toMembers();
        },
        (error) => {
          if (press !== null && madeAt !== null && codeIn(error) === 'daily_limit_reached') {
            setDayMost(newPeopleADay(madeAt, Date.now()));
            return true;
          }
          const refused = refusedPeople(error, ids);
          setRefused(refused);
          return refused.length > 0;
        },
      );
    }, [actions, choose, clear, madeAt, press, roomId, run, setDayMost, setRefused, toMembers]),
    onTakeBack: useCallback(
      (invitationId: string) => {
        run(
          () => {
            const held = invitations?.find(({ id }) => id === invitationId);
            const account = held === undefined ? null : accountOf(held);
            const ask = (): Promise<void> => actions.withdraw(roomId, invitationId);
            return account === null ? ask() : choose({ do: 'remove', people: [account] }, ask);
          },
          () => undefined,
        );
      },
      [actions, choose, invitations, roomId, run],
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
        () => choose({ do: 'rename', name: nameOf(raw) }, () => actions.rename(roomId, raw)),
        toMembers,
        (error) => {
          const refusal = refusedName(error);
          setNameError(refusal);
          return refusal !== null;
        },
      );
    }, [actions, choose, roomId, run, toMembers]),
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
