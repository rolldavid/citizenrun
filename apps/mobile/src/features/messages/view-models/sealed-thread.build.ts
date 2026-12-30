import { ERROR_CODES } from '@citizenrun/shared';
import type { ErrorCode, MessageView } from '@citizenrun/shared';

import { newDeviceNote, outgoingOf, shutOf } from '@/features/sealed';
import type { ChatNote, SendStanding } from '@/features/sealed';
import type {
  ChatView,
  LineView,
  PersonView,
  ProtectedContent,
  ThisDevice,
  ThreadView,
} from '@/lib/protected-chats';

import type { LocalSendState } from '../data/use-send-message';

import { localMessageView } from './thread.build';
import type { ThreadMessage } from './thread.types';

// SCR-messages-id for a private chat: the pure rules from the lines of this device to the thread.
// No React, no clock, no wording, no router.

type TextLine = Extract<LineView, { type: 'text' }>;

function isoOf(seconds: number): string {
  return new Date(seconds * 1_000).toISOString();
}

/**
 * The chat with a person, whom the screen names. Which conversation a chat belongs to is the server's
 * word alone, so it is never enough: a chat with somebody else is not shown under this name. Where the
 * word and the person do not fit together, `isUnsure` says so and there is no chat at all.
 */
export function chatFor(
  chats: readonly ChatView[] | undefined,
  { id, person }: { id: string | null; person: string | null },
): { chat: ChatView | null; isUnsure: boolean } {
  const ofTwo = (chats ?? []).filter(({ kind }) => kind === 'dm');
  const named = ofTwo.filter(
    ({ chat, conversation }) => id !== null && (conversation === id || chat === id),
  );
  const own = person === null ? undefined : ofTwo.find(({ other }) => other === person);
  const isElsewhere =
    id !== null && own !== undefined && own.conversation !== null && !named.includes(own);
  const isUnsure = isElsewhere || named.some((chat) => chat !== own);
  return { chat: isUnsure ? null : (own ?? null), isUnsure };
}

/** The lines read so far, each once, oldest first (pages come newest first). */
export function linesOf(pages: readonly (ThreadView | null)[] | undefined): LineView[] {
  const seen = new Set<string>();
  return [...(pages ?? [])]
    .reverse()
    .flatMap((page) => page?.lines ?? [])
    .filter(({ key }) => !seen.has(key) && seen.add(key).size > 0);
}

/** The words of a message; null where this app has nothing yet to draw it with. */
export function wordsOf(content: ProtectedContent | null): string | null {
  if (content?.t === 'text') return content.files.length > 0 ? null : content.body;
  return content?.t === 'help' ? content.body : null;
}

/** The server's code, where the app has words for it. */
export function refusalCode(code: string | null): ErrorCode | null {
  return code !== null && Object.hasOwn(ERROR_CODES, code) ? (code as ErrorCode) : null;
}

export type SealedBinders = {
  retry: (message: string) => void;
  discard: (message: string) => void;
  remove: (message: string) => void;
};

type Input = {
  lines: readonly LineView[];
  conversationId: string;
  /** Where the newest line stood as the chat was opened: what comes after it has just arrived. */
  openedAt: number;
  /** What was sent since then. */
  sentHere: ReadonlySet<string>;
  bind: SealedBinders;
};

function viewOf(
  { message, from, isOwn, time }: TextLine,
  input: Input,
  body: string | null,
  removed: boolean,
): MessageView {
  return {
    id: message,
    conversationId: input.conversationId,
    senderId: from,
    isOwn,
    status: 'sent',
    collapsed: false,
    removed,
    body,
    photo: null,
    attachment: null,
    shared: null,
    createdAt: isoOf(time),
  };
}

const NOTHING_TO_DO = {
  localAttachment: null,
  local: null,
  failureCode: null,
  revealed: false,
  enter: null,
  sharedHref: null,
  onRetry: null,
  onDiscard: null,
  onReveal: null,
  onRemove: null,
  onReport: null,
  onCopy: null,
} as const satisfies Partial<ThreadMessage>;

function textEntry(
  line: TextLine,
  input: Input,
): { entry: ThreadMessage; standing: SendStanding | null } {
  const { message, isOwn, place, order, state, content, removal } = line;
  const { bind } = input;
  // Taken away by its author: here at once, elsewhere as soon as the server has the word of it.
  const removed = state === 'removed' || content === null || removal === 'waiting';
  const body = removed ? null : wordsOf(content);
  const isUnreadable = !removed && body === null;
  const sent =
    isOwn && !removed && state !== 'read' && state !== 'blocked'
      ? outgoingOf(state)
      : { local: null, standing: null };
  const hasFailed = sent.local === 'failed';
  const isNew = isOwn ? input.sentHere.has(message) : place !== null && order > input.openedAt;
  return {
    entry: {
      ...NOTHING_TO_DO,
      message: viewOf(line, input, body, removed),
      local: sent.local === 'sending' ? 'pending' : sent.local,
      failureCode: hasFailed ? refusalCode(line.refusal) : null,
      enter: isNew && !hasFailed ? (isOwn ? 'sent' : 'incoming') : null,
      onRetry: hasFailed
        ? () => {
            bind.retry(message);
          }
        : null,
      onDiscard: hasFailed
        ? () => {
            bind.discard(message);
          }
        : null,
      onRemove:
        isOwn && place !== null && !removed
          ? () => {
              bind.remove(message);
            }
          : null,
    },
    standing: isUnreadable ? 'unreadable' : sent.standing,
  };
}

/**
 * Words that were written before the app knew that the chat takes private ones alone. They stand under
 * the rest as not sent. `retry` is null where nothing can be sent; it is always the person who presses.
 */
