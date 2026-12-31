import { focusManager, onlineManager } from '@tanstack/react-query';

import { noteWaiting } from '@/lib/private-chats-note';
import type { OpenChats } from '@/lib/protected-chats';

/** A little more than the minute in which the client itself tries a chat again no sooner. */
const TRY_AGAIN_MS = 62_000;

/**
 * Tries what waits once a minute, for as long as a text of this person has not left: whoever it is for may
 * have a device by now. By itself the client waits longer each time. It runs with the chats, and so on
 * every page. `look` is called whenever something of them was stored; `sync` reads and sends.
 */
export function tryWaiting(
  account: string,
  chats: Pick<OpenChats['chats'], 'list'>,
  sync: () => void,
): { look: () => void; stop: () => void } {
  let timer: ReturnType<typeof setInterval> | null = null;
  let isOver = false;
  let isLooking = false;
  let isWanted = false;
  const rest = (): void => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const begin = (): void => {
    timer ??= setInterval(() => {
      if (focusManager.isFocused() && onlineManager.isOnline()) sync();
    }, TRY_AGAIN_MS);
  };
  const read = async (): Promise<void> => {
    const list = await chats.list(null);
    if (isOver) return;
    // The newest of a chat is what waits there, as long as anything does.
    const hasWaiting = list.some(({ last }) => last?.isOwn === true && last.state === 'waiting');
    noteWaiting(account, hasWaiting);
    if (hasWaiting) begin();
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
