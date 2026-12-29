import { movedPath } from '@citizenrun/shared';

// L-realtime-dispatch "Open thread" and PM-push-open-thread.

export type LiveThread = { set(conversationId: string | null): void; get(): string | null };

/** The address of a chat of any kind: the last part names it. */
const CHAT = /^\/chats\/(?:dm|group|discussion)\/([^/?#]+)/;

let open: string | null = null;

/** The conversation on screen; the thread view-model sets it on mount and clears it on unmount. */
export const liveThread: LiveThread = {
  set: (conversationId) => {
    open = conversationId;
  },
  get: () => open,
};

let socketOpen = (): boolean => false;

/** True while the socket is open: a write's own event then reads what the write changed. */
export const liveSocket: { follow(isOpen: () => boolean): void; isOpen(): boolean } = {
  follow: (isOpen) => {
    socketOpen = isOpen;
  },
  isOpen: () => socketOpen(),
};

/** The foreground push filter of PM-push-open-thread: false only for a push whose data.url opens the chat on screen. */
export function showWhileForeground(data: Readonly<Record<string, unknown>>): boolean {
  const current = liveThread.get();
  const url = data['url'];
  if (current === null || typeof url !== 'string') return true;
  // The server writes the old address, for the apps that know no other.
  return CHAT.exec(movedPath(url) ?? url)?.[1] !== current;
}
