import { illustrationFor, issueMatchLine } from '@citizenrun/cards';
import { formatDate } from '@citizenrun/shared';
import type { FeedItem, OfficeSummary } from '@citizenrun/shared';

import { STATES as ACTION_ROW_STATES } from '../action-row.fixtures';
import { closingLineText } from '../deadline-line';
import type { OfficeCardProps } from '../office-card';

import { fixtureReasonLine } from './feed-items';
import { fixtureT } from './fixture-canvas';

// What the fixtures of the feed's cards put round a canvas for one office: the header's lines, the
// office action row and the office's meta rows. The header's lines and the closing line come from
// the builders the feed uses; the meters, the cost line and the source row are written here, as a
// screen's presenter writes them.

const press = (): void => undefined;

/** The issues the viewer of the fixtures picked. */
export const FIXTURE_VIEWER_ISSUES: readonly string[] = ['property-taxes', 'data-centers-ai'];

type Meter = NonNullable<OfficeCardProps['ease']>;

const EASE: Meter = { name: 'Ease', score: 72, phrase: 'Easier than most', onPress: press };
const IMPACT: Meter = {
  name: 'Impact',
  score: 45,
  phrase: 'Medium on Property taxes',
  onPress: press,
};
/** Low confidence changes the phrase alone. */
export const FIXTURE_ABOUT_EASE: Meter = { ...EASE, phrase: 'About: easier than most' };
/** A score nobody knows: ten outlines and "not known yet". */
const UNKNOWN_EASE: Meter = { ...EASE, score: null, phrase: null };
const UNKNOWN_IMPACT: Meter = { ...IMPACT, score: null, phrase: null };

/** A source row at medium confidence, with the host it was read on and the day it was checked. */
export const FIXTURE_SOURCE = {
  confidence: 'medium',
  text: 'example.test. Checked Mon, Nov 9.',
  onPress: press,
} as const;
/** Under a card the source row says the confidence in words when it has no host to show. */
export const FIXTURE_LOW_SOURCE = {
  confidence: 'low',
  text: 'Low confidence · Sources',
  onPress: press,
} as const;

/** The closing line under an office whose filing closes on `date`; null is a deadline nobody knows. */
export function fixtureClosingLine(date: string | null): string {
  return closingLineText(
    date === null
      ? { state: 'unknown', date: null, time: null }
      : { state: 'open', date: formatDate(date, 'en', 'weekdayShort'), time: null },
    fixtureT(),
  );
}

export type FixtureOfficeRows = Pick<
  OfficeCardProps,
  'actions' | 'ease' | 'impact' | 'closingLine' | 'costLine' | 'source'
>;

/**
 * The action row and the meta rows of one office, before Run is taken. An office with no deadline
 * on record is one nothing is known of: unlit meters, no cost line and a source row that says so.
 */
export function fixtureOfficeRows(office: OfficeSummary, testID: string): FixtureOfficeRows {
  const known = office.filingDeadline !== null;
  return {
    actions: { ...ACTION_ROW_STATES.rowRunIdle, itemKey: office.id, testID: `${testID}-actions` },
    ease: known ? EASE : UNKNOWN_EASE,
    impact: known ? IMPACT : UNKNOWN_IMPACT,
    closingLine: fixtureClosingLine(office.filingDeadline?.date ?? null),
    costLine: office.filingFeeCents === null ? null : '$50 to file.',
    source: known ? FIXTURE_SOURCE : FIXTURE_LOW_SOURCE,
  };
}

/** The header of a card for one office: its type's drawing, why the item is shown, and the issue match. */
export function fixtureOfficeHeader(item: FeedItem, office: OfficeSummary): OfficeCardProps['header'] {
  return {
    illustration: illustrationFor(office.officeTypeId),
    reason: fixtureReasonLine(item),
    match: issueMatchLine(office, FIXTURE_VIEWER_ISSUES, fixtureT()),
  };
}
