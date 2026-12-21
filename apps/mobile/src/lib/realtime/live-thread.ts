// L-realtime-dispatch "Open thread" and PM-push-open-thread.

export type LiveThread = { set(conversationId: string | null): void; get(): string | null };

let open: string | null = null;

/** The conversation on screen; the thread view-model sets it on mount and clears it on unmount. */
export const liveThread: LiveThread = {
  set: (conversationId) => {
    open = conversationId;
  },
  get: () => open,
};

/** The foreground push filter of PM-push-open-thread: false only for a push whose data.url opens the conversation on screen. */
export function showWhileForeground(data: Readonly<Record<string, unknown>>): boolean {
  const current = liveThread.get();
  return current === null || data['url'] !== '/messages/' + current;
}
