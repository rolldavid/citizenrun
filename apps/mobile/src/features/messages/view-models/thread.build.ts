import type {
  ConversationLookup,
  ConversationView,
  ErrorCode,
  Media,
  MessageView,
  SharedItem,
} from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';

import type { ChatAttachment, LocalAttachment } from '../data/chat-types';
import { localFileOf } from '../data/local-files';
import type { LocalSend, LocalSendState } from '../data/use-send-message';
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

/** The refusal the newest failed send carries, which closes the composer. */
export function refusalFrom(
  local: readonly LocalSendState[],
): 'not_allowed' | 'awaiting_reply' | null {
  let newest: LocalSendState | null = null;
  for (const send of local) {
    if (send.status !== 'error') continue;
    if (newest === null || send.submittedAt > newest.submittedAt) newest = send;
  }
  const code = newest?.errorCode ?? null;
  if (code === 'messages_not_allowed') return 'not_allowed';
  if (code === 'awaiting_reply') return 'awaiting_reply';
  return null;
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

function localPhoto(id: string, photo: LocalAttachment): Media {
  return {
    kind: 'image',
    key: `local:${id}`,
    url: photo.uri,
    width: photo.width,
    height: photo.height,
    blurhash: null,
    thumb: null,
    poster: null,
    durationMs: null,
  };
}

/** A pending or failed send drawn as a message; its photo's `local:` key never reaches a server. */
export function localMessageView(
  send: LocalSend,
  viewerId: string,
  conversationId: string,
): MessageView {
  const { input, local } = send;
  const { attachment } = local;
  const media = attachment?.kind === 'photo' ? localPhoto(input.id, attachment) : null;
  return {
    id: input.id,
    conversationId,
    senderId: viewerId,
    isOwn: true,
    status: 'sent',
    collapsed: false,
    removed: false,
    body: input.body ?? null,
    photo: media === null ? null : { thumb: media, full: media },
    attachment:
      attachment === null || attachment.kind === 'photo'
        ? null
        : sentAttachment(input.id, attachment),
    shared: local.sharing,
    createdAt: messageIdTime(input.id),
  };
}

export type ThreadBinders = {
  retry: (id: string) => void;
  discard: (id: string) => void;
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

/**
 * An own message with the photo as the device that sent it still holds it: the server has none until
 * its check is over, and nothing is loaded again after it.
 */
function withHeldPhoto(message: MessageView, held: LocalAttachment | null): MessageView {
  if (held?.kind !== 'photo' || message.removed || message.status === 'blocked') return message;
  const media = localPhoto(message.id, held);
  return { ...message, photo: { thumb: media, full: media } };
}

function confirmedEntry(
  message: MessageView,
  input: { initialNewestId: string; revealed: ReadonlySet<string>; bind: ThreadBinders },
): ThreadMessage {
  const { initialNewestId, revealed, bind } = input;
  const id = message.id;
  const isRevealed = revealed.has(id);
  const arrivedNow = id > initialNewestId;
  const held = message.isOwn ? localFileOf(id) : null;
  return {
    message: withHeldPhoto(message, held),
    localAttachment: held,
    local: null,
    failureCode: null,
    revealed: isRevealed,
    enter: arrivedNow ? (message.isOwn ? 'sent' : 'incoming') : null,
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
}

function localEntry(
  send: LocalSendState,
  input: {
    viewerId: string;
    conversationId: string;
    revealed: ReadonlySet<string>;
    bind: ThreadBinders;
  },
): ThreadMessage {
  const { viewerId, conversationId, revealed, bind } = input;
  const message = localMessageView(send.variables, viewerId, conversationId);
  const id = message.id;
  const failed = send.status === 'error';
  return {
    message,
    localAttachment: send.variables.local.attachment,
    local: failed ? 'failed' : 'pending',
    failureCode: send.errorCode,
    revealed: revealed.has(id),
    enter: failed ? null : 'sent',
    sharedHref: sharedHrefFor(message.shared),
    onRetry: failed
      ? () => {
          bind.retry(id);
        }
      : null,
    onDiscard: failed
      ? () => {
          bind.discard(id);
        }
      : null,
    onReveal: null,
    onRemove: null,
    onReport: null,
    onCopy: null,
  };
}

/** The confirmed messages oldest first, then the sends the server has not confirmed, in id order. */
export function threadMessages(input: {
  confirmed: readonly MessageView[];
  local: readonly LocalSendState[];
  initialNewestId: string;
  revealed: ReadonlySet<string>;
  viewerId: string;
  conversationId: string;
  bind: ThreadBinders;
}): ThreadMessage[] {
  const confirmedIds = new Set(input.confirmed.map((message) => message.id));
  const local = input.local
    .filter((send) => !confirmedIds.has(send.variables.input.id))
    .sort((a, b) => (a.variables.input.id < b.variables.input.id ? -1 : 1));
  return [
    ...input.confirmed.map((message) => confirmedEntry(message, input)),
    ...local.map((send) => localEntry(send, input)),
  ];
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
