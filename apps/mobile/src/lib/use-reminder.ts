import { useCallback, useEffect, useMemo, useState } from 'react';

import { useNow } from '@/lib/now';

import { nextReminder, noteReminder, noteReminderShown, remindersOf } from './reminder-rhythm';
import type { ReminderKind } from './reminder-rhythm';

export type Reminder = {
  kind: ReminderKind;
  /** It was closed, or its button was pressed: either way it rests. */
  onDone: () => void;
};

function heldAt(person: string | null, _turn: string): ReturnType<typeof remindersOf> | null {
  return person === null ? null : remindersOf(person);
}

/**
 * The reminder that stands above the list of chats of that person now, if any. `due` are those they
 * still need; one that is not needed any more leaves at once.
 */
export function useReminder(
  person: string | null,
  due: readonly ReminderKind[],
  since: Partial<Record<ReminderKind, string>> = {},
): Reminder | null {
  const now = useNow();
  // What is kept changes by what is shown and pressed here alone: it is read anew with each of them.
  const [presses, setPresses] = useState(0);
  const turn = `${String(presses)} ${due.join(' ')}`;
  const held = useMemo(() => heldAt(person, turn), [person, turn]);
  const kind = held === null ? null : nextReminder({ now, due, since, ...held });
  useEffect(() => {
    if (person !== null && kind !== null) noteReminderShown(person, kind, new Date());
  }, [person, kind]);
  const onDone = useCallback(() => {
    if (person === null || kind === null) return;
    noteReminder(person, kind, new Date());
    setPresses((count) => count + 1);
  }, [person, kind]);
  return useMemo(() => (kind === null ? null : { kind, onDone }), [kind, onDone]);
}
