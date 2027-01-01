import {
  assertNever,
  filledAt,
  formatDate,
  formatMoney,
  formatWholeMoney,
  isAbout,
  localDateTimeIn,
  payMinimum,
} from '@citizenrun/shared';
import type { OfficeSummary, PayMinimum, TFunction } from '@citizenrun/shared';
import type { CardContext } from '@citizenrun/cards';
import { officeClosing } from '@citizenrun/shared/pages/office-closing';
import {
  officePayMaximum,
  officeRowClosing,
  officeRowPlace,
} from '@citizenrun/shared/pages/office-row';

import { closingPartText, closingRowText } from '@/ui/components/deadline-line';

import { presentMapSheetOffice } from './present-map-sheet-office';
import type { MapSheetOffice } from './present-map-sheet-office';

type PayPeriod = NonNullable<OfficeSummary['payPeriod']>;

const BETWEEN = ' · ';
const NO_BREAK = '\u00a0';

/** One literal call per key, so the catalog check can read every one. */
function payWords(period: PayPeriod, amount: string, about: boolean, t: TFunction): string {
  switch (period) {
    case 'year':
      return about
        ? t('explore:map.placePayYear_about', { amount })
        : t('explore:map.placePayYear', { amount });
    case 'month':
      return about
        ? t('explore:map.placePayMonth_about', { amount })
        : t('explore:map.placePayMonth', { amount });
    case 'meeting':
      return about
        ? t('explore:map.placePayMeeting_about', { amount })
        : t('explore:map.placePayMeeting', { amount });
    case 'day':
      return about
        ? t('explore:map.placePayDay_about', { amount })
        : t('explore:map.placePayDay', { amount });
    default:
      return assertNever(period);
  }
}

/** The least the law allows, said as the law's and never as what the office pays (D-1111). */
function payMinimumWords(min: PayMinimum, t: TFunction, ctx: CardContext): string {
  const amount = formatMoney(min.cents, ctx.locale);
  switch (min.period) {
    case 'year':
      return t('explore:map.placePayAtLeastYear', { amount });
    case 'month':
      return t('explore:map.placePayAtLeastMonth', { amount });
    case 'meeting':
      return t('explore:map.placePayAtLeastMeeting', { amount });
    case 'day':
      return t('explore:map.placePayAtLeastDay', { amount });
    default:
      return assertNever(min.period);
  }
}

/** What the office pays, for the period its source gives; null where no amount is known. */
function payOf(office: OfficeSummary, t: TFunction, ctx: CardContext): string | null {
  if (office.payKind === 'none') return t('explore:map.placeUnpaid');
  if (office.payAnnualCents !== null) {
    const about = isAbout(office.payAnnualCents, office.fieldMeta.payAnnualCents ?? null, null);
    return payWords('year', formatWholeMoney(office.payAnnualCents, ctx.locale), about, t);
  }
  if (office.payAmountCents !== null && office.payPeriod !== null) {
    const about = isAbout(office.payAmountCents, office.fieldMeta.payAmountCents ?? null, null);
    return payWords(
      office.payPeriod,
      formatWholeMoney(office.payAmountCents, ctx.locale),
      about,
      t,
    );
  }
  const max = officePayMaximum(office);
  if (max === null) {
    const min = payMinimum(office);
    return min === null ? null : payMinimumWords(min, t, ctx);
  }
  // The most the law allows: "up to" stands before the amount.
  const amount = `${t('cards:figure.payUpTo')} ${formatMoney(max.cents, ctx.locale)}`;
  return payWords(max.period, amount, false, t);
}

const isSaid = (part: string | null): part is string => part !== null;

/** "Nov 27", with the year where it is not this one. The line may wrap, and a date is never split. */
function placeDay(date: string, zone: string | null, ctx: CardContext): string {
  const thisYear = localDateTimeIn(zone, ctx.now).date.slice(0, 4);
  const style = date.slice(0, 4) === thisYear ? 'short' : 'medium';
  return formatDate(date, ctx.locale, style).replaceAll(' ', NO_BREAK);
}

/**
 * "closes Nov 27", or "opens Nov 5" before filing opens; null where there is no date to name.
 * `leads`: nothing stands before it, and it begins with a capital letter.
 */
function closingOf(
  office: OfficeSummary,
  leads: boolean,
  t: TFunction,
  ctx: CardContext,
): string | null {
  const { filingDeadline: deadline } = office;
  const { state, text } = officeRowClosing(office, t, ctx, !leads);
  // A party seat that no one files for has no date: where it is filled is known and said.
  if (deadline === null && filledAt(office) !== null) return text;
  if (state === 'none' || state === 'unknown') return null;
  const { input } = officeClosing(office, t, ctx, placeDay);
  return (leads ? closingRowText : closingPartText)(input, t);
}

/**
 * An office as a row of a chosen place's panel: its title, then what it pays and when filing
 * closes. What is not known is left out. The office's own place leads the line where it is not the
 * place chosen, and an office with no boundary of its own says it is placed approximately. The
 * group's head says the level, so a row has no mark and no issue tile. Seven days or fewer keep
 * the flag, on a line of its own.
 */
export function presentMapPlaceOffice(
  office: OfficeSummary,
  chosen: string | null,
  t: TFunction,
  ctx: CardContext,
  /** What the list it stands in says of it besides, after its pay. */
  facts: readonly string[] = [],
  /** The vote its filing day is for, where one of the facts is another vote. */
  filedVote: string | null = null,
): MapSheetOffice {
  const row = presentMapSheetOffice(office, t, ctx);
  const line = [
    // Not the place chosen, and not a name the title already is.
    [chosen, row.title].includes(office.jurisdiction.name) ? null : officeRowPlace(office, t),
    payOf(office, t, ctx),
    ...facts,
    office.district.geometryQuality === 'exact' ? null : t('explore:map.placeApproximate'),
  ].filter((part) => part !== null);
  const flagLabel = row.deadline?.flagLabel ?? null;
  const closing = closingOf(office, line.length === 0 && flagLabel === null, t, ctx);
  return {
    ...row,
    issueId: null,
    issueName: null,
    win: null,
    line: line.join(BETWEEN),
    deadline:
      closing === null
        ? null
        : { flagLabel, text: [closing, filedVote].filter(isSaid).join(BETWEEN), inline: true },
  };
}
