import {
  assertNever,
  filingWindowState,
  formatLocalTime,
  formatMoney,
  isAbout,
} from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

import { winLineOf } from '@/lib/view-models/win';
import { closingRowText } from '@/ui/components/deadline-line';
import type { ClosingInput } from '@/ui/components/deadline-line';

import { deadlineDate } from './present-deadline-block';
import { presentLastResult } from './present-last-result';
import { presentWinLine } from './present-win';

/** A flag stands before the closing date from this many days left down. */
const FLAG_FROM_DAYS = 7;

/**
 * The most characters of a win line where it is drawn: about three lines of a card's meta block
 * and of a row's words on a phone at the default text size. With larger text the line wraps
 * further; it is never cut.
 */
export const WIN_LINE_BUDGET = { card: 150, row: 115 } as const;

type WinClause = 'result' | 'turnout' | 'votes' | 'money' | 'record';

/** The clauses a line too long for its place leaves out, in order: from the end, the ballot clause never. */
const LEFT_OUT_IN_ORDER: readonly WinClause[] = ['record', 'money', 'votes', 'turnout', 'result'];

/** The length of a line in characters as a reader counts them. */
function lengthOf(text: string): number {
  return Array.from(text).length;
}

/**
 * The win line of an office as a card or a row draws it (D-943, D-948): the clauses the API sends,
 * the holder's money and record included, worded by L-win-path. A line over `budget` leaves out
 * whole clauses from the end, the ballot clause last, so no figure is ever cut; a clause the API
 * sends null is never drawn. An office with no win line yet says how its last general election
 * went, where that is known.
 */
export function officeWinLine(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
  budget: number,
): string | null {
  const view = winLineOf(office);
  let text = view === null ? null : presentWinLine(view, t, ctx.locale);
  if (view === null || text === null) {
    return presentLastResult(office, t, ctx);
  }
  let { line } = view;
  for (const clause of LEFT_OUT_IN_ORDER) {
    if (lengthOf(text) <= budget) {
      break;
    }
    if (line[clause] === null) {
      continue;
    }
    const shorter = { ...line, [clause]: null };
    const said = presentWinLine({ ...view, line: shorter }, t, ctx.locale);
    if (said === null) {
      // The last clause standing stays, whatever its length.
      break;
    }
    line = shorter;
    text = said;
  }
  return text;
}

/** The place of an office as a row writes it: the jurisdiction's name for a state, else "Name, ST". */
export function officeRowPlace(office: OfficeSummary, t: TFunction): string {
  if (office.jurisdiction.kind === 'state') {
    return office.jurisdiction.name;
  }
  // Native text draws every character, so the name is written as stored.
  return t('cards:place.inState', { place: office.jurisdiction.name, state: office.state });
}

/** The most the law lets an office pay, and what that is paid per. */
export type OfficePayMaximum = {
  cents: number;
  period: NonNullable<OfficeSummary['payMaxPeriod']>;
};

/**
 * The maximum a row or a card says "up to" (D-317): the most the law allows, only where the pay
 * itself is not known. A pay that is known, an unpaid office included, beats its maximum, and a
 * maximum with no period is not said.
 */
export function officePayMaximum(office: OfficeSummary): OfficePayMaximum | null {
  const payKnown =
    office.payKind === 'none' ||
    office.payAnnualCents !== null ||
    (office.payAmountCents !== null && office.payPeriod !== null);
  if (payKnown || office.payMaxCents === null || office.payMaxPeriod === null) {
    return null;
  }
  return { cents: office.payMaxCents, period: office.payMaxPeriod };
}

/** The row line of a pay known only as its maximum: "up to" stands before the amount, where "about" stands. */
function payMaximumLine(
  place: string,
  max: OfficePayMaximum,
  t: TFunction,
  ctx: CardContext,
): string {
  const amount = [t('cards:figure.payUpTo'), formatMoney(max.cents, ctx.locale)].join(' ');
  // One literal call per key, so the catalog check can read every one.
  switch (max.period) {
    case 'year':
      return t('office:row.line.payYear', { place, amount });
    case 'month':
      return t('office:row.line.payMonth', { place, amount });
    case 'meeting':
      return t('office:row.line.payMeeting', { place, amount });
    case 'day':
      return t('office:row.line.payDay', { place, amount });
    default:
      return assertNever(max.period);
  }
}