export function refusedEntry(
  send: LocalSendState,
  input: {
    viewerId: string;
    conversationId: string;
    retry: ((send: LocalSendState) => void) | null;
    discard: (message: string) => void;
  },
): ThreadMessage {
  const { retry, discard } = input;
  const message = localMessageView(send.variables, input.viewerId, input.conversationId);
  const { attachment, sharing } = send.variables.local;
  const isText = attachment === null && sharing === null && message.body !== null;
  return {
    ...NOTHING_TO_DO,
    message,
    localAttachment: attachment,
    local: 'failed',
    onRetry:
      retry === null || !isText
        ? null
        : () => {
            retry(send);
          },
    onDiscard: () => {
      discard(message.id);
    },
  };
}

/** What a chat draws: its messages, what stands under them, and the quiet lines between them. */
export function sealedLines(input: Input): {
  messages: ThreadMessage[];
  standing: Readonly<Record<string, SendStanding>>;
  notes: ChatNote[];
} {
  const messages: ThreadMessage[] = [];
  const standing: Record<string, SendStanding> = {};
  const notes: ChatNote[] = [];
  for (const line of input.lines) {
    const after = messages.at(-1)?.message.id ?? null;
    switch (line.type) {
      case 'text': {
        // A blocked person's words stay from sight.
        if (line.state === 'blocked') break;
        const { entry, standing: stands } = textEntry(line, input);
        messages.push(entry);
        if (stands !== null) standing[line.message] = stands;
        break;
      }
      case 'unreadable':
        messages.push({
          ...NOTHING_TO_DO,
          message: {
            id: line.key,
            conversationId: input.conversationId,
            senderId: '',
            isOwn: false,
            status: 'sent',
            collapsed: false,
            removed: false,
            body: null,
            photo: null,
            attachment: null,
            shared: null,
            createdAt: isoOf(line.at),
          },
        });
        standing[line.key] = 'unreadable';
        break;
      case 'restarted':
        notes.push({ key: line.key, after, kind: 'restarted' });
        break;
      case 'missing':
        notes.push({
          key: line.key,
          after,
          kind: 'missed',
          from: isoOf(line.from),
          to: isoOf(line.to),
        });
        break;
      // Who came, left and named a group: of groups alone.
      case 'people':
      case 'named':
      case 'left':
        break;
    }
  }
  return { messages, standing, notes };
}

/** The line that the other person set up private chats anew. */
export function personNote(input: {
  person: PersonView | null;
  name: string;
  messages: readonly ThreadMessage[];
  onCompare: () => void;
}): ChatNote | null {
  const { person, name, onCompare } = input;
  if (person === null) return null;
  return newDeviceNote({
    account: person.account,
    name,
    changedAt: person.changedAt,
    messages: input.messages.map(({ message: { id, createdAt } }) => ({ id, sentAt: createdAt })),
    onCompare,
  });
}

/** The code the newest own text was refused with; null where it was not. */
function newestRefusal(lines: readonly LineView[]): string | null {
  const newest = lines.findLast((line) => line.type === 'text' && line.isOwn);
  return newest?.type === 'text' && newest.state === 'refused' ? newest.refusal : null;
}

/** Why one may not write on, as the newest refused text says it. */
export function refusedFor(lines: readonly LineView[]): 'not_allowed' | 'awaiting_reply' | null {
  const refusal = newestRefusal(lines);
  if (refusal === 'messages_not_allowed') return 'not_allowed';
  return refusal === 'awaiting_reply' ? 'awaiting_reply' : null;
}

/** What is in the way on this device alone, as the same text says it. */
function refusedHere(lines: readonly LineView[]): 'notLinked' | 'notInChat' | null {
  const refusal = newestRefusal(lines);
  if (refusal === 'device_not_active') return 'notLinked';
  return refusal === 'device_not_in_chat' ? 'notInChat' : null;
}

/** Why this device cannot write in a chat; null where it can, and while it is not known. */
export function shutHere({
  device,
  chat,
  lines,
  isOld,
}: {
  device: ThisDevice | undefined;
  chat: ChatView | null;
  lines: readonly LineView[];
  isOld: boolean;
}): ReturnType<typeof shutOf> {
  if (device === undefined) return null;
  // The first round with the server makes it a device; nothing is in the way of writing.
  const isFirst = device.state === 'new' && !device.hasOthers;
  const shut = shutOf({
    device: isFirst ? 'active' : device.state,
    chat,
    isTooOld: isOld || chat?.isTooOld === true,
  });
  return shut ?? refusedHere(lines);
}

/** "Seen": the newest own text that was read, unless something came back after it. */
export function seenText(chat: ChatView | null, lines: readonly LineView[]): string | null {
  const upTo = chat?.otherReadPlace ?? null;
  if (upTo === null) return null;
  const seen = lines.findLast(
    (line) =>
      line.type === 'text' &&
      line.isOwn &&
      line.state === 'sent' &&
      line.removal !== 'waiting' &&
      line.place !== null &&
      line.place <= upTo,
  );
  if (seen?.type !== 'text') return null;
  const after = lines.slice(lines.indexOf(seen) + 1);
  return after.some((line) => line.type === 'text' && !line.isOwn) ? null : seen.message;
}

/** The furthest place on screen that the person has not read before; null where there is none. */
export function placeToMark(
  chat: ChatView | null,
  lines: readonly LineView[],
  visible: ReadonlySet<string>,
): number | null {
  if (chat === null) return null;
  const seen = lines.findLast(
    (line) =>
      line.type === 'text' && !line.isOwn && line.place !== null && visible.has(line.message),
  );
  if (seen?.type !== 'text' || seen.place === null) return null;
  return seen.place > chat.readPlace ? seen.place : null;
}
