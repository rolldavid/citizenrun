import { illustrationFor } from '@citizenrun/cards';
import { formatDate, formatInstant, localDateTimeIn } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import type { ChatPicture, ChatRowProps } from '@/ui/components/chat-row';

import type { ChatEntry, ChatThread } from '../view-models/inbox.types';

import { daysBefore, localDay } from './local-day';

/** What a row's words are made with; `zone` is the device's. */
export type RowCtx = { locale: string; now: Date; zone: string };

/** So many days back a day is named by its weekday alone. */
const WEEK_DAYS = 6;

/** When a chat last moved: the time today, "Yesterday", a weekday of the last week, then its date. */
export function chatTime(iso: string, t: TFunction, { locale, now, zone }: RowCtx): string {
  const day = localDay(iso, zone);
  const today = localDateTimeIn(zone, now).date;
  // A clock that runs behind the server's never makes a message one of tomorrow.
  if (day >= today) return formatInstant(iso, zone, locale, 'time');
  if (day === daysBefore(today, 1)) return t('messages:row.yesterday');
  if (day >= daysBefore(today, WEEK_DAYS)) {
    return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(
      new Date(day),
    );
  }
  return formatDate(day, locale, day.slice(0, 4) === today.slice(0, 4) ? 'short' : 'medium');
}

/** What stands for something sent without words of its own; one written key for each. */
function sentWords(kind: 'photo' | 'video' | 'file' | 'any', t: TFunction): string {
  switch (kind) {
    case 'photo':
      return t('messages:preview.photo');
    case 'video':
      return t('messages:preview.video');
    case 'file':
      return t('messages:preview.file');
    case 'any':
      return t('messages:preview.shared');
  }
}

/** The line under a chat's name: who wrote last and what, or the invitation to write first. */
export function chatPreview({ kind, preview }: ChatThread, t: TFunction): string {
  if (preview === null) return t('messages:row.start');
  const sent = preview.attachment ?? (preview.shared ? 'any' : null);
  const text =
    preview.text ?? (sent === null ? t('common:ui.message.removed') : sentWords(sent, t));
  if (preview.own) return t('messages:row.said', { name: t('messages:row.you'), text });
  // Between two people nothing says who: the row's name does.
  return kind === 'dm' || preview.author === null
    ? text
    : t('messages:row.said', { name: preview.author, text });
}

function pictureOf({ kind, title, photo, subject }: ChatThread): ChatPicture {
  if (kind === 'group') return { kind: 'group', name: title };
  if (kind === 'discussion' && subject?.kind !== 'person') {
    // Without its type an office has the drawing of a public building.
    return { kind: 'office', illustration: illustrationFor(subject?.officeTypeId ?? '') };
  }
  const image = photo === null ? null : { key: photo.key, url: photo.url };
  return { kind: 'person', image, name: title, handle: null };
}

function kindOf({ thread: { kind, subtitle }, out }: ChatEntry, t: TFunction): string {
  if (kind === 'dm') return t('messages:row.dm');
  if (kind === 'group') {
    const group = t('messages:row.group');
    if (out === undefined) return group;
    const place = out === 'left' ? t('sealed:group.left') : t('sealed:group.removed');
    return t('messages:row.detail', { kind: group, place });
  }
  const word = t('messages:row.discussion');
  return subtitle === null ? word : t('messages:row.detail', { kind: word, place: subtitle });
}

/** What stands in place of the newest text of a private chat this device has no text of. */
function unheld(
  { isHidden, isNotOpened, isTooOld, isSilent }: ChatEntry,
  t: TFunction,
): string | null {
  if (isHidden === true) return t('messages:preview.hidden');
  if (isTooOld === true) return t('sealed:line.outdated');
  if (isNotOpened === true) return t('sealed:line.notOpened');
  return isSilent === true ? '' : null;
}

/** What stands in place of an own text that is still on this device, as under its bubble. */
function unsentText({ unsent }: ChatEntry, t: TFunction): string | null {
  if (unsent === undefined) return null;
  return unsent === 'failed' ? t('messages:bubble.failed') : t('sealed:sending.waiting');
}

export function presentChatRow(
  entry: ChatEntry,
  t: TFunction,
  ctx: RowCtx,
  selected: boolean,
): ChatRowProps {
  const { thread, href } = entry;
  return {
    picture: pictureOf(thread),
    detail: kindOf(entry, t),
    // A device that never heard the name of a group calls it what it is.
    title: thread.title === '' ? t('messages:row.group') : thread.title,
    preview: unheld(entry, t) ?? unsentText(entry, t) ?? chatPreview(thread, t),
    time: chatTime(thread.activityAt, t, ctx),
    // What is open is being read.
    unread: thread.unread && !selected,
    muted: thread.muted ? t('messages:row.muted') : null,
    selected,
    href,
    testID: 'messages.row',
  };
}
