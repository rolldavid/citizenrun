import type {
  ConversationLookup,
  ConversationView,
  ErrorCode,
  MessageView,
  SharedItem,
} from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';

import type { ChatAttachment, LocalAttachment } from '../data/chat-types';
import type { MessagePage } from '../data/use-thread';

import { userEntryFor } from './inbox.build';
import type { ThreadMessage, ThreadReady } from './thread.types';

// SCR-messages-id: the pure rules of the thread. No React, no clock, no wording, no router.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NEW_PAIR_PREFIX = 'to-';

export type ThreadRoute =
  { kind: 'conversation'; id: string } | { kind: 'newPair'; userId: string } | { kind: 'invalid' };

/** A conversation id, or 'to-<user id>' for a pair with no conversation yet (PC6B-29); ids lower-cased. */
export function parseThreadRoute(routeId: string): ThreadRoute {
  if (UUID.test(routeId)) return { kind: 'conversation', id: routeId.toLowerCase() };
  if (routeId.startsWith(NEW_PAIR_PREFIX)) {
    const userId = routeId.slice(NEW_PAIR_PREFIX.length);
    if (UUID.test(userId)) return { kind: 'newPair', userId: userId.toLowerCase() };
  }
  return { kind: 'invalid' };
}

/** The ISO instant held in a UUID version 7's first 48 bits. */
export function messageIdTime(id: string): string {
  const ms = parseInt(id.replace(/-/g, '').slice(0, 12), 16);
  return new Date(ms).toISOString();
}

export type ComposerState = Pick<
  ThreadReady['composer'],
  'mode' | 'closedReason' | 'canAttach' | 'linksAllowed' | 'pausedMessage'
>;

type StartMode = ConversationLookup['startMode'];

/** The viewer's own request, or a new pair whose first message makes one: text only. */
function isRequest(conversation: ConversationView | null, startMode: StartMode): boolean {
  return (
    conversation?.state === 'request_outgoing' || (conversation === null && startMode === 'request')
  );
}

function modeAndReason(input: {
  suspended: boolean;
  dmsOpen: { enabled: boolean };
  conversation: ConversationView | null;
  startMode: StartMode;
  refusal: 'not_allowed' | 'awaiting_reply' | null;
}): Pick<ComposerState, 'mode' | 'closedReason'> {
  const { suspended, dmsOpen, conversation, startMode, refusal } = input;
  if (suspended) return { mode: 'closed', closedReason: 'suspended' };
  if (conversation?.state === 'request_incoming') return { mode: 'request', closedReason: null };
  if (!dmsOpen.enabled) return { mode: 'closed', closedReason: 'dms_paused' };
  if (refusal !== null) return { mode: 'closed', closedReason: refusal };
  if (conversation === null) {
    return startMode === 'not_allowed'
      ? { mode: 'closed', closedReason: 'not_allowed' }
      : { mode: 'open', closedReason: null };
  }
  if (!conversation.canSend) return { mode: 'closed', closedReason: 'awaiting_reply' };
  return { mode: 'open', closedReason: null };
}

/** "Not verified as a candidate.": a pair with no conversation is not a help thread. */
export function unverifiedCandidateOf(conversation: ConversationView | null): boolean {
  if (conversation === null) return false;
  return conversation.unverifiedCandidate;
}

/**
 * What the composer offers; the first matching row wins. An active conversation whose canSend is
 * false is held by the help gate or a declined request: closed, awaiting_reply.
 */
export function composerState(input: {
  suspended: boolean;
  dmsOpen: { enabled: boolean; message: string | null };
  uploadsOpen: boolean;
  conversation: ConversationView | null;
  startMode: StartMode;
  refusal: 'not_allowed' | 'awaiting_reply' | null;
}): ComposerState {
  const { mode, closedReason } = modeAndReason(input);
  const { conversation, startMode } = input;
  return {
    mode,
    closedReason,
    canAttach: mode === 'open' && input.uploadsOpen && !isRequest(conversation, startMode),
    linksAllowed: conversation ? conversation.linksClickable : startMode === 'active',
    pausedMessage: input.dmsOpen.message,
  };
}

/**
 * The foot of a chat of two where private chats are not open: always one line. Ordinary words are not
 * taken there, whatever the server says of it.
 */
export function closedComposer(
  input: Omit<Parameters<typeof composerState>[0], 'uploadsOpen' | 'refusal'>,
): ComposerState {
  const plain = composerState({ ...input, uploadsOpen: false, refusal: null });
  const { closedReason } = plain;
  const isSaid =
    closedReason === 'suspended' || closedReason === 'dms_paused' || closedReason === 'not_allowed';
  return {
    ...plain,
    mode: 'closed',
    closedReason: isSaid ? closedReason : 'unavailable',
    canAttach: false,
  };
}

