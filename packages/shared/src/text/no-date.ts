import { formatDate } from '../i18n/format/date.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { OfficeDetail } from '../schemas/civic.ts';
import { sentOrNull } from './sent-or-null.ts';

/** Why the next election has no date: a short line, and the sentence of the notice. */
export type NoDateText = { line: string; sentence: string };

type MonthDay = {
  month: string;
  day: string;
  firstOfMonth: boolean;
  lastOfMonth: boolean;
  at: number;
};

/** A leap year: every month and day a window can name is a day of it. */
const ANY_YEAR = 2028;

function monthDayOf(value: string, locale: string): MonthDay {
  const date = `${String(ANY_YEAR)}-${value}`;
  const month = Number(value.slice(0, 2));
  const day = Number(value.slice(3));
  return {
    month: formatDate(date, locale, 'monthLong'),
    day: formatDate(date, locale, 'monthDayLong'),
    firstOfMonth: day === 1,
    // February ends on the 28th or the 29th.
    lastOfMonth: day >= (month === 2 ? 28 : new Date(Date.UTC(ANY_YEAR, month, 0)).getUTCDate()),
    at: month,
  };
}

/** A window in words, by its months where it is made of whole ones: "in January or February". */
function windowText(from: string, to: string, t: TFunction, locale: string): string {
  const first = monthDayOf(from, locale);
  const last = monthDayOf(to, locale);
  if (!first.firstOfMonth || !last.lastOfMonth) {
    return t('office:noDate.when.days', { from: first.day, to: last.day });
  }
  switch (last.at - first.at) {
    case 0:
      return t('office:noDate.when.month', { month: first.month });
    case 1:
      return t('office:noDate.when.twoMonths', { from: first.month, to: last.month });
    default:
      return t('office:noDate.when.months', { from: first.month, to: last.month });
  }
}

type Place = Pick<OfficeDetail['jurisdiction'], 'kind' | 'name'>;

/** A township a state calls something else, whose voters would not know it as a town. */
const PLANTATION = / plantation$/i;

/** Who sets the day, as the words name them. */
function setLocally({ kind, name }: Place, t: TFunction): NoDateText {
  if (kind === 'township' && !PLANTATION.test(name)) {
    return { line: t('office:noDate.town.line'), sentence: t('office:noDate.town.sentence') };
  }
  if (kind === 'special_district' || kind === 'school_district') {
    return {
      line: t('office:noDate.district.line'),
      sentence: t('office:noDate.district.sentence'),
    };
  }
  return { line: t('office:noDate.local.line'), sentence: t('office:noDate.local.sentence') };
}

/**
 * Why the next election of an office has no date, in the one wording of the app and the public pages.
 * Null where the server gives no reason, or one of a later version: the next election is then said to
 * be not known yet, and never that none is planned (D-1168).
 */
export function noDateText(
  office: { noDate?: OfficeDetail['noDate']; jurisdiction: Place },
  t: TFunction,
  locale: string,
): NoDateText | null {
  const noDate = sentOrNull(office.noDate);
  if (noDate === null) {
    return null;
  }
  const { reason, from, to } = noDate;
  switch (reason) {
    case 'set_locally':
      return setLocally(office.jurisdiction, t);
    case 'window': {
      if (from === null || to === null) {
        return null;
      }
      const when = windowText(from, to, t, locale);
      return {
        line: t('office:noDate.window.line', { when }),
        sentence: t('office:noDate.window.sentence', { when }),
      };
    }
    case 'year_unknown':
      return { line: t('office:noDate.year.line'), sentence: t('office:noDate.year.sentence') };
    case 'part_unknown':
      return { line: t('office:noDate.part.line'), sentence: t('office:noDate.part.sentence') };
    default:
      return null;
  }
}
