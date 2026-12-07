// PIPE-local-bodies step 7: the clock times of a main body's regular meetings over the last 365
// days, as the `meeting_times` classes of its seat offices. Pure.
import type { MeetingTime } from '@citizenrun/shared';
import type { StoredEvent } from './state.ts';

/** An event whose body name or comment holds one of these is not a regular meeting. */
const IRREGULAR = /special|emergency|workshop|retreat|study session|joint/i;
const TWELVE_HOUR = /^\s*(\d{1,2}):(\d{2})\s*([AaPp])\.?\s*[Mm]\.?\s*$/;
const TWENTY_FOUR_HOUR = /^\s*(\d{1,2}):(\d{2})\s*$/;

/** Fewer regular meetings with a time than this give no meeting times. */
export const MIN_REGULAR_MEETINGS = 6;
/** A class is listed when at least this many meetings fall in it ... */
export const MIN_CLASS_MEETINGS = 3;
/** ... and at least this share of the regular meetings. */
export const MIN_CLASS_SHARE = 0.2;
/** A meeting starting at or after 17:00 is in the evening. */
const EVENING_MINUTES = 17 * 60;
const WINDOW_DAYS = 365;
const MS_PER_DAY = 86_400_000;
const ORDER: readonly MeetingTime[] = ['daytime', 'evenings', 'weekends'];

/** Minutes after midnight of `h:mm AM|PM` or `HH:MM`; null when the text is neither. */
export function parseEventTime(text: string | null): number | null {
  if (text === null) {
    return null;
  }
  const twelve = TWELVE_HOUR.exec(text);
  if (twelve !== null) {
    const hour = Number(twelve[1]);
    const minute = Number(twelve[2]);
    if (hour < 1 || hour > 12 || minute > 59) {
      return null;
    }
    const pm = (twelve[3] ?? '').toLowerCase() === 'p';
    return ((hour % 12) + (pm ? 12 : 0)) * 60 + minute;
  }
  const plain = TWENTY_FOUR_HOUR.exec(text);
  if (plain !== null) {
    const hour = Number(plain[1]);
    const minute = Number(plain[2]);
    return hour > 23 || minute > 59 ? null : hour * 60 + minute;
  }
  return null;
}

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

/** Whether an event counts as a regular meeting (no special, emergency, workshop ... wording). */
export function isRegularMeeting(event: Pick<StoredEvent, 'bodyName' | 'comment'>): boolean {
  return !IRREGULAR.test(event.bodyName ?? '') && !IRREGULAR.test(event.comment ?? '');
}

/** The regular meetings of the last 365 days up to `today` with a readable time, as classes. */
export function meetingClasses(events: readonly StoredEvent[], today: string): MeetingTime[] {
  const last = dayNumber(today);
  const out: MeetingTime[] = [];
  for (const event of events) {
    const day = dayNumber(event.date);
    if (Number.isNaN(day) || day > last || day <= last - WINDOW_DAYS || !isRegularMeeting(event)) {
      continue;
    }
    const minutes = parseEventTime(event.time);
    if (minutes === null) {
      continue;
    }
    const weekday = new Date(day * MS_PER_DAY).getUTCDay();
    out.push(
      weekday === 0 || weekday === 6
        ? 'weekends'
        : minutes >= EVENING_MINUTES
          ? 'evenings'
          : 'daytime',
    );
  }
  return out;
}

/**
 * The body's `meeting_times`: with at least 6 regular meetings with a readable time, each class
 * holding at least 3 of them and at least 20%; null with fewer meetings or no class that qualifies.
 */
export function meetingTimes(
  events: readonly StoredEvent[],
  today: string,
): readonly MeetingTime[] | null {
  const classes = meetingClasses(events, today);
  if (classes.length < MIN_REGULAR_MEETINGS) {
    return null;
  }
  const chosen = ORDER.filter((name) => {
    const n = classes.filter((value) => value === name).length;
    return n >= MIN_CLASS_MEETINGS && n / classes.length >= MIN_CLASS_SHARE;
  });
  return chosen.length === 0 ? null : chosen;
}
