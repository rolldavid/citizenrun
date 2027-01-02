import { illustrationFor } from '@citizenrun/cards';
import { formatInstant } from '@citizenrun/shared';
import type { TFunction, UserSummary } from '@citizenrun/shared';
import { createElement } from 'react';
import type { ReactElement } from 'react';

import type { ChatSeal } from '@/features/sealed';
import { userHref } from '@/lib/view-models/user-href';
import type { ChatPicture } from '@/ui/components/chat-row';
import type { MessageBubbleProps } from '@/ui/components/message-bubble';
import { SharedItemCard } from '@/ui/components/shared-item-card';
import { mediaShape } from '@/ui/media-shape';

import type { RoomEntry, RoomMember, RoomOutside, RoomReply } from '../view-models/room.types';
import { sharedHrefFor } from '../view-models/thread.build';
import type { AttachmentAccess } from '../view-models/thread.types';

import { localDay } from './local-day';
import { attachmentActions, blockedText, fileSaid, pictureName } from './present-attachment';
import { failedText } from './present-message';
import { STAMP_GAP_MS, stampText } from './present-message-rows';
import type { StampCtx } from './present-message-rows';
import { presentSharedItem, presentSharedPage } from './present-shared-item';
import { sealedState } from './seal-rows';

/** A handle as it is written. */
const AT = '@';

/** One line of a room: a time, the line over what is new, or a message. */
export type RoomRow =
  | { kind: 'stamp'; key: string; text: string }
  | { kind: 'new'; key: 'new' }
  | { kind: 'bubble'; key: string; entry: RoomEntry; showsAuthor: boolean };

/**
 * The lines of a room, oldest first. A time stands over the first message, over the first of each day
 * and wherever half an hour has passed. The line over what is new stands once, over the first message
 * of somebody else after `newFrom`. Several messages of one person in a row name them once.
 *
 * While older messages are still to be read, the oldest one held is not drawn: only what came before
 * it says whether a time or a name stands over it, and nothing in view may change as that arrives.
 */
export function roomRows(
  entries: readonly RoomEntry[],
  newFrom: number | null,
  ctx: StampCtx,
  hasOlder = false,
): RoomRow[] {
  const rows: RoomRow[] = [];
  let before: { day: string; at: number } | null = null;
  let lastAuthor: string | null = null;
  let waitsForNew = newFrom !== null;
  for (const [index, entry] of entries.entries()) {
    const { message, key } = entry;
    const day = localDay(message.sentAt, ctx.zone);
    const at = Date.parse(message.sentAt);
    if (before === null || before.day !== day || at - before.at >= STAMP_GAP_MS) {
      rows.push({ kind: 'stamp', key: `stamp:${key}`, text: stampText(message.sentAt, ctx) });
      lastAuthor = null;
    }
    if (waitsForNew && !message.own && (message.position ?? 0) > (newFrom ?? 0)) {
      waitsForNew = false;
      rows.push({ kind: 'new', key: 'new' });
      lastAuthor = null;
    }
    const author = message.own ? 'own' : (message.author?.id ?? null);
    const showsAuthor =
      !message.own && message.status !== 'removed' && (author === null || author !== lastAuthor);
    rows.push({ kind: 'bubble', key, entry, showsAuthor });
    lastAuthor = message.status === 'removed' ? null : author;
    before = { day, at };
    if (index === 0 && hasOlder && entries.length > 1 && !rows.some(({ kind }) => kind === 'new')) {
      rows.length = 0;
    }
  }
  return rows;
}

export function authorName(author: UserSummary | null, t: TFunction): string {
  return author === null ? t('messages:room.gone') : (author.name ?? AT + author.handle);
}

/** What was sent without words: what it is. */
function attachmentWord(message: RoomEntry['message'], t: TFunction): string {
  switch (message.attachment?.kind) {
    case 'photo':
      return t('messages:preview.photo');
    case 'video':
      return t('messages:preview.video');
    case 'file':
      return message.attachment.name ?? t('messages:preview.file');
    case undefined:
      return t('messages:preview.shared');
  }
}

/** A message in one line: its words, or what was sent without any. */
export function messageWords(message: RoomEntry['message'], t: TFunction): string {
  return message.body === null || message.body === '' ? attachmentWord(message, t) : message.body;
}

/** The first words of what is answered, or what stands for them. */
export function quoteText(reply: RoomReply, t: TFunction): string {
  if (reply.text !== null && reply.text !== '') return reply.text;
  if (reply.position === null) return t('messages:room.quoteGone');
  switch (reply.attachment) {
    case 'photo':
      return t('messages:preview.photo');
    case 'video':
      return t('messages:preview.video');
    case 'file':
      return t('messages:preview.file');
    case null:
      return t('messages:room.quoteWordless');
  }
}