/**
 * One row line: the place and the pay, by office:row.line.*. The pay is written for the period its
 * source gives and is never turned into a yearly figure; "about" where its proof is at low
 * confidence; "up to" the most the law allows when that is all that is known; "pay not known yet"
 * when no amount is known.
 */
export function officeRowLine(office: OfficeSummary, t: TFunction, ctx: CardContext): string {
  const place = officeRowPlace(office, t);
  if (office.payKind === 'none') {
    return t('office:row.line.unpaid', { place });
  }
  if (office.payAnnualCents !== null) {
    const amount = formatMoney(office.payAnnualCents, ctx.locale);
    return isAbout(office.payAnnualCents, office.fieldMeta.payAnnualCents ?? null, null)
      ? t('office:row.line.payYear_about', { place, amount })
      : t('office:row.line.payYear', { place, amount });
  }
  if (office.payAmountCents === null || office.payPeriod === null) {
    const max = officePayMaximum(office);
    return max === null
      ? t('office:row.line.payUnknown', { place })
      : payMaximumLine(place, max, t, ctx);
  }
  const amount = formatMoney(office.payAmountCents, ctx.locale);
  const about = isAbout(office.payAmountCents, office.fieldMeta.payAmountCents ?? null, null);
  // One literal call per key, so the catalog check can read every one.
  switch (office.payPeriod) {
    case 'year':
      return about
        ? t('office:row.line.payYear_about', { place, amount })
        : t('office:row.line.payYear', { place, amount });
    case 'month':
      return about
        ? t('office:row.line.payMonth_about', { place, amount })
        : t('office:row.line.payMonth', { place, amount });
    case 'meeting':
      return about
        ? t('office:row.line.payMeeting_about', { place, amount })
        : t('office:row.line.payMeeting', { place, amount });
    case 'day':
      return about
        ? t('office:row.line.payDay_about', { place, amount })
        : t('office:row.line.payDay', { place, amount });
    default:
      return assertNever(office.payPeriod);
  }
}

/**
 * The closing row text of an office at `ctx.now`, and the flag label when filing is open with seven
 * days or fewer left. The state is the one the office card's closing line takes: no election gives
 * `none`, an office with no date to name gives `unknown` whatever its status says, and a closed
 * status gives `closed`.
 */
export function officeRowClosing(
  office: OfficeSummary,
  t: TFunction,
  ctx: CardContext,
): { state: ClosingInput['state']; text: string; flagLabel: string | null } {
  const deadline = office.filingDeadline;
  const zone = deadline?.timezone ?? office.jurisdiction.timezone;
  let state: ClosingInput['state'];
  let daysLeft: number | null = null;
  if (office.filingStatus === 'no_election') {
    state = 'none';
  } else if (deadline === null) {
    state = 'unknown';
  } else if (office.filingStatus === 'closed') {
    state = 'closed';
  } else {
    const window = filingWindowState(
      { opensOn: null, closesOn: deadline.date, closesTime: deadline.time, zone },
      ctx.now,
    );
    state = window.state;
    daysLeft = window.state === 'open' ? window.daysLeft : null;
  }
  const text = closingRowText(
    {
      state,
      date: deadline === null ? null : deadlineDate(deadline.date, zone, ctx),
      // A closing hour only where a source states one, in its own zone.
      time:
        deadline === null || deadline.time === null
          ? null
          : formatLocalTime(deadline.time, zone, t),
    },
    t,
  );
  return {
    state,
    text,
    flagLabel:
      daysLeft !== null && daysLeft <= FLAG_FROM_DAYS
        ? t('common:deadline.flag', { count: daysLeft })
        : null,
  };
}
