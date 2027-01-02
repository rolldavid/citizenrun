import { ERROR_STATUSES } from '@citizenrun/shared';
import type { ErrorCode, MessageView, SharedItem } from '@citizenrun/shared';

import { outgoingOf, shutOf } from '@/features/sealed';
import type { ChatNote, SendStanding } from '@/features/sealed';
import { withoutChats } from '@/lib/chats-questions';
import type {
  ChatView,
  LineStand,
  LineView,
  PersonView,
  ProtectedContent,
  ThisDevice,
  ThreadView,
} from '@/lib/protected-chats';
import type { FileOpening, FileView } from '@/lib/private-files';
import type { Href } from '@/lib/view-models/common.types';

import { withFile } from './sealed-files.build';
import type { FileBinders } from './sealed-files.build';
import { sharedHrefFor } from './thread.build';
import type { LocalAttachment, ThreadMessage } from './thread.types';

// SCR-messages-id for a private chat: the pure rules from the lines of this device to the thread.
// No React, no clock, no wording, no router.

type TextLine = Extract<LineView, { type: 'text' }>;
type SharedPage = Extract<ProtectedContent, { t: 'shared' }>;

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
  // One that was only begun here gives way to one the server knows.
  const theirs = person === null ? [] : ofTwo.filter(({ other }) => other === person);
  const own = theirs.find(({ conversation }) => conversation !== null) ?? theirs[0];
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

/** The words of a message; null where it has none, or where this app cannot draw what it holds. */
export function wordsOf(content: ProtectedContent | null): string | null {
  if (content?.t === 'text') return content.files.length > 0 ? null : content.body;
  return content?.t === 'help' || content?.t === 'shared' ? content.body : null;
}

/** As PROTECTED_LIMITS.textCharacters, which stays out of what the pages of chats load at first. */
const TEXT_MOST = 2_000;

