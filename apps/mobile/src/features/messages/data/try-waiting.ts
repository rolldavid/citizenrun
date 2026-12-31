import { focusManager, onlineManager } from '@tanstack/react-query';

import { noteWaiting } from '@/lib/private-chats-note';
import type { ChatOnScreen, OpenChats } from '@/lib/protected-chats';

/** The client itself looks for somebody's device no sooner than this. */
const LOOK_AGAIN_MS = 30_000;

/**
 * Looks every half minute whether somebody has a device by now for whom a text of this person waits. The
 * client itself does nothing for a text that waits for another reason, and pauses longer each time. It
 * runs with the chats, and so on every page. `look` is called whenever something of them was stored.
 */
export function tryWaiting(
  account: string,
  chats: Pick<OpenChats['chats'], 'list' | 'inFront'>,
): { look: () => void; stop: () => void } {
  let timer: ReturnType<typeof setInterval> | null = null;
  let isOver = false;
  let isLooking = false;
  let isWanted = false;
  let waiting: readonly ChatOnScreen[] = [];
  const rest = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const begin = (): void => {
    timer ??= setInterval(() => {
      if (!focusManager.isFocused() || !onlineManager.isOnline()) return;
      for (const chat of waiting) chats.inFront({ chat }).catch(() => undefined);
    }, LOOK_AGAIN_MS);
  };
  const read = async (): Promise<void> => {
    const list = await chats.list(null);
    if (isOver) return;
    // The newest of a chat is what waits there, as long as anything does.
    waiting = list
      .filter(({ last }) => last?.isOwn === true && last.state === 'waiting')
      .map(({ onScreen }) => onScreen);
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
