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

/** The words of a reason with the day of its proof, which its answers share. Null for a reason of a later version. */
function reasonWords(
  reason: UnnamedSeatReason,
  answers: readonly Answer[],
  /** The contests were for one seat each: too few names for one seat is none. */
  ofOneSeat: boolean,
  t: TFunction,
  locale: string,
): string | null {
  const dayOf = (read: (answer: Answer) => string | null): string | null => {
    const day = shared(answers, read);
    return day === null ? null : formatPartDay(day, locale);
  };
  const date = dayOf(({ asOf }) => asOf);
  const office = answers[0]?.otherOffice?.title ?? null;
  switch (reason) {
    case 'vacant': {
      const since = dayOf((answer) => answer.since);
      if (since !== null) {
        return date === null || date === since
          ? t('office:unnamed.vacantSince', { date: since })
          : t('office:unnamed.vacantSinceOn', { since, date });
      }
      return date === null ? t('office:unnamed.vacant') : t('office:unnamed.vacantOn', { date });
    }
    case 'too_few_filed':
      if (ofOneSeat) {
        return date === null
          ? t('office:unnamed.noneOnBallot')
          : t('office:unnamed.noneOnBallotOn', { date });
      }
      return date === null
        ? t('office:unnamed.fewOnBallot')
        : t('office:unnamed.fewOnBallotOn', { date });
    case 'moved_to_other_office':
      if (date === null) {
        return office === null
          ? t('office:unnamed.moved')
          : t('office:unnamed.movedTo', { office });
      }
      return office === null
        ? t('office:unnamed.movedOn', { date })
        : t('office:unnamed.movedToOn', { office, date });
    case 'list_names_nobody':
      return date === null
        ? t('office:unnamed.listEmpty')
        : t('office:unnamed.listEmptyOn', { date });
    case 'elected_not_named':
      return date === null
        ? t('office:unnamed.notNamed')
        : t('office:unnamed.notNamedOn', { date });
    case 'tie':
      return date === null ? t('office:unnamed.tie') : t('office:unnamed.tieOn', { date });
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
 * each reason and day of proof, with the seats before it where it is not of all of them: "Vacant since
 * Mar 2026, as of Jun 1, 2026", "2 seats: Vacant as of Jun 1, 2026". Empty without an answer, and for an answer from a server that
 * does not send the field yet.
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
      answer.asOf,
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
