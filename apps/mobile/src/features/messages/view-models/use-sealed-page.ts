import { newId } from '@citizenrun/shared';
import type { ErrorCode, Me, SharedItem } from '@citizenrun/shared';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { ChatSeal, FirstChat } from '@/features/sealed';
import { passkeysKeepChats, usePasskeyStanding } from '@/lib/chats-passkey';
import type { ChatsPasskey } from '@/lib/chats-passkey';
import { withoutChats } from '@/lib/chats-questions';
import type { DeviceNow } from '@/lib/chats-questions';
import { useOpening } from '@/lib/chats-unlock';
import { publicPageUrl } from '@/lib/navigation';
import type { PublicPagePath } from '@/lib/navigation';
import { dropAnswer } from '@/lib/private-chats-note';
import { isSomebodyElse } from '@/lib/protected-chats';
import type {
  ChatOnScreen,
  ChatView,
  LineView,
  OpenChats,
  ProtectedContent,
} from '@/lib/protected-chats';
import { liveThread } from '@/lib/realtime';
import { wakeReminder } from '@/lib/reminder-rhythm';
import { holdSession } from '@/lib/session-generation';
import { failureCode, readApiFailure } from '@/lib/view-models/query';

import { keepPrivateDraft, privateDraft } from '../data/private-drafts';
import { dropDraft, storedDraft } from '../data/use-draft';
import type { useSealedThread } from '../data/use-sealed-chats';

import { contentsOf, lineToMark, refusalCode } from './sealed-thread.build';
import type { SealedBinders } from './sealed-thread.build';
import type { Starting } from './use-fresh-start';

// What the page of a private chat does, whether it is one of two people or a group.

const nothing = (): void => undefined;

/** What a question to the chats failed with, in the app's own codes. */
export function codeOf(error: unknown): ErrorCode {
  const { code, detail } = error as { code?: unknown; detail?: unknown };
  const named = [detail, code].flatMap((one) =>
    typeof one === 'string' ? [refusalCode(one)] : [],
  );
  return named.find((one) => one !== null) ?? failureCode(readApiFailure(error));
}

/**
 * Whether the device has said, since this page came to the front, whose chat it is and what stands in
 * it. What is drawn from before says nothing of now, nor of the chat that has taken its place.
 */
export function useConfirmed(
  isInFront: boolean,
  chat: string | null,
  { refetch, isError }: Pick<ReturnType<typeof useSealedThread>, 'refetch' | 'isError'>,
): boolean {
  const visit = useMemo(() => (isInFront && chat !== null ? { chat } : null), [isInFront, chat]);
  const [confirmed, setConfirmed] = useState<typeof visit>(null);
  useEffect(() => {
    if (visit === null || isError) return;
    refetch().then(
      ({ isSuccess }) => {
        if (isSuccess) setConfirmed(visit);
      },
      () => undefined,
    );
  }, [isError, refetch, visit]);
  return visit !== null && confirmed === visit;
}

/** The passkey that keeps the chats, and what comes before the first one somebody starts or accepts. */
export type Keeping = {
  way: ChatsPasskey | null;
  onFirst: (first: FirstChat) => void;
  /** Begins the chats of an account that never had any. */
  starting?: Starting;
};
export const WITHOUT_PASSKEY: Keeping = {
  way: null,
  onFirst: ({ go }) => {
    go();
  },
};

