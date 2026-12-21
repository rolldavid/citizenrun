import { formatDate, formatInstant, localDateTimeIn } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import type { ThreadMessage } from '../view-models/thread.types';

export const STAMP_GAP_MS = 1_800_000; // PC6B-30: 30 minutes

/** One line of a thread: a time stamp, a message, the word that it was seen, or the waiting line. */
export type ThreadRow =
  | { kind: 'stamp'; key: string; text: string }
  | { kind: 'bubble'; key: string; message: ThreadMessage }
  | { kind: 'seen'; key: 'seen' }
  | { kind: 'waiting'; key: 'waiting' };

export type StampCtx = { t: TFunction; locale: string; now: Date; zone: string };

/** The calendar day before a `YYYY-MM-DD` day. */
function dayBefore(date: string): string {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  // The day before the first of a month is the last of the month before.
  return new Date(Date.UTC(year, month - 1, day - 1)).toISOString().slice(0, 10);
}

/** The local calendar day of an instant in the zone. */
function localDay(iso: string, zone: string): string {
  return localDateTimeIn(zone, new Date(iso)).date;
}

/**
 * A stamp's words for the instant a message was sent, in the device's zone: "Today" and
 * "Yesterday" with the time, an earlier day of this year by its weekday and date, and a day of
 * another year with its year.
 */
export function stampText(iso: string, ctx: StampCtx): string {
  const { t, locale, zone } = ctx;
  const day = localDay(iso, zone);
  const today = localDateTimeIn(zone, ctx.now).date;
  const time = formatInstant(iso, zone, locale, 'time');
  if (day === today) return t('messages:stamp.today', { time });
  if (day === dayBefore(today)) return t('messages:stamp.yesterday', { time });
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  const date = formatDate(day, locale, sameYear ? 'weekdayShort' : 'medium');
  return t('messages:stamp.date', { date, time });
}

/**
 * The lines of a thread, oldest first. A stamp stands before the first message, before the first
 * message of each local day, and wherever half an hour passed since the message before (PC6B-30).
 * "Seen" stands under the message it names. The waiting line closes a thread that has messages,
 * where it is asked for.
 */
export function threadRows(
  messages: readonly ThreadMessage[],
  seenMessageId: string | null,
  showWaiting: boolean,
  ctx: StampCtx,
): ThreadRow[] {
  const rows: ThreadRow[] = [];
  let previous: { day: string; at: number } | null = null;
  for (const entry of messages) {
    const { id, createdAt } = entry.message;
    const day = localDay(createdAt, ctx.zone);
    const at = Date.parse(createdAt);
    if (previous === null || previous.day !== day || at - previous.at >= STAMP_GAP_MS) {
      rows.push({ kind: 'stamp', key: `stamp:${id}`, text: stampText(createdAt, ctx) });
    }
    rows.push({ kind: 'bubble', key: id, message: entry });
    if (id === seenMessageId) {
      rows.push({ kind: 'seen', key: 'seen' });
    }
    previous = { day, at };
  }
  if (showWaiting && messages.length > 0) {
    rows.push({ kind: 'waiting', key: 'waiting' });
  }
  return rows;
}
