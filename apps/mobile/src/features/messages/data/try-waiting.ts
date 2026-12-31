import { focusManager, onlineManager } from '@tanstack/react-query';

import { newDmUserOf, opensChat } from '@/lib/chat-paths';
import { currentPath } from '@/lib/current-path';
import { dropAnswer, dropYes, noteWaiting, yesesOf } from '@/lib/private-chats-note';
import type { ChatView, OpenChats } from '@/lib/protected-chats';

/** The client itself looks for somebody's device no sooner than this. */
const LOOK_AGAIN_MS = 30_000;

/** Whether the page of that chat is open. */
function isOpen({ conversation, other }: ChatView): boolean {
  const path = currentPath();
  if (conversation !== null && opensChat(path, conversation)) return true;
  return other !== null && newDmUserOf(path) === other;
}

/** Whether an own text is still here, also one that the client has not tried yet. */
const hasUnsent = (last: ChatView['last']): boolean =>
  last?.isOwn === true && last.state !== 'sent';

/**
 * Looks every half minute whether somebody has a device by now for whom a text of this person waits: for
 * the chat that is open, and for one of the others, in turn, the newest text first. So it is never more
 * than two questions, however many wait. The client itself does nothing for a text that waits for another
 * reason, and pauses longer each time. It runs with the chats, and so on every page. `look` is called
 * whenever something of them was stored.
 *
 * An answer to somebody who asks waits for the yes that it is. Where the server did not take that yes,
 * because there was no connection or the page was closed, it is said again here: for the very text in the
 * very chat it was noted for, and never because a text waits. One may have come there by itself, in a
 * chat with somebody who has other keys now. Where this device has heard since the press that the person
 * has other keys, nothing is said, and the bar waits for a press. It cannot know what it has not heard.
 */
export function tryWaiting(
  account: string,
  chats: Pick<OpenChats['chats'], 'list' | 'inFront' | 'accept' | 'thread'>,
  onAccepted: () => void,
): { look: () => void; stop: () => void } {
  let timer: ReturnType<typeof setInterval> | null = null;
  let isOver = false;
  let isLooking = false;
  let isWanted = false;
  let isFirst = true;
  // What an earlier page has left.
  const before = new Set(yesesOf(account).map(({ message }) => message));
  // The newest text first.
  let waiting: readonly ChatView[] = [];
  // Those that had their turn in this round.
  const asked = new Set<string>();
  const rest = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const answerIn = ({ chat, isRequest, last }: ChatView) =>
    isRequest && hasUnsent(last)
      ? yesesOf(account).find((yes) => yes.chat === chat && yes.message === last?.message)
      : undefined;
  const sayYes = async ({ chat, onScreen, other }: ChatView, keysSince: number | null) => {
    const seen = await chats.thread({ chat: onScreen, before: null, limit: 1 });
    const person = seen?.people.find((one) => one.account === other);
    if (person === undefined || isOver) return;
    if (person.changedAt === keysSince) {
      await chats.accept({ chat: onScreen });
      onAccepted();
    }
    dropYes(account, chat);
  };
  const sayYeses = (): void => {
    for (const chat of waiting) {
      const answer = answerIn(chat);
      if (answer !== undefined) sayYes(chat, answer.keysSince ?? null).catch(() => undefined);
    }
  };
  /** Whom to look for now. */
  const nextOf = (): readonly ChatView[] => {
    const others = waiting.filter((one) => answerIn(one) === undefined && !isOpen(one));
    if (others.every(({ chat }) => asked.has(chat))) asked.clear();
    const next = others.find(({ chat }) => !asked.has(chat));
    if (next !== undefined) asked.add(next.chat);
    const here = waiting.filter((one) => answerIn(one) === undefined && isOpen(one));
    return next === undefined ? here : [...here, next];
  };
  const begin = (): void => {
    timer ??= setInterval(() => {
      if (!focusManager.isFocused() || !onlineManager.isOnline()) return;
      for (const { onScreen } of nextOf()) {
        chats.inFront({ chat: onScreen }).catch(() => undefined);
      }
      sayYeses();
    }, LOOK_AGAIN_MS);
  };
  const read = async (): Promise<void> => {
    // One that is noted from here on may be of a text that this list does not have yet.
    const noted = yesesOf(account);
    const list = await chats.list(null);
    if (isOver) return;
    // The newest of a chat is what waits there, as long as anything does. An answer that was only just
    // stored does not say yet that it waits.
    waiting = list
      .filter(
        (one) =>
          (one.last?.isOwn === true && one.last.state === 'waiting') || answerIn(one) !== undefined,
      )
      .toSorted((one, two) => (two.last?.time ?? 0) - (one.last?.time ?? 0));
    // Answered elsewhere, blocked or deleted: nothing is said any more. A chat that still asks and does not
    // show the noted text may be one where it is being stored at this moment: there only what an earlier
    // page left without its text goes.
    const asking = new Map(list.flatMap((one) => (one.isRequest ? [[one.chat, one]] : [])));
    for (const { chat, message } of noted) {
      const there = asking.get(chat);
      if (there === undefined) dropYes(account, chat);
      else if (before.has(message) && !hasUnsent(there.last)) dropAnswer(account, message);
    }
    // What an earlier visit left over does not wait for the clock.
    if (isFirst) sayYeses();
    isFirst = false;
    noteWaiting(account, waiting.length > 0);
    if (waiting.length > 0) begin();
    else rest();
  };
  const look = (): void => {
    isWanted = true;
    if (isLooking || isOver) return;
    isLooking = true;
    void (async () => {
      while (isWanted) {
        isWanted = false;
        await read().catch(() => undefined);
      }
      isLooking = false;
    })();
  };
  return {
    look,
    stop: () => {
      isOver = true;
      isWanted = false;
      rest();
    },
  };
}
