import { ApiError, newId } from '@citizenrun/shared';
import type { ErrorCode, SharedItem } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useIsFocused, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { canMakeGroups, groupsNow, isGroupExists } from '@/lib/private-groups-here';
import { assertRouterPath } from '@/lib/router-path';
import { addressPendingShare, clearPendingShare, rememberRecipient } from '@/lib/share-handoff';
import type { Href } from '@/lib/view-models/common.types';

import { fetchConversationLookup } from '../data/use-conversation-lookup';
import { joinsOpenIn } from '../data/use-chats';
import { useGroupActions } from '../data/use-groups';
import { refreshSealed } from '../data/use-sealed-chats';

import { EXPLORE_PATH, chatPath } from './chat-paths';
import { nameErrorOf, nameOf, pickOutcome, refusedName, refusedPeople } from './new-chat.build';
import type { NewChatStep, NewChatViewModel, SheetToast } from './new-chat.types';
import { useChosenPeople } from './use-chosen-people';
import { usePeopleSearch } from './use-people-search';

/**
 * New chat, from the first press to the open chat: a direct message, a group with its people and its
 * name, or the way to a discussion. Each opening of the sheet is one of its own; people and name
 * are kept while one goes back and forth in it.
 */
export function useNewChatViewModel({
  open,
  sharing,
  onClose,
}: {
  open: boolean;
  sharing: SharedItem | null;
  onClose: () => void;
}): NewChatViewModel {
  const client = useQueryClient();
  const router = useRouter();
  const groups = useGroupActions();
  const { me } = useMe();
  // As the list said when the sheet was opened: no discussion comes or goes while it is.
  const [roomsOpen] = useState(() => joinsOpenIn(client));
  const groupsOpen = roomsOpen || canMakeGroups(me);
  // Where only a direct message can begin there is nothing to choose. Right after the app was opened it may
  // not be known yet who this is: then the choice is shown, and a group stands in it once it can be made.
  const [first] = useState<NewChatStep>(() =>
    sharing !== null || (me !== null && !groupsOpen) ? 'direct' : 'choice',
  );
  const [step, setStep] = useState<NewChatStep>(first);
  const [toast, setToast] = useState<SheetToast | null>(null);
  const showError = useCallback((code: ErrorCode) => {
    setToast((held) => ({ seq: (held?.seq ?? 0) + 1, code }));
  }, []);
  const showFailure = useCallback(
    (error: unknown) => {
      showError(error instanceof ApiError ? error.code : 'internal');
    },
    [showError],
  );
  const people = usePeopleSearch(open && step !== 'choice', showError);
  const chosen = useChosenPeople(people);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<NewChatViewModel['nameError']>(null);
  const [creating, setCreating] = useState(false);
  // One key for the same people and the same name: however often it is sent, one group is made.
  const lastTry = useRef<{ key: string; of: string } | null>(null);

  const isHere = useIsFocused() && open;
  const latest = useRef({ people, name, ids: chosen.ids, isHere });
  useEffect(() => {
    latest.current = { people, name, ids: chosen.ids, isHere };
    return () => {
      latest.current = { ...latest.current, isHere: false };
    };
  });

  const goTo = useCallback(
    (href: Href) => {
      onClose();
      assertRouterPath(href);
      router.push(href);
    },
    [onClose, router],
  );

  const isBusy = useRef(false);
  const onPick = useCallback(
    (userId: string) => {
      if (isBusy.current) return;
      isBusy.current = true;
      const { recent, results } = latest.current.people;
      const entry = [...recent, ...results].find(({ user }) => user.id === userId);
      if (entry !== undefined) rememberRecipient(entry.user);
      void fetchConversationLookup(client, userId)
        .then((lookup) => {
          // Whoever closed the sheet or left the page goes nowhere.
          if (!latest.current.isHere) return;
          const outcome = pickOutcome(lookup, userId);
          if (outcome.kind === 'refuse') {
            showError(outcome.code);
            return;
          }
          if (sharing !== null) addressPendingShare(outcome.target);
          goTo(outcome.href);
        }, showFailure)
        .finally(() => {
          isBusy.current = false;
        });
    },
    [client, goTo, sharing, showError, showFailure],
  );

  const { setRefused } = chosen;
  const onCreate = useCallback(() => {
    if (isBusy.current) return;
    const { name: raw, ids: inviteeIds } = latest.current;
    const wrong = nameErrorOf(raw);
    setNameError(wrong);
    if (wrong !== null) return;
    const of = JSON.stringify([raw, inviteeIds]);
    if (lastTry.current?.of !== of) lastTry.current = { key: newId(), of };
    isBusy.current = true;
    setCreating(true);
    groups
      .create({ createKey: lastTry.current.key, name: raw, inviteeIds: [...inviteeIds] })
      .then(async (room) => {
        const open = groupsNow(me);
        if (open === null || me === null) return room;
        await open.chats
          .beginGroup({ room: room.id, name: nameOf(raw), chosen: inviteeIds, people: [me.id] })
          .then(
            () => refreshSealed(client),
            (error: unknown) => {
              // Where it does not begin now, the page of the group begins it. The room of another group is no
              // new one: nothing is opened, and the next try asks for a room of its own.
              if (!isGroupExists(error)) return;
              lastTry.current = null;
              throw error;
            },
          );
        return room;
      })
      .then(
        (room) => {
          if (latest.current.isHere) goTo(chatPath('group', room.id));
        },
        (error: unknown) => {
          const refused = refusedPeople(error, inviteeIds);
          const refusal = refusedName(error);
          if (refused.length > 0) {
            // Who cannot be invited is marked where they were chosen.
            setRefused(refused);
            setStep('people');
          } else if (refusal !== null) {
            setNameError(refusal);
          } else {
            showFailure(error);
          }
        },
      )
      .finally(() => {
        isBusy.current = false;
        setCreating(false);
      });
  }, [client, goTo, groups, me, setRefused, showFailure]);

  const isFirst = step === first;
  return {
    open,
    step,
    sharing: sharing !== null,
    roomsOpen,
    groupsOpen,
    people,
    chosen,
    name,
    nameError,
    creating,
    onDirect: useCallback(() => {
      setStep('direct');
    }, []),
    onGroup: useCallback(() => {
      setStep('people');
    }, []),
    onExplore: useCallback(() => {
      goTo(EXPLORE_PATH);
    }, [goTo]),
    onPick,
    onNext: useCallback(() => {
      if (latest.current.ids.length > 0) setStep('name');
    }, []),
    onName: useCallback((next: string) => {
      setName(next);
      setNameError(null);
    }, []),
    onCreate,
    onBack: isFirst
      ? null
      : () => {
          setStep(step === 'name' ? 'people' : 'choice');
        },
    onClose: useCallback(() => {
      if (sharing !== null) clearPendingShare();
      onClose();
    }, [onClose, sharing]),
    toast,
  };
}
