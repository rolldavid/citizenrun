import { formatDate } from '../i18n/format/date.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { OfficeDetail } from '../schemas/civic.ts';
import { termHasRun } from '../time/term.ts';

/**
 * What is said of a winner who does not hold the office yet, the same on the app's page and the public
 * page: when the term begins. From the day after the first day on it says when the term began and that
 * nobody has confirmed the winner in office: no source says that they took the seat.
 */
export function incomingDayText(
  { takesOfficeOn }: Pick<NonNullable<OfficeDetail['incomingWinners']>, 'takesOfficeOn'>,
  /** The office's own zone; null reads as the fallback zone. */
  zone: string | null,
  now: Date,
  t: TFunction,
  locale: string,
): string {
  if (takesOfficeOn === null) {
    return t('office:incoming.notKnown');
  }
  const date = formatDate(takesOfficeOn, locale, 'medium');
  return termHasRun(takesOfficeOn, zone, now)
    ? t('office:incoming.began', { date })
    : t('office:incoming.termBegins', { date });
}
