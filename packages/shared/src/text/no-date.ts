import { formatDate } from '../i18n/format/date.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { OfficeDetail } from '../schemas/civic.ts';
import { sentOrNull } from './sent-or-null.ts';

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
function setLocally({ kind, name }: Place, t: TFunction): string {
  if (kind === 'township' && !PLANTATION.test(name)) {
    return t('office:noDate.town');
  }
  return kind === 'special_district' || kind === 'school_district'
    ? t('office:noDate.district')
    : t('office:noDate.local');
}

function joinOr(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  if (items.length === 2) return `${items[0] ?? ''} or ${items[1] ?? ''}`;
  return `${items.slice(0, -1).join(', ')}, or ${items.at(-1) ?? ''}`;
}

function formatFilingWindowRange(
  opensOn: string | null,
  closesOn: string | null,
  locale: string,
): string | null {
  if (opensOn !== null && closesOn !== null) {
    const sameYear = opensOn.slice(0, 4) === closesOn.slice(0, 4);
    const start = formatDate(opensOn, locale, sameYear ? 'monthDayLong' : 'long');
    const end = formatDate(closesOn, locale, 'long');
    return `${start} to ${end}`;
  }
  if (closesOn !== null) {
    return `closes ${formatDate(closesOn, locale, 'long')}`;
  }
  if (opensOn !== null) {
    return `opens ${formatDate(opensOn, locale, 'long')}`;
  }
  return null;
}

function statutoryDaysText(
  dates: readonly string[] | null | undefined,
  filingWindows:
    | readonly {
        readonly electionDate: string;
        readonly opensOn: string | null;
        readonly closesOn: string | null;
      }[]
    | null
    | undefined,
  t: TFunction,
  locale: string,
): string | null {
  if (dates === undefined || dates === null || dates.length === 0) {
    return null;
  }
  const formattedDays = dates.map((d) => formatDate(d, locale, 'long'));
  if (formattedDays.length === 1) {
    return t('office:noDate.statutoryDayDefault', { day: formattedDays[0] ?? '' });
  }
  const days = joinOr(formattedDays);
  const ranges = (filingWindows ?? [])
    .map((w) => formatFilingWindowRange(w.opensOn, w.closesOn, locale))
    .filter((value): value is string => value !== null);
  if (ranges.length > 0) {
    return t('office:noDate.statutoryDaysWithFiling', { days, windows: joinOr(ranges) });
  }
  return t('office:noDate.statutoryDays', { days });
}

/**
 * Why the next election of an office has no date, in the one wording of the app and the public pages:
 * who sets the day, in which weeks of a year it falls, or the statutory uniform election days from
 * which the jurisdiction chooses. Null for every other reason and where the server gives none: there
 * is then nothing to say of the day, and never that none is planned (D-1168).
 */
export function noDateText(
  office: { noDate?: OfficeDetail['noDate']; jurisdiction: Place },
  t: TFunction,
  locale: string,
): string | null {
  const noDate = sentOrNull(office.noDate);
  if (noDate === null) {
    return null;
  }
  const { reason, from, to, dates, filingWindows } = noDate;
  switch (reason) {
    case 'set_locally':
      return setLocally(office.jurisdiction, t);
    case 'window':
      return from === null || to === null
        ? null
        : t('office:noDate.window', { when: windowText(from, to, t, locale) });
    case 'statutory_days':
      return statutoryDaysText(dates, filingWindows, t, locale);
    case 'year_unknown':
    case 'part_unknown':
    default:
      return null;
  }
}
