import { formatDate, localDateTimeIn } from '@citizenrun/shared';

/**
 * The numbers of private chats that the screens say or hold to. They stand here alone: a choice that
 * changes changes one line.
 */
export const SEALED = {
  /** The devices one account may use. */
  devicesMost: 5,
  /** The people of a private group. */
  groupMost: 1_000,
  /** Whom one person may invite in a day without any contact between them. */
  invitesADay: 50,
  /** More members than this are searched, and drawn as they come into view. */
  searchFrom: 20,
  /** How long the camera leaves a code alone that it has just told. */
  scanAgainMs: 3_000,
  /** How long a question takes no press after it has taken the place of the message bar. */
  questionRestMs: 600,
} as const;

/** A day as these screens write it: with its year only where that is not this one. */
export function dayText(
  iso: string,
  { locale, now, zone }: { locale: string; now: Date; zone: string },
): string {
  const day = localDateTimeIn(zone, new Date(iso)).date;
  const today = localDateTimeIn(zone, now).date;
  return formatDate(day, locale, day.slice(0, 4) === today.slice(0, 4) ? 'short' : 'medium');
}
