import { useCallback, useEffect, useRef } from 'react';

import { holdSession } from '@/lib/session-generation';
import { storage } from '@/platform/storage';

/** An unsent text is written this long after typing stops. */
export const DRAFT_WRITE_DELAY_MS = 500;

function keyOf(chatId: string): `draft:message:${string}` {
  return `draft:message:${chatId}`;
}

/** What was typed and not sent. Before it is known who is here, nothing is. */
export function readDraft(chatId: string): string {
  return storage.get(keyOf(chatId))?.text ?? '';
}

function writeDraft(chatId: string, text: string): void {
  if (text === '') storage.remove(keyOf(chatId));
  else storage.set(keyOf(chatId), { text, savedAt: new Date().toISOString() });
}

/** Keeps what is typed in a chat and not sent: half a second after the last key, and as it closes. */
export function useDraftWriter(chatId: string): {
  onDraftChange: (text: string) => void;
  /** Nothing is kept: the text was sent, or the person has left the chat. */
  drop: () => void;
} {
  // The text, and the session it was typed in: it is never kept for the next person.
  const waiting = useRef<{ text: string; isSameSession: () => boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const write = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    if (waiting.current?.isSameSession() === true) writeDraft(chatId, waiting.current.text);
    waiting.current = null;
  }, [chatId]);
  useEffect(() => write, [write]);

  const onDraftChange = useCallback(
    (text: string) => {
      waiting.current = { text, isSameSession: holdSession() };
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = setTimeout(write, DRAFT_WRITE_DELAY_MS);
    },
    [write],
  );
  const drop = useCallback(() => {
    waiting.current = { text: '', isSameSession: holdSession() };
    write();
  }, [write]);
  return { onDraftChange, drop };
}
