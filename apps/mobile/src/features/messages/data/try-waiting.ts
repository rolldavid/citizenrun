import { focusManager, onlineManager } from '@tanstack/react-query';

import { dropYes, noteWaiting, yesesOf } from '@/lib/private-chats-note';
import type { ChatView, OpenChats } from '@/lib/protected-chats';

/** The client itself looks for somebody's device no sooner than this. */
const LOOK_AGAIN_MS = 30_000;

/**
 * Looks every half minute whether somebody has a device by now for whom a text of this person waits. The
 * client itself does nothing for a text that waits for another reason, and pauses longer each time. It
 * runs with the chats, and so on every page. `look` is called whenever something of them was stored.
 *
 * An answer to somebody who asks waits for the yes that it is. Where that yes did not reach the server,
 * because there was no connection or the page was closed, it is said again here: for the very text in the
 * very chat it was noted for, and never because a text waits. One may have come there by itself, in a
 * chat with somebody who has other keys now.
 */
export function tryWaiting(
  account: string,
  chats: Pick<OpenChats['chats'], 'list' | 'inFront' | 'accept'>,
  onAccepted: () => void,
): { look: () => void; stop: () => void } {
  let timer: ReturnType<typeof setInterval> | null = null;
  let isOver = false;
  let isLooking = false;
  let isWanted = false;
  let isFirst = true;
  let waiting: readonly ChatView[] = [];
  const rest = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const isAnswer = ({ chat, isRequest, last }: ChatView): boolean =>
    isRequest && yesesOf(account).some((yes) => yes.chat === chat && yes.message === last?.message);
  const sayYes = ({ chat, onScreen }: ChatView): void => {
    chats.accept({ chat: onScreen }).then(
      () => {
        dropYes(account, chat);
        onAccepted();
      },
      () => undefined,
    );
  };
  const begin = (): void => {
    timer ??= setInterval(() => {
      if (!focusManager.isFocused() || !onlineManager.isOnline()) return;
      for (const chat of waiting) {
        if (isAnswer(chat)) sayYes(chat);
        else chats.inFront({ chat: chat.onScreen }).catch(() => undefined);
      }
    }, LOOK_AGAIN_MS);
  };
  const read = async (): Promise<void> => {
    // One that is noted from here on may be of a text that this list does not have yet.
    const noted = yesesOf(account);
    const list = await chats.list(null);
    if (isOver) return;
    // The newest of a chat is what waits there, as long as anything does.
    waiting = list.filter(({ last }) => last?.isOwn === true && last.state === 'waiting');
    // Answered elsewhere, blocked, deleted, or the text was taken back: nothing is said any more.
    const asking = new Set(waiting.flatMap(({ chat, isRequest }) => (isRequest ? [chat] : [])));
    for (const { chat } of noted) if (!asking.has(chat)) dropYes(account, chat);
    // What an earlier visit left over does not wait for the clock.
    if (isFirst) for (const chat of waiting.filter(isAnswer)) sayYes(chat);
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
