import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';

import type { ShareProblem, ShareRefusal } from '../view-models/share-sheet.types';

const DAY_MS = 86_400_000;

/** The number of the local calendar day an instant falls on, so two days can be told apart. */
function dayNumber(at: Date): number {
  return Math.round(Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / DAY_MS);
}

/** The day of an earlier share as it is said: its weekday within the last six days, else its date. */
function dayWords(at: Date, now: Date, locale: string): string {
  const options: Intl.DateTimeFormatOptions =
    dayNumber(now) - dayNumber(at) < 7
      ? { weekday: 'long' }
      : {
          month: 'long',
          day: 'numeric',
          ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
        };
  return new Intl.DateTimeFormat(locale, options).format(at);
}

/** "You shared this on Tuesday.", or what a new share does to the older one. */
export function earlierWords(
  earlier: { createdAt: string; replaceable: boolean },
  t: TFunction,
  { locale, now }: { locale: string; now: Date },
): string {
  const at = new Date(earlier.createdAt);
  if (earlier.replaceable) {
    return t('share:earlier.replaces', { date: dayWords(at, now, locale) });
  }
  return dayNumber(now) <= dayNumber(at)
    ? t('share:earlier.today')
    : t('share:earlier.on', { day: dayWords(at, now, locale) });
}

export function refusalWords(refusal: ShareRefusal, t: TFunction): string {
  switch (refusal) {
    case 'under_review':
      return t('share:refused.underReview');
    case 'not_recorded':
      return t('share:refused.notRecorded');
    case 'not_shareable':
      return t('share:refused.notShareable');
    case 'paused':
      return t('share:refused.paused');
    case 'not_found':
      return t('share:refused.notFound');
    default:
      return assertNever(refusal);
  }
}

/** What went wrong with a try. The one code whose sentence holds a date reads the general one. */
export function problemWords(problem: ShareProblem, t: TFunction): string {
  if (problem === 'offline') return t('share:offline');
  if (problem === 'unknown') return t('share:unknown');
  return problem === 'handle_change_too_soon' ? t('errors:generic') : t(`errors:${problem}`);
}
