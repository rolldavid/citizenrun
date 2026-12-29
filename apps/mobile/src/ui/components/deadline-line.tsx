import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Flag } from './flag';
import { Text } from './text';
import { WordSpace } from './word-space';

export type DeadlineLineProps = {
  variant: 'card' | 'row';
  /** The line, already translated: `closingLineText` builds a card's, `closingRowText` a row's. */
  text: string;
  /** Row: "5 days to file", drawn as a flag before the date at seven days or fewer of open filing. */
  flagLabel?: string | null;
  testID?: string;
};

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

/** The closing line under every office card; `date` and `time` arrive formatted (formatDate 'weekdayShort', formatLocalTime). Throws RangeError when a state that names a day to come has no date; a closing that has passed may have none. */
export function closingLineText(input: ClosingInput, t: TFunction): string {
  switch (input.state) {
    case 'open':
    case 'closes':
      if (input.hourNotKnown === true) {
        return t('common:ui.closing.closesNoHour', { date: dateOf(input) });
      }
      // A closing time is said only when a source states one.
      return input.time === null
        ? t('common:ui.closing.closes', { date: dateOf(input) })
        : t('common:ui.closing.closesAt', { date: dateOf(input), time: input.time });
    case 'opens':
      return t('common:ui.closing.opens', { date: dateOf(input) });
    case 'closed':
      return input.date === null
        ? t('common:ui.closing.closedNoDay')
        : t('common:ui.closing.closed', { date: input.date });
    case 'unknown':
      return t('common:ui.closing.unknown');
    case 'none':
      return t('common:ui.closing.none');
    default:
      return assertNever(input.state);
  }
}

/** The short form a list row shows on a line of its own, from the same input. */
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

// The flag, then the date; the date goes under a flag too wide to share its line.
const FLAGGED: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
  rowGap: space.x1,
};
const DATE: ViewStyle = { flexShrink: 1 };
/**
 * C-DeadlineLine: the closing line in native text, under every office card and in a row, so the
 * date grows with the text size and survives a crop. A date a person acts on is set in the text
 * color: never grey, never meta, and never a day count without its date.
 */
export function DeadlineLine({
  variant,
  text,
  flagLabel = null,
  testID,
}: DeadlineLineProps): JSX.Element {
  const id = testID === undefined ? {} : { testID };
  if (variant === 'card') {
    return (
      <Text role="label" tone="primary" {...id}>
        {text}
      </Text>
    );
  }
  if (flagLabel === null) {
    return (
      <Text role="caption" tone="primary" {...id}>
        {text}
      </Text>
    );
  }
  return (
    <View style={FLAGGED} testID={testID}>
      <Flag label={flagLabel} />
      <View style={DATE}>
        <WordSpace />
        <Text role="caption" tone="primary">
          {text}
        </Text>
      </View>
    </View>
  );
}
