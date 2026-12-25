import { carouselHeaderLine, officeShareHeaderLine } from '@citizenrun/cards';
import type { FeedItem, OfficeSummary } from '@citizenrun/shared';

import { OFFICE_DEPTH_FIXTURES } from '@/ui/present/office-summary.fixtures';
import type { ColorToken } from '@/ui/tokens';

import {
  FIXTURE_DANA,
  FIXTURE_DISTRICT_REASON,
  FIXTURE_LONG_NOTE,
  FIXTURE_OFFICE_SHARE_POST,
  FIXTURE_SHARE_NOTE,
  fixtureItemCommon,
  officeShare,
  results,
  sleeperWin,
} from './__fixtures__/feed-items';
import {
  FIXTURE_ALT_TEXT,
  FixtureCanvas,
  FixtureRunAgainstCanvas,
  fixtureAltText,
  fixtureT,
} from './__fixtures__/fixture-canvas';
import { STATES as ACTION_ROW_STATES } from './action-row.fixtures';
import type { OfficeCardProps } from './office-card';
import type { InteractionPreviewState } from './pressable';

const press = (): void => undefined;

/** The office action row before Run exists, under the id of the card's own state. */
function actions(testID: string): OfficeCardProps['actions'] {
  return { ...ACTION_ROW_STATES.rowRunIdle, testID };
}

// Under a card the source row says the confidence in words when it has no host to show.
const LOW_SOURCE = { confidence: 'low', text: 'Low confidence · Sources', onPress: press } as const;

/** The County Treasurer of Fixture Wren County, ZZ, shown because it is in the viewer's county. */
const KNOWN = {
  header: {
    illustration: 'county-treasurer',
    reason: 'In your county',
    match: 'Matches Property taxes',
  },
  canvas: <FixtureRunAgainstCanvas variant="known" />,
  altText: FIXTURE_ALT_TEXT.known,
  href: '/office/fixture-county-treasurer',
  ease: null,
  impact: null,
  closingLine: 'Filing closes Fri, Nov 27. Confirm with your election office.',
  winLine: null,
  costLine: '$50 to file.',
  source: { confidence: 'medium', text: 'wrencounty.example. Checked Mon, Nov 9.', onPress: press },
  onOpenMenu: press,
  itemKey: 'fixture-office-1',
} as const;

/** The share of that office by Dana Okafor: her line above the header, which goes to her page. */
const SHARED = {
  ...KNOWN,
  header: { ...KNOWN.header, reason: 'You follow Dana Okafor' },
  canvas: <FixtureCanvas item={officeShare} pageIndex={0} />,
  altText: fixtureAltText(officeShare, 0),
  repost: {
    text: officeShareHeaderLine(FIXTURE_OFFICE_SHARE_POST, fixtureT()),
    href: `/u/${FIXTURE_DANA.handle}`,
  },
} as const;

/** An office as the feed item of its office card, so the fixture draws the canvas the feed builds. */
function officeItem(position: number, office: OfficeSummary): FeedItem {
  return {
    ...fixtureItemCommon(position, `office:${office.id}`, FIXTURE_DISTRICT_REASON),
    type: 'run_against',
    office,
    featuredPerson: office.featuredOfficeholder,
    lastResult: null,
  };
}

/** The offices whose pay is known only as its maximum and as its minimum, and the President. */
const PAY_UP_TO_ITEM = officeItem(3, OFFICE_DEPTH_FIXTURES.payUpTo);
const PAY_AT_LEAST_ITEM = officeItem(5, OFFICE_DEPTH_FIXTURES.payAtLeast);
const PRESIDENT_ITEM = officeItem(4, OFFICE_DEPTH_FIXTURES.president);