/** What a screen reader says of a message that answers another one: whom it answers. */
function answersText(reply: RoomReply | null, t: TFunction): string | null {
  if (reply === null) return null;
  return reply.position === null
    ? t('messages:bubble.answersGone')
    : t('messages:bubble.answers', { name: authorName(reply.author, t) });
}

function isSaid(part: string | null): part is string {
  return part !== null && part !== '';
}

export type RoomBubbleCtx = {
  t: TFunction;
  locale: string;
  now: Date;
  zone: string;
  linksAllowed: boolean;
  /** How messages of a private group stand, by id. */
  standing?: ChatSeal['standing'] | undefined;
  /** The addresses of photos and stills, by `<attachment id>:<variant>`. */
  links: Readonly<Record<string, string>>;
  onOpenMenu: (key: string) => void;
  onQuote: (reply: RoomReply) => void;
  onOpenAuthor: (author: UserSummary) => void;
  onRetry: (key: string) => void;
  onDiscard: (key: string) => void;
  /** Takes one's own message away that did not pass the check. */
  onRemove: (messageId: string) => void;
  onBrokenLink: AttachmentAccess['onBrokenLink'];
  onSaveFile: AttachmentAccess['onSaveFile'];
  drawAttachment: (entry: RoomEntry, name: string) => ReactElement;
};

function stateOf({ local, message, localAttachment }: RoomEntry): MessageBubbleProps['state'] {
  if (local !== null) return local.status;
  switch (message.status) {
    case 'removed':
      return 'removed';
    case 'blocked':
      return 'blocked';
    case 'processing':
      // What the device itself still holds is drawn whole, and nothing moves as the server is done.
      return message.attachment === null ||
        message.attachment.kind === 'file' ||
        localAttachment !== null
        ? 'pending'
        : 'processing';
    case 'held':
    case 'sent':
      return 'sent';
  }
}

function sentenceOf(
  entry: RoomEntry,
  state: MessageBubbleProps['state'],
  t: TFunction,
): string | null {
  if (state === 'failed') {
    return entry.local?.isReplyRefused === true
      ? t('messages:room.replyRefused')
      : failedText(entry.local?.errorCode ?? null, entry.message.attachment?.kind ?? null, t);
  }
  if (state === 'removed') return t('common:ui.message.removed');
  if (state === 'blocked') return blockedText(entry.message.attachment?.kind ?? 'photo', t);
  return entry.message.status === 'held' ? t('messages:room.held') : null;
}

function hasMenu({ local, message }: RoomEntry): boolean {
  return local === null
    ? message.status !== 'removed'
    : local.status === 'failed' && message.body !== null;
}

