import type { DiscussionSubject, RoomView } from '@citizenrun/shared';

import type { Href } from '@/lib/view-models/common.types';

import type {
  AttachmentLinkInput,
  ChatAttachment,
  LocalAttachment,
  RoomMessageView,
  RoomReply,
} from '../data/chat-types';
import { localFileOf } from '../data/local-files';
import { isGone, unseen } from '../data/room-window';
import type { RoomWindow } from '../data/room-window';
import type { RoomSendState } from '../data/use-room-sends';

import type { RoomComposer, RoomEdge, RoomEntry } from './room.types';
import { sentAttachment } from './thread.build';

// The pure rules of a room on screen. No React, no clock, no wording, no router.

export function recordHrefOf({ kind, slug }: Pick<DiscussionSubject, 'kind' | 'slug'>): Href {
  return kind === 'office' ? `/office/${slug}` : `/c/${slug}`;
}

/** One's own message keeps the key it was written with; the others go by their id. */
export function keyOf(message: Pick<RoomMessageView, 'id' | 'sendKey'>): string {
  return message.sendKey ?? message.id;
}

function localEntry(
  { send, status, errorCode, isReplyRefused }: RoomSendState,
  window: RoomWindow,
): RoomEntry {
  const { input, local } = send;
  const { replyTo } = local;
  // What it answers may have gone while it waits: nothing of it stays on screen.
  const isLost =
    replyTo !== null &&
    (isReplyRefused || isGone(window, { id: replyTo.messageId, position: replyTo.position }));
  return {
    key: input.sendKey,
    message: {
      id: input.sendKey,
      position: null,
      sendKey: input.sendKey,
      author: null, // one's own name stands over nothing
      own: true,
      sentAt: local.sentAt,
      status: 'sent',
      body: input.body ?? null,
      replyTo: isLost ? unseen(replyTo) : replyTo,
      attachment:
        local.attachment === null ? null : sentAttachment(input.sendKey, local.attachment),
      shared: local.shared,
      canRemove: false,
    },
    local: { status: status === 'error' ? 'failed' : 'pending', errorCode, isReplyRefused },
    localAttachment: local.attachment,
    enter: status === 'error' ? null : 'sent',
  };
}

/**
 * The messages of a room by their places, then one's own that wait for one, then what the device
 * still sends. Something that is on its way stands at the newest end alone: while the part that is
 * read ends before it, it waits there unseen, unless the newest part could not be read: then
 * `showsSends` puts it after what is held.
 */
export function roomEntries(input: {
  window: RoomWindow;
  sends: readonly RoomSendState[];
  showsSends: boolean;
}): RoomEntry[] {
  const { window, sends, showsSends } = input;
  const known = new Set<string>();
  const arrived = new Set(window.arrived);
  const entries = window.messages.map((message): RoomEntry => {
    const key = keyOf(message);
    known.add(key);
    return {
      key,
      message,
      local: null,
      localAttachment: localFileOf(message.sendKey),
      enter: arrived.has(message.id) ? (message.own ? 'sent' : 'incoming') : null,
    };
  });
  if (window.hasAfter && !showsSends) return entries;
  for (const message of window.hasAfter ? [] : window.pending) {
    const key = keyOf(message);
    if (known.has(key)) continue;
    known.add(key);
    entries.push({
      key,
      message,
      local: null,
      localAttachment: localFileOf(message.sendKey),
      enter: null,
    });
  }
  for (const send of sends) {
    if (!known.has(send.send.input.sendKey)) entries.push(localEntry(send, window));
  }
  return entries;
}

export function edgeOf(more: boolean, state: 'idle' | 'loading' | 'error'): RoomEdge {
  if (!more) return 'end';
  return state === 'loading' ? 'loading' : state === 'error' ? 'failed' : 'more';
}

/** Why nothing can be written, or null. The account's own state is said before the room's. */
export function closedOf(room: RoomView, suspended: boolean): RoomComposer['closed'] {
  if (suspended) return { reason: 'suspended', until: null };
  if (room.send.can) return null;
  const { reason, until } = room.send;
  return { reason, until };
}

/**
 * When the next message may go in a room with a pause between two: what the server says, or the pause
 * after what was sent from here since.
 */
export function nextAtOf(room: RoomView, lastSentAt: number | null): string | null {
  if (!room.send.can || room.send.slowModeSeconds === 0) return null;
  const { nextAt, slowModeSeconds } = room.send;
  const told = nextAt === null ? 0 : Date.parse(nextAt);
  const own = lastSentAt === null ? 0 : lastSentAt + slowModeSeconds * 1_000;
  const at = Math.max(told, own);
  return at === 0 ? null : new Date(at).toISOString();
}

/** What an answer shows of the message it answers, until the server says it. */
export function replyOf(message: RoomMessageView): RoomReply {
  return {
    messageId: message.id,
    position: message.position,
    author: message.author,
    text: message.body,
    attachment: message.attachment?.kind ?? null,
  };
}

/** The newest place among the messages on screen; null where none has one. */
export function newestSeen(
  entries: readonly RoomEntry[],
  visible: ReadonlySet<string>,
): number | null {
  for (let at = entries.length - 1; at >= 0; at -= 1) {
    const entry = entries[at];
    if (entry !== undefined && entry.message.position !== null && visible.has(entry.key)) {
      return entry.message.position;
    }
  }
  return null;
}

/** Pictures this many messages over and under the screen are made ready too. */
const PICTURES_AHEAD = 8;

/** What the device itself does not hold: a photo, or the still of a video, once the server has it. */
export function pictureOf(
  attachment: ChatAttachment | null,
  local: LocalAttachment | null,
): AttachmentLinkInput | null {
  if (attachment === null || attachment.kind === 'file' || attachment.state !== 'ready')
    return null;
  if (attachment.kind === 'photo' && local !== null) return null;
  return { attachmentId: attachment.id, variant: attachment.kind === 'photo' ? 'full' : 'poster' };
}

/** The pictures on screen and close to it, whose addresses are needed. */
export function picturesOf<T extends { key: string; picture: AttachmentLinkInput | null }>(
  entries: readonly T[],
  visible: ReadonlySet<string>,
): AttachmentLinkInput[] {
  const first = entries.findIndex(({ key }) => visible.has(key));
  if (first === -1) return [];
  return entries
    .slice(Math.max(0, first - PICTURES_AHEAD), first + visible.size + PICTURES_AHEAD)
    .flatMap(({ picture }) => (picture === null ? [] : [picture]));
}

/** The list as it was where it names the same pictures. */
export function samePictures(
  held: readonly AttachmentLinkInput[],
  next: readonly AttachmentLinkInput[],
): readonly AttachmentLinkInput[] {
  return held.length === next.length &&
    held.every(({ attachmentId }, at) => attachmentId === next[at]?.attachmentId)
    ? held
    : next;
}