/** As PROTECTED_LIMITS.sharedTitleCharacters and .sharedSlugCharacters. */
const [TITLE_MOST, SLUG_MOST] = [200, 200];
/** Signs that change the direction of writing could show other words than are there. */
const NOT_IN_A_TITLE = /[\s\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu;

/** Letters as Unicode counts them: an emoji is one, as in the client. */
const lettersOf = (text: string): string[] => Array.from(text);

/** One line that the client takes for a title; null where nothing is left of it. */
function titleOf(name: string | null): string | null {
  const line = (name ?? '').replace(NOT_IN_A_TITLE, ' ').trim();
  return lettersOf(line).slice(0, TITLE_MOST).join('') || null;
}

/** A part of an address the client takes. Without it the page is known by its id. */
function slugOf(part: string): string | null {
  const isPart = /^[a-z0-9._-]+$/.test(part) && part !== '.' && part !== '..';
  return isPart && part.length <= SLUG_MOST ? part : null;
}

/** A page as the chats name it; null where they have no form for it, or where it is gone. */
function pageOf(item: SharedItem): Omit<SharedPage, 't' | 'body'> | null {
  switch (item.type) {
    case 'office':
      if (item.office === null) return null;
      return {
        kind: 'office',
        id: item.office.id,
        title: titleOf(item.office.title),
        slug: slugOf(item.office.slug),
      };
    case 'person':
      if (item.person === null) return null;
      return {
        kind: 'person',
        id: item.person.id,
        title: titleOf(item.person.name),
        slug: slugOf(item.person.slug),
      };
    case 'user': {
      // Their page is found by the handle alone.
      const slug = item.user === null ? null : slugOf(item.user.handle);
      if (item.user === null || slug === null) return null;
      return { kind: 'user', id: item.user.id, title: titleOf(item.user.name), slug };
    }
    case 'post':
      return null;
  }
}

/**
 * What a press on send says, as one message or two. An office, a person and an account go as what they
 * are, with their name beside the words: the other device reads it there and asks the server for nothing.
 * What the chats have no form for goes as the address of its page.
 */
export function contentsOf(
  words: string,
  item: SharedItem | null,
  addressOf: (href: string) => string,
): ProtectedContent[] {
  const said: ProtectedContent[] = words === '' ? [] : [{ t: 'text', body: words, files: [] }];
  if (item === null) return said;
  const page = pageOf(item);
  if (page !== null) return [{ t: 'shared', ...page, body: words === '' ? null : words }];
  const href = sharedHrefFor(item);
  if (href === null) return said;
  const address = addressOf(href);
  const body = words === '' ? address : `${words}\n${address}`;
  return lettersOf(body).length <= TEXT_MOST
    ? [{ t: 'text', body, files: [] }]
    : [...said, { t: 'text', body: address, files: [] }];
}

/** The server's code, where the app has words for it. */
export function refusalCode(code: string | null): ErrorCode | null {
  return code !== null && Object.hasOwn(ERROR_STATUSES, code) ? (code as ErrorCode) : null;
}

/** Its page by its id: what the sender calls it decides nothing. An account has a page by its handle alone. */
function pageHref({ kind, id, slug }: SharedPage): Href | null {
  switch (kind) {
    case 'office':
      return `/office/${id}`;
    case 'person':
      return `/c/${id}`;
    case 'user':
      return slug === null ? null : `/u/${slug}`;
  }
}

export type SealedBinders = {
  retry: (message: string) => void;
  discard: (message: string) => void;
  remove: (message: string) => void;
};

export type SealedFiles = {
  /** Null for a message without one, and for one with several, which nothing here can draw. */
  of: (message: string) => {
    file: FileView;
    opening: FileOpening;
    local: LocalAttachment | null;
  } | null;
  bind: Pick<FileBinders, 'open' | 'stop'>;
};

type Input = {
  lines: readonly LineView[];
  conversationId: string;
  /** The texts that stood there as the chat was opened: what comes after them has just arrived. */
  openedWith: ReadonlySet<string>;
  /** What was sent since then. */
  sentHere: ReadonlySet<string>;
  bind: SealedBinders;
  /** The other one of the two, by the name on the screen. */
  other: { id: string; name: string; onCompare: () => void } | null;
  /** Null while photos and files are not part of private chats here. */
  files?: SealedFiles | null;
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
  hasJustCome: boolean,
): { entry: ThreadMessage; standing: SendStanding | null } {
  const { message, isOwn, place, state, content, removal } = line;
  const { bind } = input;
  // Taken away by its author: here at once, elsewhere as soon as the server has the word of it.
  const removed = state === 'removed' || content === null || removal === 'waiting';
  const file = removed ? null : (input.files?.of(message) ?? null);
  const words = content?.t === 'text' && file !== null ? content.body : wordsOf(content);
  const body = removed ? null : words;
  const page = !removed && content.t === 'shared' ? content : null;
  const isUnreadable = !removed && body === null && page === null && file === null;
  const isOutgoing = isOwn && !removed && state !== 'read' && state !== 'blocked';
  const sent = isOutgoing ? outgoingOf(state) : { local: null, standing: null };
  // Refused, or it goes no more by itself: the person sends it again or drops it.
  const hasFailed = sent.local === 'failed';
  const mayBeUnread = isOutgoing && line.mayBeUnread;
  // Nothing makes these words whole: they can only be dropped.
  const isBroken = state === 'refused' && line.refusal === 'malformed';
  const isNew = isOwn ? input.sentHere.has(message) : place !== null && hasJustCome;
  const entry: ThreadMessage = {
    ...NOTHING_TO_DO,
    message: viewOf(line, input, body, removed),
    ...(page === null
      ? {}
      : {
          sharedPage: { kind: page.kind, id: page.id, title: page.title, slug: page.slug },
          sharedHref: pageHref(page),
        }),
    local: sent.local === 'sending' ? 'pending' : sent.local,
    failureCode: hasFailed ? refusalCode(line.refusal) : null,
    enter: isNew && !hasFailed ? (isOwn ? 'sent' : 'incoming') : null,
    onRetry:
      (hasFailed && !isBroken) || mayBeUnread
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
      isOwn && (place !== null || mayBeUnread) && !removed
        ? () => {
            bind.remove(message);
          }
        : null,
  };
  const { files } = input;
  return {
    entry:
      file === null || files == null
        ? entry
        : withFile(entry, file.file, file.opening, file.local, { ...bind, ...files.bind }),
    standing: isUnreadable ? 'unreadable' : mayBeUnread ? 'maybeUnread' : sent.standing,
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
  // The numbers of the lines change when a chat goes on as another one; the names of its texts do not.
  const lastOld = input.lines.findLastIndex(({ key }) => input.openedWith.has(key));
  const isKnown = lastOld >= 0 || input.openedWith.size === 0;
  for (const [index, line] of input.lines.entries()) {
    const after = messages.at(-1)?.message.id ?? null;
    switch (line.type) {
      case 'text': {
        // A blocked person's words stay from sight.
        if (line.state === 'blocked') break;
        const { entry, standing: stands } = textEntry(line, input, isKnown && index > lastOld);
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
      case 'new_keys': {
        // Of the other one alone: what this person did on their own devices is no news to them.
        if (line.by !== input.other?.id) break;
        const { name, onCompare } = input.other;
        notes.push({ key: line.key, after, kind: 'newDevice', name, onCompare });
        break;
      }
      case 'missing':
        notes.push({
          key: line.key,
          after,
          kind: 'missed',
          from: isoOf(line.from),
          to: isoOf(line.to),
        });
        break;
      case 'former_device':
        notes.push({ key: line.key, after, kind: 'formerDevice' });
        break;
      case 'set_aside': {
        const isTheirs = line.by === input.other?.id;
        notes.push({
          key: line.key,
          after,
          kind: 'setAside',
          name: input.other?.name ?? '',
          onCompare: isTheirs ? (input.other?.onCompare ?? null) : null,
        });
        break;
      }
      // The name somebody blocked has given a group is not read out here: it is empty.
      case 'named':
        if (line.name !== '') {
          notes.push({ key: line.key, after, kind: 'named', name: line.name });
        }
        break;
      // Nothing was lost where it restarted. Who came and left is of groups alone.
      case 'restarted':
      case 'people':
      case 'left':
        break;
    }
  }
  return { messages, standing, notes };
}

/**
 * In a group, where somebody has come back to their chats with a passkey: behind the last text from before. What
 * was sent from then until they were let in again reaches them from nobody. Null where none of before is held.
 */
export function awayNote(lines: readonly LineView[], backAt: string | undefined): ChatNote | null {
  if (backAt === undefined) return null;
  const before = lines.findLast((line) => line.type === 'text' && isoOf(line.time) < backAt);
  return before?.type === 'text' ? { key: 'away', after: before.message, kind: 'away' } : null;
}

/** What a person is called: by handle where that is another one, else by name. */
function renamed({ named }: PersonView): { from: string; to: string } | null {
  if (named === null) return null;
  const { first, now } = named;
  if (first.handle !== now.handle) return { from: `@${first.handle}`, to: `@${now.handle}` };
  return first.name === now.name || first.name === '' || now.name === ''
    ? null
    : { from: first.name, to: now.name };
}

/**
 * The quiet lines about the other person and about the chat as a whole. A new name stands where it was
 * first seen, and the rest under the newest message.
 */
export function standingNotes({
  chat,
  lines,
  person,
  other,
  isClockWrong,
  hasWaitedLong,
}: {
  chat: ChatView | null;
  lines: readonly LineView[];
  person: PersonView | null;
  other: { id: string; handle: string; name: string; onCompare: () => void } | null;
  /** The time of this device cannot be right. */
  isClockWrong: boolean;
  /** For so long nothing could be confirmed, with a connection, that asking in person is the advice. */
  hasWaitedLong: boolean;
}): ChatNote[] {
  if (chat === null) return [];
  const isGroup = chat.kind === 'group';
  const texts = lines.filter((line) => line.type === 'text');
  const after = texts.at(-1)?.message ?? null;
  const notes: ChatNote[] = [];
  const changedAt = person?.named?.changedAt ?? null;
  const names = person === null ? null : renamed(person);
  if (names !== null && changedAt !== null) {
    const before = texts.findLast(({ time }) => time <= changedAt);
    notes.push({ key: 'renamed', after: before?.message ?? null, kind: 'renamed', ...names });
  }
  if (person?.alsoNamed === true && other !== null) {
    const { handle, name, onCompare } = other;
    notes.push({ key: 'alsoNamed', after, kind: 'alsoNamed', handle, name, onCompare });
  }
  if (chat.isNotOpened) {
    const isAsked = !isGroup && chat.isRequest;
    notes.push({ key: 'notOpened', after, kind: isAsked ? 'notOpened' : 'notOpenedNow' });
  }
  if (!isGroup && chat.isRequest && chat.hasEnded)
    notes.push({ key: 'ended', after, kind: 'ended' });
  const { unconfirmed } = chat;
  if (isClockWrong || unconfirmed?.reason === 'clock_wrong') {
    notes.push({ key: 'clock', after, kind: 'clock' });
  }
  // In a group the line would not say whom it is about. Each text that waits says so itself.
  if (isGroup) return notes;
  const ofOther = (account: string | null): boolean => account === null || account === other?.id;
  const isUnconfirmed = unconfirmed?.reason === 'lists_missing' && ofOther(unconfirmed.account);
  if (isUnconfirmed && hasWaitedLong && other !== null) {
    notes.push({ key: 'unreachable', after, kind: 'askInPerson', name: other.name });
  } else if (
    isUnconfirmed ||
    chat.waitsFor.some(({ reason, account }) => reason === 'lists_missing' && ofOther(account)) ||
    (unconfirmed === null && texts.at(-1)?.waitsFor === 'lists_missing')
  ) {
    notes.push({ key: 'unreachable', after, kind: 'unreachable' });
  }
  return notes;
}

/**
 * The lines of a chat with the ordinary messages of before above it. Those that stood first stand after
 * the newest of these, behind the line that says what they are.
 */
export function withOld(notes: readonly ChatNote[], newestOld: string): ChatNote[] {
  return [
    { key: 'old', after: newestOld, kind: 'old' },
    ...notes.map((note) => (note.after === null ? { ...note, after: newestOld } : note)),
  ];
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
  const isFirst = device.state === 'new' && withoutChats(device) === null;
  const shut = shutOf({
    device: isFirst ? 'active' : device.state,
    chat,
    isTooOld: isOld || chat?.isTooOld === true,
  });
  return shut ?? refusedHere(lines);
}

/** "Seen": the newest own text that was read, unless something came back after it. */
export function seenText(lines: readonly LineView[]): string | null {
  const seen = lines.findLast(
    (line) => line.type === 'text' && line.isOwn && line.isSeen && line.removal !== 'waiting',
  );
  if (seen?.type !== 'text') return null;
  const after = lines.slice(lines.indexOf(seen) + 1);
  return after.some((line) => line.type === 'text' && !line.isOwn) ? null : seen.message;
}

/**
 * The last text of the other person that was on screen, to be told as read; null where there is none, or
 * none after `marked`, the last that was told. In a request too: that it was looked at is this person's
 * own note, and the engine tells nobody.
 */
export function lineToMark(
  chat: ChatView | null,
  lines: readonly LineView[],
  { visible, marked }: { visible: ReadonlySet<string>; marked: string | null },
): Extract<LineView, { type: 'text' }> | null {
  if (chat === null || chat.unread === 0) return null;
  const at = lines.findLastIndex(
    (line) =>
      line.type === 'text' && !line.isOwn && line.place !== null && visible.has(line.message),
  );
  const seen = lines[at];
  if (seen?.type !== 'text') return null;
  const before = marked === null ? -1 : lines.findIndex(({ key }) => key === marked);
  return at > before ? seen : null;
}

/**
 * How far somebody has seen a chat who deletes it: the newest line of the page that the server has. What
 * waits to be sent stands below all others. Null where there is none.
 */
export function seenTo(drawn: readonly LineView[]): LineStand | null {
  const waiting = drawn.findIndex((line) => line.type === 'text' && line.place === null);
  const placed = waiting === -1 ? drawn : drawn.slice(0, waiting);
  return placed.at(-1)?.stands ?? null;
}

/** The texts of somebody else among these that are not among the lines a page has drawn. */
export function undrawnIn(now: readonly LineView[], drawn: readonly LineView[]): string[] {
  const held = new Set(drawn.map(({ key }) => key));
  return now.flatMap((line) =>
    line.type === 'text' && !line.isOwn && !held.has(line.key) ? [line.key] : [],
  );
}

/** The texts the server has, by the name that stays with them. */
export function placedTexts(lines: readonly LineView[]): ReadonlySet<string> {
  return new Set(
    lines.filter((line) => line.type === 'text' && line.place !== null).map(({ key }) => key),
  );
}
