import { assertNever } from '../errors.ts';
import type { TFunction } from '../i18n/format/t-function.ts';

// What a row says of the next filing of an office, in words.

export type ClosingInput = {
  /**
   * Where filing stands (filingStanding). `opens` names the day filing opens and every other state
   * the day it closes; `closes` is the closing day where filing is not known to be open.
   */
  state: 'none' | 'unknown' | 'opens' | 'closes' | 'open' | 'closed';
  date: string | null;
  time: string | null;
  /** The last day of open filing, where no source states the closing hour: the line says so. */
  hourNotKnown?: boolean;
};

/** The date of a state that names one. */
function dateOf(input: ClosingInput): string {
  if (input.date === null) {
    throw new RangeError('A filing window with a known day needs its date.');
  }
  return input.date;
}

/**
 * The closing text a list row shows on a line of its own; `date` and `time` arrive formatted
 * (formatDate 'weekdayShort', formatLocalTime). Throws RangeError when a state that names a day to
 * come has no date; a closing that has passed may have none.
 */
export function closingRowText(input: ClosingInput, t: TFunction): string {
  switch (input.state) {
    case 'open':
    case 'closes':
      if (input.hourNotKnown === true) {
        return t('common:ui.closingRow.closesNoHour', { date: dateOf(input) });
      }
      // A closing time is said only when a source states one (D-641).
      return input.time === null
        ? t('common:ui.closingRow.closes', { date: dateOf(input) })
        : t('common:ui.closingRow.closesAt', { date: dateOf(input), time: input.time });
    case 'opens':
      return t('common:ui.closingRow.opens', { date: dateOf(input) });
    case 'closed':
      return input.date === null
        ? t('common:ui.closingRow.closedNoDay')
        : t('common:ui.closingRow.closed', { date: input.date });
    case 'unknown':
      return t('common:ui.closingRow.unknown');
    case 'none':
      return t('common:ui.closingRow.none');
    default:
      return assertNever(input.state);
  }
}

/** The same words after others in one line: a place, or what an office pays. */
export function closingPartText(input: ClosingInput, t: TFunction): string {
  switch (input.state) {
    case 'open':
    case 'closes':
      if (input.hourNotKnown === true) {
        return t('common:ui.closingPart.closesNoHour', { date: dateOf(input) });
      }
      return input.time === null
        ? t('common:ui.closingPart.closes', { date: dateOf(input) })
        : t('common:ui.closingPart.closesAt', { date: dateOf(input), time: input.time });
    case 'opens':
      return t('common:ui.closingPart.opens', { date: dateOf(input) });
    case 'closed':
      return input.date === null
        ? t('common:ui.closingPart.closedNoDay')
        : t('common:ui.closingPart.closed', { date: input.date });
    case 'unknown':
      return t('common:ui.closingPart.unknown');
    case 'none':
      return t('common:ui.closingPart.none');
    default:
      return assertNever(input.state);
  }
}