/** C-MessageBubble's props for one message of a room. */
export function presentRoomMessage(
  entry: RoomEntry,
  showsAuthor: boolean,
  ctx: RoomBubbleCtx,
): MessageBubbleProps {
  const { t } = ctx;
  const { message, key, localAttachment } = entry;
  const plain = stateOf(entry);
  const sealed = sealedState(plain, ctx.standing?.[message.id], t);
  const state = sealed?.state ?? plain;
  const whole = state === 'sent' || state === 'pending' || state === 'failed';
  // In a private group it is known whose account it is, and not that it is gone.
  const isSealed = ctx.standing !== undefined;
  const nameOf = (author: UserSummary | null): string =>
    author === null && isSealed ? t('messages:members.hidden') : authorName(author, t);
  const name = nameOf(message.author);
  const attachment = whole ? message.attachment : null;
  const photoUrl =
    attachment?.kind !== 'photo'
      ? null
      : (localAttachment?.uri ?? ctx.links[`${attachment.id}:full`] ?? '');
  const shared = whole ? message.shared : null;
  const card =
    shared !== null
      ? presentSharedItem(shared, sharedHrefFor(shared), t, ctx, null)
      : whole && entry.sharedPage !== undefined
        ? presentSharedPage(entry.sharedPage, entry.sharedHref ?? null, t)
        : null;
  const text = whole || state === 'processing' ? message.body : null;
  const statusText = sealed?.text ?? sentenceOf(entry, state, t);
  const reply = whole ? message.replyTo : null;

  const from = message.own ? null : name;
  const drawnPicture =
    message.attachment === null || message.attachment.kind === 'file'
      ? null
      : pictureName(message.attachment, from, t);
  const picture = whole || state === 'processing' ? drawnPicture : null;
  const sent =
    attachment?.kind === 'file' ? fileSaid(attachment, ctx.locale, t) : (card?.title ?? '');
  const content =
    whole || state === 'processing'
      ? [answersText(reply, t), [text, sent].filter(isSaid).join('. ')].filter(isSaid).join(' ')
      : (statusText ?? '');
  const time = formatInstant(message.sentAt, ctx.zone, ctx.locale, 'time');
  const said =
    picture !== null
      ? [t('messages:bubble.labelPicture', { what: picture, time }), content]
          .filter(isSaid)
          .join('. ')
      : message.own
        ? t('messages:bubble.labelYours', { time, content })
        : state === 'removed'
          ? // Nobody stands over it, and nobody is told to have written it.
            t('messages:bubble.labelRemoved', { time, content })
          : t('messages:bubble.labelTheirs', { name, time, content });
  const standing =
    state === 'pending'
      ? (statusText ?? t('common:ui.message.sending'))
      : state === 'failed' || message.status === 'held'
        ? statusText
        : null;

  const { author } = message;
  const quoted =
    reply === null || reply.position === null
      ? null
      : (): void => {
          ctx.onQuote(reply);
        };

  return {
    side: message.own ? 'yours' : 'theirs',
    state,
    text,
    photo:
      attachment === null || photoUrl === null
        ? null
        : {
            key: attachment.id,
            url: photoUrl,
            width: attachment.width,
            height: attachment.height,
            blurhash: attachment.blurhash,
            alt: pictureName(attachment, from, t),
            // It is for the people of the room: nothing of it stays on the device.
            isPrivate: true,
            onBroken: (): void => {
              ctx.onBrokenLink({ attachmentId: attachment.id, variant: 'full' });
            },
          },
    shared: card === null ? null : createElement(SharedItemCard, card),
    attachment:
      attachment === null || attachment.kind === 'photo'
        ? null
        : ctx.drawAttachment(entry, drawnPicture ?? ''),
    attachmentShape:
      attachment?.kind === 'video' ? mediaShape(attachment.width, attachment.height) : null,
    author:
      showsAuthor && !message.own
        ? { name, href: author === null ? null : userHref(author) }
        : null,
    quote:
      reply === null
        ? null
        : {
            author: reply.author === null ? null : nameOf(reply.author),
            text: quoteText(reply, t),
            onPress: quoted,
          },
    inside: [
      ...(quoted === null
        ? []
        : [{ name: 'quote', label: t('messages:bubble.showAnswered'), run: quoted }]),
      ...(showsAuthor && !message.own && author !== null
        ? [
            {
              name: 'author',
              label: t('messages:members.profile'),
              run: (): void => {
                ctx.onOpenAuthor(author);
              },
            },
          ]
        : []),
      ...attachmentActions(key, attachment, entry.local === null, ctx),
    ],
    linksClickable: ctx.linksAllowed,
    statusText,
    ...(state === 'failed'
      ? {
          ...(entry.local?.isBroken === true
            ? {}
            : {
                onRetry: (): void => {
                  ctx.onRetry(key);
                },
              }),
          onDiscard: (): void => {
            ctx.onDiscard(key);
          },
        }
      : {}),
    ...(state === 'blocked' && message.canRemove
      ? {
          onDiscard: (): void => {
            ctx.onRemove(message.id);
          },
        }
      : {}),
    ...(hasMenu(entry)
      ? {
          onOpenMenu: (): void => {
            ctx.onOpenMenu(key);
          },
        }
      : {}),
    enter: entry.enter,
    accessibilityLabel: standing === null ? said : `${said} ${standing}`,
    enterKey: key,
    testID: 'messages.bubble',
  };
}

export type RoomHead = { picture: ChatPicture; title: string; detail: string };

function subjectPicture(subject: RoomOutside['subject']): ChatPicture {
  if (subject.kind === 'office') {
    return { kind: 'office', illustration: illustrationFor(subject.officeTypeId ?? '') };
  }
  const photo = subject.photo ?? null;
  return {
    kind: 'person',
    image: photo === null ? null : { key: photo.key, url: photo.url },
    name: subject.name,
    handle: null,
  };
}

/** Who or what a room is about: its picture, its name, and "Discussion · Cedar Bend" under it. */
export function presentRoomHead(
  about: Pick<RoomMember['room'], 'title' | 'subject'> | { subject: RoomOutside['subject'] },
  t: TFunction,
): RoomHead {
  const { subject } = about;
  if (subject === null) {
    const name = 'title' in about ? about.title : '';
    const kind = t('messages:row.group');
    // A device that never heard its name calls it what it is, once.
    return {
      picture: { kind: 'group', name },
      title: name === '' ? kind : name,
      detail: name === '' ? '' : kind,
    };
  }
  const kind = t('messages:row.discussion');
  return {
    picture: subjectPicture(subject),
    title: subject.name,
    detail:
      subject.place === null ? kind : t('messages:row.detail', { kind, place: subject.place }),
  };
}