/** What is done to a message of one's own. `onHad`: it may have been had, and can only be deleted for all. */
export function useSealedBinders({
  chats,
  account,
  opened,
  onHad,
  onFailed,
  onRemoveFailed,
}: {
  chats: OpenChats['chats'];
  account: string | null;
  opened: ChatOnScreen | null;
  onHad: (message: string) => void;
  onFailed: (error: unknown) => void;
  onRemoveFailed: (error: unknown) => void;
}): SealedBinders {
  return useMemo<SealedBinders>(
    () => ({
      retry: (message) => {
        chats.sendAgain({ message }).catch(onFailed);
      },
      discard: (message) => {
        chats
          .discard({ message })
          .then((isGone) => {
            if (!isGone) onHad(message);
            else if (account !== null) dropAnswer(account, message);
          })
          .catch(onFailed);
      },
      remove: (message) => {
        if (opened !== null) chats.remove({ chat: opened, message }).catch(onRemoveFailed);
      },
    }),
    [account, chats, opened, onFailed, onHad, onRemoveFailed],
  );
}

/**
 * Reading: the furthest message on screen is told as read, while the app and this chat are in front.
 * Answers what the page calls with the messages that are on screen. `address`: what a push of this chat
 * is known by.
 */
export function useReading({
  chats,
  chat,
  opened,
  lines,
  isConfirmed,
  appFocused,
  address,
  onSomebodyElse,
}: {
  chats: OpenChats['chats'];
  chat: ChatView | null;
  opened: ChatOnScreen | null;
  lines: readonly LineView[];
  isConfirmed: boolean;
  appFocused: boolean;
  address: string | null;
  onSomebodyElse: () => void;
}): (ids: readonly string[]) => void {
  // What the callbacks read, written after each render.
  const latest = useRef({ chat, opened, lines, isConfirmed, appFocused });
  useEffect(() => {
    latest.current = { chat, opened, lines, isConfirmed, appFocused };
  });
  const visible = useRef<ReadonlySet<string>>(new Set());
  const marked = useRef<string | null>(null);
  const isFocused = useRef(false);
  const maybeMark = useCallback(() => {
    const { chat: own, opened: named, lines: held, appFocused: inFront } = latest.current;
    if (named === null || !inFront || !latest.current.isConfirmed || !isFocused.current) return;
    const line = lineToMark(own, held, { visible: visible.current, marked: marked.current });
    if (line === null) return;
    marked.current = line.key;
    chats.markRead({ chat: named, upTo: line.stands }).catch((error: unknown) => {
      marked.current = null;
      if (isSomebodyElse(error)) onSomebodyElse();
    });
  }, [chats, onSomebodyElse]);
  useEffect(() => {
    maybeMark();
  }, [lines, chat, appFocused, isConfirmed, maybeMark]);
  useFocusEffect(
    useCallback(() => {
      isFocused.current = true;
      if (address !== null) liveThread.set(address);
      maybeMark();
      return () => {
        isFocused.current = false;
        if (address !== null && liveThread.get() === address) liveThread.set(null);
      };
    }, [address, maybeMark]),
  );
  return useCallback(
    (ids: readonly string[]) => {
      visible.current = new Set(ids);
      maybeMark();
    },
    [maybeMark],
  );
}

/**
 * What is typed and not sent to `to`. `stored`: the chat whose words were typed before it was private. They
 * are still there, and leave the disk with the next key.
 */
export function usePrivateDraft(
  to: string | null,
  stored: string | null,
): { readDraft: () => string; onDraftChange: (text: string) => void } {
  const readDraft = useCallback((): string => {
    const now = to === null ? '' : privateDraft(to);
    return now === '' && stored !== null ? storedDraft(stored) : now;
  }, [stored, to]);
  const onDraftChange = useCallback(
    (text: string) => {
      if (to !== null) keepPrivateDraft(to, text);
      if (stored !== null) dropDraft(stored);
    },
    [stored, to],
  );
  return { readDraft, onDraftChange };
}

/** Puts words back into the bar, before what was typed since. */
export function wordsBack(to: string, text: string): void {
  const typed = privateDraft(to);
  keepPrivateDraft(to, typed === '' ? text : `${text}\n${typed}`);
}

/**
 * What is sent here goes one after the other, in the order of the presses. `onLost`: nothing of it was
 * stored, and the session is still the same one.
 */
