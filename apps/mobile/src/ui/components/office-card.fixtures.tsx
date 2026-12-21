import { carouselHeaderLine, officeShareHeaderLine } from '@citizenrun/cards';

import type { ColorToken } from '@/ui/tokens';

import {
  FIXTURE_DANA,
  FIXTURE_LONG_NOTE,
  FIXTURE_OFFICE_SHARE_POST,
  FIXTURE_SHARE_NOTE,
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
  resultLine: null,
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
    resultLine: 'Won by 10.4 points (5,400 votes) in 2024.',
    costLine: '$50 to file. About $1,200 to run.',
    actions: actions('gallery.office-card-won-by-actions'),
    testID: 'gallery.office-card-won-by',
  },
  // Nobody ran against the winner: there is no margin to give.
  unopposed: {
    ...KNOWN,
    resultLine: 'The winner ran unopposed in 2024.',
    actions: actions('gallery.office-card-unopposed-actions'),
    testID: 'gallery.office-card-unopposed',
  },
  // A count that is not certified yet says so in the sentence.
  wonByUnofficial: {
    ...KNOWN,
    resultLine: 'Won by 10.4 points (5,400 votes) in 2024, unofficial.',
    actions: actions('gallery.office-card-won-by-unofficial-actions'),
    testID: 'gallery.office-card-won-by-unofficial',
  },
  // An office of several seats: the margin is the last winner's.
  closestSeat: {
    ...KNOWN,
    resultLine: 'The closest seat was won by 10.4 points (5,400 votes) in 2024.',
    actions: actions('gallery.office-card-closest-seat-actions'),
    testID: 'gallery.office-card-closest-seat',
  },
  // Nobody ran last time: the poster in the box, and the office's own header, row and meta rows.
  sleeperWin: {
    ...KNOWN,
    canvas: <FixtureCanvas item={sleeperWin} pageIndex={0} />,
    altText: fixtureAltText(sleeperWin, 0),
    resultLine: 'The winner ran unopposed in 2023.',
    actions: actions('gallery.office-card-sleeper-win-actions'),
    testID: 'gallery.office-card-sleeper-win',
  },
  // How the last election went: the poster in the box.
  results: {
    ...KNOWN,
    canvas: <FixtureCanvas item={results} pageIndex={0} />,
    altText: fixtureAltText(results, 0),
    resultLine: 'Won by 3.2 points (312 votes) in 2026.',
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
} as const satisfies Readonly<Record<string, OfficeCardProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
