import { assertNever } from '../errors.ts';
import { formatDate } from '../i18n/format/date.ts';
import { formatMoney, formatWholeMoney } from '../i18n/format/money.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { OfficeSummary } from '../schemas/index.ts';
import { isAbout } from '../text/about.ts';
import { filledAt } from '../text/filled-at.ts';
import { payMinimum } from '../text/pay-minimum.ts';
import type { PayMinimum } from '../text/pay-minimum.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { closingPartText, closingRowText } from './closing-words.ts';
import type { ClosingInput } from './closing-words.ts';
import { officeClosing } from './office-closing.ts';
import type { PageCtx } from './words.ts';

// What a row says of an office: its place, its pay, and when filing closes.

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
function payMaximumLine(place: string, max: OfficePayMaximum, t: TFunction, ctx: PageCtx): string {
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

/** The row line of a pay known only as the least the law allows: the law's, never the office's (D-1111). */
function payMinimumLine(place: string, min: PayMinimum, t: TFunction, ctx: PageCtx): string {
  const amount = formatMoney(min.cents, ctx.locale);
  switch (min.period) {
    case 'year':
      return t('office:row.line.payAtLeastYear', { place, amount });
    case 'month':
      return t('office:row.line.payAtLeastMonth', { place, amount });
    case 'meeting':
      return t('office:row.line.payAtLeastMeeting', { place, amount });
    case 'day':
      return t('office:row.line.payAtLeastDay', { place, amount });
    default:
      return assertNever(min.period);
  }
}

/**
 * One row line: the place and the pay, by office:row.line.*. The pay is written for the period its
 * source gives and is never turned into a yearly figure; "about" where its proof is at low
 * confidence; "up to" the most the law allows when that is all that is known, else "by law at
 * least" the least it allows. The place alone when no amount is known, and once the government has
 * ended.
 */
export function officeRowLine(office: OfficeSummary, t: TFunction, ctx: PageCtx): string {
  const place = officeRowPlace(office, t);
  // An office whose government has ended pays nobody (D-1111).
  if (sentOrNull(office.endedOn) !== null) {
    return place;
  }
  if (office.payKind === 'none') {
    return t('office:row.line.unpaid', { place });
  }
  if (office.payAnnualCents !== null) {
    const amount = formatWholeMoney(office.payAnnualCents, ctx.locale);
    return isAbout(office.payAnnualCents, office.fieldMeta.payAnnualCents ?? null, null)
      ? t('office:row.line.payYear_about', { place, amount })
      : t('office:row.line.payYear', { place, amount });
  }
  if (office.payAmountCents === null || office.payPeriod === null) {
    const max = officePayMaximum(office);
    if (max !== null) {
      return payMaximumLine(place, max, t, ctx);
    }
    const min = payMinimum(office);
    return min === null ? place : payMinimumLine(place, min, t, ctx);
  }
  const amount = formatWholeMoney(office.payAmountCents, ctx.locale);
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

/** Where a party seat is filled, on a line of its own or after other words. */
function filledAtText(office: OfficeSummary, t: TFunction, inLine: boolean): string {
  if (filledAt(office) === 'caucus') {
    return inLine ? t('common:ui.closingPart.caucus') : t('common:ui.closingRow.caucus');
  }
  return inLine ? t('common:ui.closingPart.partyMeeting') : t('common:ui.closingRow.partyMeeting');
}

/**
 * The closing row text of an office at `ctx.now`, and the flag label when filing is open with seven
 * days or fewer left. The state is the one the office card's closing line takes (officeClosing). Once the government has ended the text says so, with the day, and an office
 * that is no longer listed says that in place of an election nobody looks for, as a party seat
 * filled at a caucus or a meeting says where. `inLine`: the text follows others in one line and does
 * not begin with a capital letter.
 */
export function officeRowClosing(
  office: OfficeSummary,
  t: TFunction,
  ctx: PageCtx,
  inLine = false,
): { state: ClosingInput['state']; text: string; flagLabel: string | null } {
  const endedOn = sentOrNull(office.endedOn);
  if (endedOn !== null) {
    const date = formatDate(endedOn, ctx.locale, 'medium');
    return {
      state: 'none',
      text: inLine
        ? t('common:ui.closingPart.ended', { date })
        : t('common:ui.closingRow.ended', { date }),
      flagLabel: null,
    };
  }
  // No next election is looked for of an office that is no longer listed.
  if (office.filingStatus === 'no_election' && office.retiredAt !== null) {
    return {
      state: 'none',
      text: inLine ? t('common:ui.closingPart.retired') : t('common:ui.closingRow.retired'),
      flagLabel: null,
    };
  }
  if (office.filingDeadline === null && filledAt(office) !== null) {
    return { state: 'none', text: filledAtText(office, t, inLine), flagLabel: null };
  }
  const { input, flagLabel } = officeClosing(office, t, ctx);
  return {
    state: input.state,
    text: (inLine ? closingPartText : closingRowText)(input, t),
    flagLabel,
  };
}

/**
 * The lines under an office's title on a row card. A card says what is known: with no deadline and no
 * election on file it has no second line, and the office's page says what is not known yet.
 */
export function officeCardLines(
  office: OfficeSummary,
  t: TFunction,
  ctx: PageCtx,
  /** The vote its filing day is for, where the caller says another vote beside it. */
  filedVote: string | null = null,
): string[] {
  const { state, text } = officeRowClosing(office, t, ctx);
  const isKnown = state !== 'unknown' && text !== t('common:ui.closingRow.none');
  return [
    officeRowLine(office, t, ctx),
    ...(isKnown ? [filedVote === null ? text : `${text} · ${filedVote}`] : []),
  ];
}
