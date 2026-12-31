import { useCallback, useEffect, useRef } from 'react';

import { holdSession } from '@/lib/session-generation';
import { storage } from '@/platform/storage';

/** An unsent text is written this long after typing stops. */
export const DRAFT_WRITE_DELAY_MS = 500;

function keyOf(chatId: string): `draft:message:${string}` {
  return `draft:message:${chatId}`;
}

/** What was typed and not sent. Before it is known who is here, nothing is. */
export function storedDraft(chatId: string): string {
  return storage.get(keyOf(chatId))?.text ?? '';
}

function writeDraft(chatId: string, text: string): void {
  if (text === '') storage.remove(keyOf(chatId));
  else storage.set(keyOf(chatId), { text, savedAt: new Date().toISOString() });
}

// What is typed and not written yet, by chat, with the session it was typed in: it is never kept for the
// next person.
const waiting = new Map<string, { text: string; isSameSession: () => boolean }>();

/** Nothing typed in this chat is kept: it was sent, or the person is not in the chat any more. */
export function dropDraft(chatId: string): void {
  waiting.delete(chatId);
  storage.remove(keyOf(chatId));
}

/** Keeps what is typed in a chat and not sent: half a second after the last key, and as it closes. */
export function useDraftWriter(chatId: string): {
  onDraftChange: (text: string) => void;
  /** What is typed and not sent, also what is not written yet. A bar asks for it as it is drawn. */
  readDraft: () => string;
} {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const write = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    const typed = waiting.get(chatId);
    waiting.delete(chatId);
    if (typed?.isSameSession() === true) writeDraft(chatId, typed.text);
  }, [chatId]);
  useEffect(() => write, [write]);

  const onDraftChange = useCallback(
    (text: string) => {
      waiting.set(chatId, { text, isSameSession: holdSession() });
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(write, DRAFT_WRITE_DELAY_MS);
    },
    [chatId, write],
  );
  const read = useCallback((): string => {
    const now = waiting.get(chatId);
    return now?.isSameSession() === true ? now.text : storedDraft(chatId);
  }, [chatId]);
  return { onDraftChange, readDraft: read };
}