export function useSendLine(): (
  send: () => Promise<void>,
  onLost: (error: unknown) => void,
) => void {
  const line = useRef<Promise<void>>(Promise.resolve());
  return useCallback((send, onLost) => {
    const isHere = holdSession();
    const sent = line.current.then(send);
    line.current = sent.catch(nothing);
    sent.catch((error: unknown) => {
      if (isHere()) onLost(error);
    });
  }, []);
}

/** The texts one press becomes. */
export type Parts = readonly { message: string; content: ProtectedContent }[];
type Words = { to: string; body: string; sharing: SharedItem | null };

/**
 * The texts of a press on send. Where the last ones could not be stored for sure, the same words to the
 * same people are the same texts: what was stored after all does not go out twice.
 */
export function useParts(): {
  partsOf: (words: Words) => Parts;
  onUnsent: (words: Words, parts: Parts) => void;
} {
  const unsent = useRef<(Words & { parts: Parts }) | null>(null);
  return useMemo(
    () => ({
      partsOf: ({ to, body, sharing }) => {
        const { current: last } = unsent;
        return last?.to === to && last.body === body && last.sharing === sharing
          ? last.parts
          : contentsOf(body, sharing, (href) => publicPageUrl(href as PublicPagePath)).map(
              (content) => ({ message: newId(), content }),
            );
      },
      onUnsent: (words, parts) => {
        unsent.current = { ...words, parts };
      },
    }),
    [],
  );
}

/**
 * The first chat somebody starts or accepts may ask for a passkey first, and the second reminds of it.
 * `name`: of the other person, null for a group.
 */
export function useBeforeChat({
  chat,
  list,
  name,
  account,
  keeping: { way, onFirst },
}: {
  chat: ChatView | null;
  list: readonly ChatView[] | undefined;
  name: string | null;
  account: string | null;
  keeping: Pick<Keeping, 'way' | 'onFirst'>;
}): (go: () => void, onDropped?: () => void) => void {
  // Chats with a yes or a text of this person in them, but for this one.
  const chatId = chat?.chat ?? null;
  const begunBefore = (list ?? []).filter(
    ({ isRequest, last, chat: one }) => !isRequest && last !== null && one !== chatId,
  ).length;
  const isBegun = chat?.isRequest === false && chat.last !== null;
  return useCallback(
    (go, onDropped) => {
      if (isBegun || begunBefore > 1) go();
      else if (begunBefore === 1) {
        if (way !== null && account !== null) wakeReminder(account, new Date());
        go();
      } else onFirst({ name, go, ...(onDropped === undefined ? {} : { onDropped }) });
    },
    [account, begunBefore, isBegun, name, onFirst, way],
  );
}

type Shut = Exclude<NonNullable<ChatSeal['shut']>['reason'], 'locked' | 'undecided'>;

/** What stands in the place of the bar where nothing can be written, with the way on where there is one. */
export function useShut({
  reason,
  device,
  me,
  hasThemHere,
  onSync,
  keeping: { way, starting },
}: {
  reason: Shut | null;
  device: DeviceNow | undefined;
  me: Me | null;
  /** This device has private chats and keeps them. */
  hasThemHere: boolean;
  onSync: (isHere: boolean) => void;
  keeping: Keeping;
}): ChatSeal['shut'] {
  const { hasPasskey } = usePasskeyStanding(way);
  const opening = useOpening(way, me?.id ?? null, passkeysKeepChats(me));
  const onFresh = useCallback(() => {
    onSync(hasThemHere);
  }, [hasThemHere, onSync]);
  if (reason === null) return null;
  if (reason !== 'notLinked') return { reason };
  if (starting !== undefined && withoutChats(device) === 'first') {
    return { reason: 'locked', isFirst: true, state: starting.state, onOpen: starting.onStart };
  }
  return hasPasskey === true
    ? { reason: 'locked', state: opening.state, onOpen: opening.onOpen }
    : { reason, onSync: onFresh };
}