export const STATES = {
  known: {
    ...KNOWN,
    actions: actions('gallery.office-card-known-actions'),
    testID: 'gallery.office-card-known',
  },
  // Nothing to act on is known: the canvas, the closing line and the source row all say so.
  unknown: {
    ...KNOWN,
    canvas: <FixtureRunAgainstCanvas variant="allUnknown" />,
    altText: FIXTURE_ALT_TEXT.allUnknown,
    closingLine: 'Filing deadline not known yet. Confirm with your election office.',
    costLine: null,
    source: LOW_SOURCE,
    actions: actions('gallery.office-card-unknown-actions'),
    testID: 'gallery.office-card-unknown',
  },
  // Low confidence: the canvas draws the estimate word on votes, and the source row says the rest.
  about: {
    ...KNOWN,
    source: LOW_SOURCE,
    actions: actions('gallery.office-card-about-actions'),
    testID: 'gallery.office-card-about',
  },
  noMatch: {
    ...KNOWN,
    header: { ...KNOWN.header, match: null },
    actions: actions('gallery.office-card-no-match-actions'),
    testID: 'gallery.office-card-no-match',
  },
  // A district whose shape is not exact.
  approximate: {
    ...KNOWN,
    header: { ...KNOWN.header, match: 'May include you. Check your district.' },
    actions: actions('gallery.office-card-approximate-actions'),
    testID: 'gallery.office-card-approximate',
  },
  following: {
    ...KNOWN,
    actions: {
      ...actions('gallery.office-card-following-actions'),
      following: true,
      bookmarked: true,
    },
    testID: 'gallery.office-card-following',
  },
  // Scores arrive later; the row is here for its geometry.
  withMeters: {
    ...KNOWN,
    ease: { name: 'Ease', score: 72, phrase: 'Easier than most', onPress: press },
    impact: { name: 'Impact', score: 45, phrase: 'Medium on Property taxes', onPress: press },
    actions: actions('gallery.office-card-with-meters-actions'),
    testID: 'gallery.office-card-with-meters',
  },
  // A scored office with a last general on record: the five meta rows.
  wonBy: {
    ...KNOWN,
    ease: { name: 'Ease', score: 72, phrase: 'Easier than most', onPress: press },
    impact: { name: 'Impact', score: 45, phrase: 'Medium on Property taxes', onPress: press },
    winLine: 'Won by 10.4 points (5,400 votes) in 2024.',
    costLine: '$50 to file. About $1,200 to run.',
    actions: actions('gallery.office-card-won-by-actions'),
    testID: 'gallery.office-card-won-by',
  },
  // Nobody ran against the winner: there is no margin to give.
  unopposed: {
    ...KNOWN,
    winLine: 'The winner ran unopposed in 2024.',
    actions: actions('gallery.office-card-unopposed-actions'),
    testID: 'gallery.office-card-unopposed',
  },
  // A count that is not certified yet says so in the sentence.
  wonByUnofficial: {
    ...KNOWN,
    winLine: 'Won by 10.4 points (5,400 votes) in 2024, unofficial.',
    actions: actions('gallery.office-card-won-by-unofficial-actions'),
    testID: 'gallery.office-card-won-by-unofficial',
  },
  // An office of several seats: the margin is the last winner's.
  closestSeat: {
    ...KNOWN,
    winLine: 'The closest seat was won by 10.4 points (5,400 votes) in 2024.',
    actions: actions('gallery.office-card-closest-seat-actions'),
    testID: 'gallery.office-card-closest-seat',
  },
  // The win line where the last result stood: what winning took and takes, in whole clauses.
  winLine: {
    ...KNOWN,
    ease: { name: 'Ease', score: 72, phrase: 'Easier than most', onPress: press },
    impact: { name: 'Impact', score: 45, phrase: 'Medium on Property taxes', onPress: press },
    winLine:
      'Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win · File by Friday, November 27, 2026 · $50 fee · 0 signatures',
    costLine: '$50 to file. About $1,200 to run.',
    actions: actions('gallery.office-card-win-line-actions'),
    testID: 'gallery.office-card-win-line',
  },
  // The holder's money and record beside the last result, as the API sends them (D-948).
  winLineMoneyRecord: {
    ...KNOWN,
    winLine:
      'Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000) · Voted yes on Fixture Ord. 2026-14 (Housing costs)',
    actions: actions('gallery.office-card-win-line-money-record-actions'),
    testID: 'gallery.office-card-win-line-money-record',
  },
  // Nobody ran last time: the poster in the box, and the office's own header, row and meta rows.
  sleeperWin: {
    ...KNOWN,
    canvas: <FixtureCanvas item={sleeperWin} pageIndex={0} />,
    altText: fixtureAltText(sleeperWin, 0),
    winLine: 'The winner ran unopposed in 2023.',
    actions: actions('gallery.office-card-sleeper-win-actions'),
    testID: 'gallery.office-card-sleeper-win',
  },
  // How the last election went: the poster in the box.
  results: {
    ...KNOWN,
    canvas: <FixtureCanvas item={results} pageIndex={0} />,
    altText: fixtureAltText(results, 0),
    winLine: 'Won by 3.2 points (312 votes) in 2026.',
    actions: actions('gallery.office-card-results-actions'),
    testID: 'gallery.office-card-results',
  },
  // A shared office: the sharer's line above the header and her note as the first meta row.
  officeShare: {
    ...SHARED,
    note: { handle: FIXTURE_DANA.handle, text: FIXTURE_SHARE_NOTE },
    actions: actions('gallery.office-card-office-share-actions'),
    testID: 'gallery.office-card-office-share',
  },
  officeShareNoNote: {
    ...SHARED,
    note: null,
    actions: actions('gallery.office-card-office-share-no-note-actions'),
    testID: 'gallery.office-card-office-share-no-note',
  },
  // A note of 280 characters: cut at three lines, with the word that draws the rest.
  officeShareLongNote: {
    ...SHARED,
    note: { handle: FIXTURE_DANA.handle, text: FIXTURE_LONG_NOTE },
    actions: actions('gallery.office-card-office-share-long-note-actions'),
    testID: 'gallery.office-card-office-share-long-note',
  },
  // A page of a set: its position starts the second line, before the match.
  withPosition: {
    ...KNOWN,
    // The second of six pages, as a set's header counts them.
    header: { ...KNOWN.header, position: carouselHeaderLine(null, null, 2, 6, fixtureT()) },
    actions: actions('gallery.office-card-with-position-actions'),
    testID: 'gallery.office-card-with-position',
  },
  // The pay itself is not known: the canvas and the cost line say the most the law allows, after
  // "up to" (D-317).
  payUpTo: {
    ...KNOWN,
    header: { ...KNOWN.header, illustration: 'city-council', match: null },
    canvas: <FixtureCanvas item={PAY_UP_TO_ITEM} pageIndex={0} />,
    altText: fixtureAltText(PAY_UP_TO_ITEM, 0),
    href: '/office/fixture-county-council-district-2',
    costLine: 'Pays up to $12,000 a year. $50 to file.',
    itemKey: 'fixture-office-7',
    actions: actions('gallery.office-card-pay-up-to-actions'),
    testID: 'gallery.office-card-pay-up-to',
  },
  // Only the least the law allows is known: the canvas keeps it apart from the pay, and the cost
  // line says it as the law's (D-1111).
  payAtLeast: {
    ...KNOWN,
    header: { ...KNOWN.header, illustration: 'county-clerk', match: null },
    canvas: <FixtureCanvas item={PAY_AT_LEAST_ITEM} pageIndex={0} />,
    altText: fixtureAltText(PAY_AT_LEAST_ITEM, 0),
    href: '/office/fixture-county-clerk',
    costLine: 'By law, the pay is at least $30,000 a year. $50 to file.',
    itemKey: 'fixture-office-9',
    actions: actions('gallery.office-card-pay-at-least-actions'),
    testID: 'gallery.office-card-pay-at-least',
  },
  // The President of an invented nation: the pay is known, and neither a filing date nor a fee is.
  president: {
    ...KNOWN,
    header: { illustration: 'us-president', reason: 'Popular across the country', match: null },
    canvas: <FixtureCanvas item={PRESIDENT_ITEM} pageIndex={0} />,
    altText: fixtureAltText(PRESIDENT_ITEM, 0),
    href: '/office/fixture-president',
    closingLine: 'Filing deadline not known yet. Confirm with your election office.',
    costLine: null,
    source: { confidence: 'high', text: 'example.test. Checked Mon, Nov 9.', onPress: press },
    itemKey: 'fixture-office-8',
    actions: actions('gallery.office-card-president-actions'),
    testID: 'gallery.office-card-president',
  },
} as const satisfies Readonly<Record<string, OfficeCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
