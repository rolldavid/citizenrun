import { UNNAMED_SEAT_REASONS } from '../constants/unnamed-seats.ts';
import type { UnnamedSeatReason } from '../constants/unnamed-seats.ts';
import { formatDate } from '../i18n/format/date.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { OfficeDetail } from '../schemas/civic.ts';
import { seatsNotKnown } from './seats-known.ts';

type Answer = NonNullable<OfficeDetail['unnamedSeats']>[number];

/**
 * Why seats have no name, for one reason: the seats, the reason, and both as one line, with the
 * answers it stands for.
 */
export type UnnamedSeatLine = {
  seats: string;
  reason: string;
  text: string;
  answers: readonly [Answer, ...Answer[]];
};

/** Of more seats than this their number is said, and not their names. */
const SEATS_NAMED = 3;

/** A year as it is, a month as "Oct 2025", a day as "Oct 20, 2025"; the month in full where asked. */
export function formatPartDay(
  day: string,
  locale: string,
  months: 'short' | 'full' = 'short',
): string {
  if (day.length === 4) {
    return day;
  }
  if (day.length === 7) {
    return formatDate(`${day}-01`, locale, months === 'full' ? 'monthYearLong' : 'monthYear');
  }
  return formatDate(day, locale, months === 'full' ? 'long' : 'medium');
}

/** Whether there are words for an answer of the office: a later server can send a reason without any. */
export function saysWhyUnnamed(office: { unnamedSeats?: OfficeDetail['unnamedSeats'] }): boolean {
  return (office.unnamedSeats ?? []).some(({ reason }) => UNNAMED_SEAT_REASONS.includes(reason));
}

/** The one value all of the answers share, or null. */
function shared(
  answers: readonly Answer[],
  read: (answer: Answer) => string | null,
): string | null {
  const [first, ...rest] = answers.map(read);
  return first !== undefined && rest.every((value) => value === first) ? first : null;
}

/**
 * The words of a reason. A vacancy says since when, or the month it is of where nobody says since
 * when; every other reason stands alone. That a list or a result names nobody is no more than a name
 * that is not known. Null for a reason of a later version.
 */
function reasonWords(
  reason: UnnamedSeatReason,
  answers: readonly Answer[],
  /** The contests were for one seat each: too few names for one seat is none. */
  ofOneSeat: boolean,
  t: TFunction,
  locale: string,
): string | null {
  const office = answers[0]?.otherOffice?.title ?? null;
  switch (reason) {
    case 'vacant': {
      const since = shared(answers, (answer) => answer.since);
      if (since !== null) {
        return t('office:unnamed.vacantSince', { date: formatPartDay(since, locale) });
      }
      const of = shared(answers, ({ asOf }) => asOf?.slice(0, 7) ?? null);
      return of === null
        ? t('office:unnamed.vacant')
        : t('office:unnamed.vacantIn', { month: formatPartDay(of, locale) });
    }
    case 'too_few_filed':
      return ofOneSeat ? t('office:unnamed.noneOnBallot') : t('office:unnamed.fewOnBallot');
    case 'moved_to_other_office':
      return office === null ? t('office:unnamed.moved') : t('office:unnamed.movedTo', { office });
    case 'list_names_nobody':
    case 'elected_not_named':
      return t('office:unnamed.notListed');
    case 'tie':
      return t('office:unnamed.tie');
    case 'held_by_other_office':
      return office === null
        ? t('office:unnamed.heldBy')
        : t('office:unnamed.heldByOffice', { office });
    case 'not_elected':
      return t('office:unnamed.notElected');
    case 'body_inactive':
      return t('office:unnamed.inactive');
    case 'other_unit_does_it':
      return t('office:unnamed.otherUnit');
    case 'state_runs_it':
      return t('office:unnamed.state');
    case 'chosen_by_landowners':
      return t('office:unnamed.landowners');
    default:
      return null;
  }
}

/**
 * Why seats of an office have no name, in the one wording of the app and the public pages: a line for
 * each reason, with the seats before it where it is not of all of them: "Vacant since Mar 2026",
 * "2 seats: Vacant". Empty without an answer, and for an answer from a server that does not send the
 * field yet.
 */
export function unnamedSeatLines(
  office: {
    seats: number;
    seatsKnown?: boolean;
    unnamedSeats?: OfficeDetail['unnamedSeats'];
  },
  t: TFunction,
  locale: string,
): UnnamedSeatLine[] {
  const groups = new Map<string, [Answer, ...Answer[]]>();
  for (const answer of office.unnamedSeats ?? []) {
    const key = JSON.stringify([
      answer.reason,
      // Two vacancies are one line only where one month is said of both.
      answer.reason === 'vacant' ? (answer.since ?? answer.asOf?.slice(0, 7) ?? null) : null,
      answer.otherOffice?.slug ?? null,
      answer.seatLabel === null,
    ]);
    const known = groups.get(key);
    if (known === undefined) {
      groups.set(key, [answer]);
    } else {
      known.push(answer);
    }
  }
  return [...groups.values()].flatMap((answers) => {
    const ofOneSeat =
      (office.seats === 1 && !seatsNotKnown(office)) || answers[0].seatLabel !== null;
    const words = reasonWords(answers[0].reason, answers, ofOneSeat, t, locale);
    if (words === null) {
      return [];
    }
    const count = answers.reduce((sum, { seats }) => sum + seats, 0);
    if (!seatsNotKnown(office) && count === office.seats) {
      return [{ seats: t('office:unnamed.all', { count }), reason: words, text: words, answers }];
    }
    const labels = answers.flatMap(({ seatLabel }) => seatLabel ?? []);
    const seats =
      labels.length === 0 || labels.length > SEATS_NAMED
        ? t('office:unnamed.seats', { count })
        : labels.join(', ');
    const text = t('office:unnamed.of', { seats, reason: words });
    return [{ seats, reason: words, text, answers }];
  });
}