/** The loaded messages, each once, oldest first (pages come newest first). */
export function confirmedMessages(pages: readonly MessagePage[] | undefined): MessageView[] {
  if (pages === undefined) return [];
  const seen = new Set<string>();
  const newestFirst: MessageView[] = [];
  for (const message of pages.flatMap((page) => page.items)) {
    if (seen.has(message.id)) continue;
    seen.add(message.id);
    newestFirst.push(message);
  }
  return newestFirst.reverse();
}

/** "Seen": the newest own sent message at or before the other member's read marker, unless they wrote after it. */
export function seenMessageIdFor(
  conversation: ConversationView | null,
  confirmed: readonly MessageView[],
): string | null {
  if (conversation?.state !== 'active' || conversation.otherLastReadId === null) return null;
  const readId = conversation.otherLastReadId.toLowerCase();
  let seen: MessageView | null = null;
  for (const message of confirmed) {
    const id = message.id.toLowerCase();
    if (!message.isOwn || message.status !== 'sent' || id > readId) continue;
    if (seen === null || id > seen.id.toLowerCase()) seen = message;
  }
  if (seen === null) return null;
  const seenId = seen.id.toLowerCase();
  const answeredAfter = confirmed.some(
    (message) => !message.isOwn && message.id.toLowerCase() > seenId,
  );
  return answeredAfter ? null : seen.id;
}

/** What the device sends, as the server will say it; `id` is the message's, and reaches no server. */
export function sentAttachment(id: string, local: LocalAttachment): ChatAttachment {
  return {
    id,
    kind: local.kind,
    // The server has not seen it yet: nobody can ask it for this one.
    state: 'processing',
    name: local.name,
    contentType: local.contentType,
    sizeBytes: local.size,
    width: local.width,
    height: local.height,
    durationMs: local.durationMs,
    blurhash: null,
  };
}

export type ThreadBinders = {
  reveal: (id: string) => void;
  remove: (id: string) => void;
  report: (id: string) => void;
};

/** Where a shared item's card leads; null when the item is no longer available or has no page. */
export function sharedHrefFor(shared: SharedItem | null): Href | null {
  if (shared === null) return null;
  switch (shared.type) {
    case 'post':
      return shared.post === null ? null : `/p/${shared.post.id}`;
    case 'office':
      return shared.office === null ? null : `/office/${shared.office.slug}`;
    case 'person':
      return shared.person === null || shared.person.rosterOnly ? null : `/c/${shared.person.slug}`;
    case 'user':
      return shared.user === null ? null : userEntryFor(shared.user).href;
  }
}

/** The ordinary messages, oldest first. Nothing is added to them any more, so none is on its way. */
export function threadMessages(input: {
  confirmed: readonly MessageView[];
  revealed: ReadonlySet<string>;
  bind: ThreadBinders;
}): ThreadMessage[] {
  const { confirmed, revealed, bind } = input;
  return confirmed.map((message) => {
    const { id } = message;
    const isRevealed = revealed.has(id);
    return {
      message,
      localAttachment: null,
      local: null,
      failureCode: null,
      revealed: isRevealed,
      enter: null,
      sharedHref: sharedHrefFor(message.shared),
      onRetry: null,
      onDiscard: null,
      onReveal:
        message.collapsed && !isRevealed
          ? () => {
              bind.reveal(id);
            }
          : null,
      onRemove:
        message.isOwn && !message.removed
          ? () => {
              bind.remove(id);
            }
          : null,
      onReport: message.isOwn
        ? null
        : () => {
            bind.report(id);
          },
      onCopy: null,
    };
  });
}

/** The newest confirmed message when it is the other member's, on screen and past the read marker. */
export function readCandidate(
  conversation: ConversationView | null,
  confirmed: readonly MessageView[],
  visible: ReadonlySet<string>,
): string | null {
  if (conversation === null) return null;
  const newest = confirmed[confirmed.length - 1];
  if (newest === undefined || newest.isOwn || !visible.has(newest.id)) return null;
  if (conversation.lastReadId !== null && newest.id <= conversation.lastReadId) return null;
  return newest.id;
}

/** Whether an item handed over by the picker stays in the composer, and the toast when it is dropped. */
export function shareDecision(
  item: SharedItem | null,
  input: {
    conversation: ConversationView | null;
    startMode: StartMode;
    mode: ComposerState['mode'];
  },
): { keep: SharedItem | null; toastCode: ErrorCode | null } {
  if (item === null) return { keep: null, toastCode: null };
  // The closed line or the request footer already says why.
  if (input.mode !== 'open') return { keep: null, toastCode: null };
  if (isRequest(input.conversation, input.startMode)) {
    return { keep: null, toastCode: 'request_text_only' };
  }
  return { keep: item, toastCode: null };
}
