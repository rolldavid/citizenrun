import type { ChatNote, SendStanding } from '@/features/sealed';
import { dayText } from '@/lib/private-chats';
import type { MessageBubbleProps } from '@/ui/components/message-bubble';
import type { TFunction } from '@citizenrun/shared';

import type { StampCtx } from './present-message-rows';

// What a private chat adds to the lines of a chat: a quiet line of its own, and how a message stands.

/** Where a line leads to comparing, and with whom. */
function compareOf(note: ChatNote): { name: string; onCompare: () => void } | null {
  if (note.kind === 'newDevice' || note.kind === 'alsoNamed') return note;
  return note.kind === 'setAside' && note.onCompare !== null
    ? { name: note.name, onCompare: note.onCompare }
    : null;
}

/** The words of a quiet line between two messages. */
function noteText(note: ChatNote, ctx: StampCtx): string {
  const { t } = ctx;
  switch (note.kind) {
    case 'newDevice':
      return t('sealed:line.newDevice', { name: note.name });
    case 'renamed':
      return t('sealed:line.renamed', { from: note.from, to: note.to });
    case 'named':
      return t('sealed:line.named', { name: note.name });
    case 'away':
      return t('sealed:line.away');
    case 'alsoNamed':
      return t('sealed:line.alsoNamed', { handle: note.handle });
    case 'formerDevice':
      return t('sealed:line.formerDevice');
    case 'notOpened':
      return t('sealed:line.notOpened');
    case 'notOpenedNow':
      return t('sealed:line.notOpenedNow');
    case 'ended':
      return t('sealed:line.ended');
    case 'clock':
      return t('sealed:line.clock');
    case 'setAside':
      return t('sealed:line.setAside');
    case 'unreachable':
      return t('sealed:line.unreachable');
    case 'askInPerson':
      return t('sealed:line.askInPerson', { name: note.name });
    case 'encrypted':
      return t('sealed:encrypted');
    case 'old':
      return t('sealed:line.old');
    case 'missed': {
      const [from, to] = [dayText(note.from, ctx), dayText(note.to, ctx)];
      return from === to
        ? t('sealed:line.missedOn', { day: from })
        : t('sealed:line.missed', { from, to });
    }
  }
}

/** What stands under a message, or in its place where it is not shown. */
function standingText(standing: SendStanding, t: TFunction): string {
  switch (standing) {
    case 'waiting':
      return t('sealed:sending.waiting');
    case 'unreadable':
      return t('sealed:sending.unreadable');
    case 'maybeUnread':
      return t('sealed:sending.maybeUnread');
  }
}

/** A quiet line between two messages. */
export type NoteRow = {
  kind: 'note';
  key: string;
  text: string;
  /** Whether the small lock stands before it. */
  hasLock: boolean;
  /** Where the line leads to; null where it only says something. */
  compare: { label: string; onPress: () => void } | null;
};

/**
 * The rows with the notes between them. A note stands behind its message and what belongs to that
 * one; it waits where the message is not held yet. One that names no message stands first, once
 * nothing older is left to read.
 */
export function withNotes<Row extends { kind: string; key: string }>(
  rows: readonly Row[],
  notes: readonly ChatNote[],
  messageIdOf: (row: Row) => string | null,
  hasOlder: boolean,
  ctx: StampCtx,
): readonly (Row | NoteRow)[] {
  if (notes.length === 0) return rows;
  const drawn = (after: string | null): NoteRow[] =>
    notes
      .filter((note) => note.after === after)
      .map((note) => {
        const way = compareOf(note);
        return {
          kind: 'note',
          key: `note:${note.key}`,
          text: noteText(note, ctx),
          hasLock: note.kind === 'encrypted',
          compare:
            way === null
              ? null
              : {
                  label: ctx.t('sealed:line.compareNamed', { name: way.name }),
                  onPress: way.onCompare,
                },
        };
      });
  const out: (Row | NoteRow)[] = hasOlder ? [] : drawn(null);
  let waiting: NoteRow[] = [];
  for (const row of rows) {
    if (row.kind !== 'seen') {
      out.push(...waiting);
      waiting = [];
    }
    out.push(row);
    const id = messageIdOf(row);
    if (id !== null) waiting = drawn(id);
  }
  return [...out, ...waiting];
}

type BubbleState = MessageBubbleProps['state'];

/** The state and the sentence of a message, where its standing says more than the message itself. */
export function sealedState(
  state: BubbleState,
  standing: SendStanding | undefined,
  t: TFunction,
): { state: BubbleState; text: string } | null {
  switch (standing) {
    case undefined:
      return null;
    case 'unreadable':
      return { state: 'removed', text: standingText(standing, t) };
    case 'maybeUnread':
      return state === 'sent' ? { state, text: standingText(standing, t) } : null;
    case 'waiting':
      // One that failed or was removed since says that.
      return state === 'sent' || state === 'pending'
        ? { state: 'pending', text: standingText(standing, t) }
        : null;
  }
}
