import { assertNever, isAbout, issuesOnFile, sentOrNull } from '@citizenrun/shared';
import type { OfficeSort, OfficeSummary } from '@citizenrun/shared';
import { officePay } from './office-facts.ts';

// What a list of offices is ordered by, as each office of it says it. A thumbnail and a row word the
// same value, so neither can show another figure than the one that put the office in its place.

/** The value an office is ordered by. A null `score` or `cents` is not known: the office stands last. */
export type OrderValue =
  | { kind: 'score'; of: 'overall' | 'impact' | 'ease'; score: number | null }
  | {
      kind: 'pay';
      per: 'year' | 'term' | 'hour';
      cents: number | null;
      /** "about", or the most the law allows; null for an exact figure. */
      bound: 'about' | 'upTo' | null;
    };

/**
 * The value of `office` in the order `sort`; null where the office shows it without this: its
 * closing date, pay its source gives by the meeting or the day, and an unpaid seat, which is unpaid by
 * the term and the hour alike, however long either is. Null also for the default order,
 * and for a score by the person's issues where they have none: the list then goes by another number.
 * Such a score is not known of an office with no issue on file.
 */
export function orderValueOf(office: OfficeSummary, sort: OfficeSort): OrderValue | null {
  switch (sort) {
    case 'opportunity':
    case 'deadline':
      return null;
    case 'overall':
    case 'impact':
      return office.impactMode === 'personal'
        ? { kind: 'score', of: sort, score: issuesOnFile(office) ? office[sort] : null }
        : null;
    case 'ease':
      return { kind: 'score', of: sort, score: office.ease };
    case 'pay': {
      if (officePay(office) !== null) return null;
      const { cents, basis } = office.paySort;
      const known = basis === 'up_to' ? cents : null;
      return { kind: 'pay', per: 'year', cents: known, bound: known === null ? null : 'upTo' };
    }
    case 'pay_term': {
      if (office.payKind === 'none') return null;
      // An answer from before the field was sent has none.
      const cents = sentOrNull(office.termPayCents);
      const { payAnnualCents, termYears } = office.fieldMeta;
      const about =
        isAbout(cents, payAnnualCents ?? null, null) || isAbout(cents, termYears ?? null, null);
      return { kind: 'pay', per: 'term', cents, bound: about ? 'about' : null };
    }
    case 'pay_hourly': {
      if (office.payKind === 'none') return null;
      const cents = sentOrNull(office.effectiveHourlyCents);
      // The hours are an estimate, so the figure always is one.
      return { kind: 'pay', per: 'hour', cents, bound: cents === null ? null : 'about' };
    }
    default:
      return assertNever(sort);
  }
}

const DOLLAR = 100;

/** An estimated rate in whole dollars: cents would claim more than the hours can bear. */
export function hourlyCents(cents: number): number {
  return cents < DOLLAR ? cents : Math.round(cents / DOLLAR) * DOLLAR;
}
