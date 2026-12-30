import { formatInstant } from '@citizenrun/shared';
import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { createElement } from 'react';
import type { ReactElement } from 'react';

import type { ChatSeal } from '@/features/sealed';
import type { SharedWords } from '@/features/share';
import { sharedOf } from '@/lib/shared-of';
import type { MessageBubbleProps } from '@/ui/components/message-bubble';
import { SharedItemCard } from '@/ui/components/shared-item-card';
import type { SharedItemCardProps } from '@/ui/components/shared-item-card';
import { mediaShape } from '@/ui/media-shape';

import type {
  AttachmentAccess,
  ChatAttachment,
  ChatAttachmentKind,
  ThreadMessage,
} from '../view-models/thread.types';

import {
  attachmentActions,
  blockedText,
  fileSaid,
  pictureName,
  problemText,
} from './present-attachment';
import { presentSharedItem, presentSharedPage } from './present-shared-item';
import { sealedState } from './seal-rows';

export type BubbleCtx = {
  t: TFunction;
  locale: string;
  now: Date;
  /** The device's time zone: the time in a bubble's name is told in it. */
  zone: string;
  /** The other member, as the bubble's name says who wrote. */
  otherName: string;
  linksAllowed: boolean;
  /** The words of shared things; null until they have loaded, or where the thread holds none. */
  sharedWords: SharedWords | null;
  /** How messages of a private chat stand, by id. */
  standing?: ChatSeal['standing'] | undefined;
  onOpenMenu: (messageId: string) => void;
  /** Blocks the other member: offered on a hidden message. */
  onBlock: () => void;
  onSaveFile: AttachmentAccess['onSaveFile'];
  drawAttachment: (
    message: ThreadMessage,
    attachment: ChatAttachment,
    name: string,
  ) => ReactElement;
};

type BubbleState = MessageBubbleProps['state'];

/** The video or the file of a message; its photo is a field of its own. */
function attachmentOf({ message }: ThreadMessage): ChatAttachment | null {
  return message.attachment ?? null;
}

/**
 * The state a bubble is drawn in. An unconfirmed send is pending or failed; a hidden message stays
 * collapsed until the viewer shows it; a removed one says so; anything else is what the message
 * itself says.
 */
export function bubbleState(m: ThreadMessage): BubbleState {
  if (m.local !== null) return m.local;
  if (m.message.collapsed && !m.revealed) return 'collapsed';
  if (m.message.removed) return 'removed';
  // What the device itself still holds, and a file, is drawn whole while the server looks at it.
  if (
    m.message.status === 'processing' &&
    (m.localAttachment !== null || attachmentOf(m)?.kind === 'file')
  ) {
    return 'pending';
  }
  return m.message.status;
}

/**
 * The sentence under a message that was not sent. A request that never left says only that; a
 * refusal adds the sentence of its code, as two whole sentences side by side.
 */
export function failedText(
  code: ErrorCode | null,
  kind: ChatAttachmentKind | null,
  t: TFunction,
): string {
  const notSent = t('messages:bubble.failed');
  if (code === null) return notSent;
  if (kind !== null && (code === 'upload_invalid' || code === 'upload_too_large')) {
    // What was uploaded is used up or refused: it is chosen anew.
    return code === 'upload_invalid'
      ? t('messages:attachment.again')
      : `${notSent} ${problemText(kind, code, t)}`;
  }
  // An id that was taken says nothing a person can act on, and one sentence names a date that
  // nothing here holds: each reads the general sentence.
  const why =
    code === 'id_conflict' || code === 'handle_change_too_soon'
      ? t('errors:generic')
      : t(`errors:${code}`);
  return `${notSent} ${why}`;
}

/** A state whose content is drawn: the text, the photo and the shared item. */
function isWhole(state: BubbleState): boolean {
  return state === 'sent' || state === 'pending' || state === 'failed';
}

function kindOf(m: ThreadMessage): ChatAttachmentKind | null {
  return attachmentOf(m)?.kind ?? (m.message.photo === null ? null : 'photo');
}

/** The sentence a bubble draws in place of, or under, its content; null where it draws none. */
function statusTextOf(m: ThreadMessage, state: BubbleState, t: TFunction): string | null {
  switch (state) {
    case 'failed':
      return failedText(m.failureCode, kindOf(m), t);
    case 'blocked':
      return blockedText(kindOf(m) ?? 'photo', t);
    case 'removed':
      return t('common:ui.message.removed');
    case 'collapsed':
      return t('messages:bubble.hidden');
    case 'sent':
    case 'pending':
    case 'processing':
      return null;
  }
}

