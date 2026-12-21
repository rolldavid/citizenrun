import {
  assertNever,
  filingWindowState,
  formatLocalTime,
  formatMoney,
  isAbout,
} from '@citizenrun/shared';
import type { OfficeSummary, TFunction } from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';

import { closingRowText } from '@/ui/components/deadline-line';
import type { ClosingInput } from '@/ui/components/deadline-line';

import { deadlineDate } from './present-deadline-block';

/** A flag stands before the closing date from this many days left down. */
const FLAG_FROM_DAYS = 7;

/** The place of an office as a row writes it: the jurisdiction's name for a state, else "Name, ST". */
export function officeRowPlace(office: OfficeSummary, t: TFunction): string {
  if (office.jurisdiction.kind === 'state') {
    return office.jurisdiction.name;
  }
  // Native text draws every character, so the name is written as stored.
  return t('cards:place.inState', { place: office.jurisdiction.name, state: office.state });
}

/**
 * One row line: the place and the pay, by office:row.line.*. The pay is written for the period its
 * source gives and is never turned into a yearly figure; "about" where its proof is at low
 * confidence; "pay not known yet" when no amount is known.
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
    return t('office:row.line.payUnknown', { place });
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