/** What the bubble's name says the message holds: its sentence, its text, or what stands for it. */
function contentOf(
  state: BubbleState,
  statusText: string | null,
  text: string | null,
  card: SharedItemCardProps | null,
  thing: string | null,
): string {
  if (state === 'collapsed' || state === 'removed' || state === 'blocked') {
    return statusText ?? '';
  }
  if (text !== null && text !== '') return text;
  // The large words of a shared thing leave out whose they are; what its card is read as does not.
  if (thing !== null) return thing;
  if (card !== null) return card.title === '' ? (card.unavailableText ?? '') : card.title;
  return '';
}

/**
 * C-MessageBubble's props for one message of a thread. A hidden, a removed and a blocked message
 * carry none of their content. Links can be pressed only where the conversation lets them. The
 * bubble's name is one sentence: who, when, what, and how the send stands.
 */
export function presentMessage(m: ThreadMessage, ctx: BubbleCtx): MessageBubbleProps {
  const { t } = ctx;
  const { message } = m;
  const plain = bubbleState(m);
  const sealed = sealedState(plain, ctx.standing?.[message.id], t);
  const state = sealed?.state ?? plain;
  const whole = isWhole(state);
  const text = whole || state === 'processing' ? message.body : null;
  const full = whole ? (message.photo?.full ?? null) : null;
  const card =
    whole && message.shared !== null
      ? presentSharedItem(
          message.shared,
          m.sharedHref,
          t,
          { locale: ctx.locale, now: ctx.now },
          ctx.sharedWords,
        )
      : whole && m.sharedPage !== undefined
        ? presentSharedPage(m.sharedPage.kind, m.sharedHref, t)
        : null;
  const post = card !== null && message.shared?.type === 'post' ? message.shared.post : null;
  const shared = post === null ? null : sharedOf(post);
  const thing = shared === null ? null : (ctx.sharedWords?.alt(shared) ?? null);
  const statusText = sealed?.text ?? statusTextOf(m, state, t);

  const time = formatInstant(message.createdAt, ctx.zone, ctx.locale, 'time');
  const kind = kindOf(m);
  const attachment = whole ? attachmentOf(m) : null;
  const from = message.isOwn ? null : ctx.otherName;
  const drawnPicture =
    kind === null || kind === 'file'
      ? null
      : pictureName({ kind, durationMs: attachmentOf(m)?.durationMs ?? null }, from, t);
  const picture = whole || state === 'processing' ? drawnPicture : null;
  const words = contentOf(state, statusText, text, card, thing);
  const content =
    attachment?.kind === 'file'
      ? [text ?? '', fileSaid(attachment, ctx.locale, t)].filter((part) => part !== '').join('. ')
      : words;
  const said =
    picture !== null
      ? [t('messages:bubble.labelPicture', { what: picture, time }), content]
          .filter((part) => part !== '')
          .join('. ')
      : message.isOwn
        ? t('messages:bubble.labelYours', { time, content })
        : t('messages:bubble.labelTheirs', { name: ctx.otherName, time, content });
  const standing =
    state === 'pending'
      ? (statusText ?? t('common:ui.message.sending'))
      : state === 'failed' || state === 'sent'
        ? statusText
        : null;

  const hasMenu = m.onRemove !== null || m.onReport !== null;
  return {
    side: message.isOwn ? 'yours' : 'theirs',
    state,
    text,
    photo:
      full === null
        ? null
        : {
            key: full.key,
            url: full.url,
            width: full.width,
            height: full.height,
            blurhash: full.blurhash,
            alt: pictureName({ kind: 'photo', durationMs: null }, from, t),
          },
    shared: card === null ? null : createElement(SharedItemCard, card),
    attachment: attachment === null ? null : ctx.drawAttachment(m, attachment, drawnPicture ?? ''),
    attachmentShape:
      attachment?.kind === 'video' ? mediaShape(attachment.width, attachment.height) : null,
    inside: attachmentActions(message.id, attachment, m.local === null, ctx),
    linksClickable: ctx.linksAllowed,
    statusText,
    ...(m.onRetry === null ? {} : { onRetry: m.onRetry }),
    ...(state === 'sent' && m.onRetry !== null ? { retryLabel: t('sealed:sending.again') } : {}),
    ...(m.onDiscard !== null
      ? { onDiscard: m.onDiscard }
      : state === 'blocked' && m.onRemove !== null
        ? { onDiscard: m.onRemove }
        : {}),
    ...(m.onReveal === null ? {} : { onReveal: m.onReveal }),
    ...(m.onReport === null ? {} : { onReport: m.onReport }),
    ...(state === 'collapsed' ? { onBlock: ctx.onBlock } : {}),
    ...(hasMenu
      ? {
          onOpenMenu: (): void => {
            ctx.onOpenMenu(message.id);
          },
        }
      : {}),
    enter: m.enter,
    accessibilityLabel: standing === null ? said : `${said} ${standing}`,
    enterKey: message.id,
    testID: 'messages.bubble',
  };
}
