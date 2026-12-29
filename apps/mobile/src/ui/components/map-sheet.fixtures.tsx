import type { ColorToken } from '@/ui/tokens';

import type { MapSheetProps } from './map-sheet';
import type { InteractionPreviewState } from './pressable';

// Every place and office here is invented: place names start with "Fixture", and ZZ is no state.
// Each row is written by hand, as the screen's presenter would fill it.

const nothing = (): void => undefined;

type Office = MapSheetProps['offices'][number];

const COUNCIL: Office = {
  id: 'fixture-office-2',
  illustration: 'city-council',
  issueId: null,
  title: 'City Council, Ward 3',
  line: 'Fixture Alder, ZZ · pays $18,400 a year',
  win: null,
  deadline: { flagLabel: '5 days to file', text: 'Closes Fri, Nov 20' },
  href: '/office/fixture-city-council-ward-3',
};
const TREASURER: Office = {
  id: 'fixture-office-1',
  illustration: 'county-treasurer',
  issueId: null,
  title: 'County Treasurer',
  line: 'Fixture Wren County, ZZ · pays about $52,900 a year',
  win: null,
  deadline: { flagLabel: null, text: 'Closes Fri, Nov 27' },
  href: '/office/fixture-county-treasurer',
};
const WATER: Office = {
  id: 'fixture-office-3',
  illustration: 'water-district-board',
  issueId: null,
  title: 'Water District Board',
  line: 'Fixture Pike Landing, ZZ · pay not known yet',
  win: null,
  deadline: { flagLabel: null, text: 'Filing closes: date unavailable' },
  href: '/office/fixture-water-district-board',
};
/** A row of a place's group: what it pays and when filing closes, on one line. */
const inPlace = (office: Office, line: string, text: string | null = null): Office => ({
  ...office,
  line,
  deadline: text === null ? null : { flagLabel: null, text, inline: true },
});
// No next election is known: the row has no closing line.
const CLERK: Office = {
  id: 'fixture-office-5',
  illustration: 'county-clerk',
  issueId: null,
  title: 'County Clerk',
  line: 'Fixture Wren County, ZZ · pays $61,200 a year',
  win: null,
  deadline: null,
  href: '/office/fixture-county-clerk',
};
const SCHOOLS: Office = {
  id: 'fixture-office-4',
  illustration: 'school-board',
  issueId: null,
  title: 'School Board',
  line: 'Fixture Alder, ZZ · pays $450 a month',
  win: null,
  deadline: { flagLabel: null, text: 'Opens Mon, Jan 4, 2027' },
  href: '/office/fixture-school-board',
};
const FIRE: Office = {
  id: 'fixture-office-7',
  illustration: 'fire-district-board',
  issueId: null,
  title: 'Fire District Board',
  line: 'Fixture Pike Landing, ZZ · unpaid',
  win: null,
  deadline: { flagLabel: null, text: 'Closed Fri, Nov 6' },
  href: '/office/fixture-fire-district-board',
};

// The pay itself is not known: the line says the most the law allows, after "up to" (D-317).
const DISTRICT_2: Office = {
  id: 'fixture-office-8',
  illustration: 'city-council',
  issueId: null,
  title: 'County Council, District 2',
  line: 'Fixture Wren County, ZZ · pays up to $12,000 a year',
  win: null,
  deadline: { flagLabel: null, text: 'Closes Fri, Nov 27' },
  href: '/office/fixture-county-council-district-2',
};
// The President of an invented nation: the pay is known, and no filing date is.
const PRESIDENT: Office = {
  id: 'fixture-office-9',
  illustration: 'us-president',
  issueId: null,
  title: 'President',
  line: 'Fixture Nation, US · pays $400,000 a year',
  win: null,
  deadline: { flagLabel: null, text: 'Filing closes: date unavailable' },
  href: '/office/fixture-president',
};

const OFFICES: readonly Office[] = [COUNCIL, TREASURER, WATER, CLERK, SCHOOLS, FIRE];

const SHARED = {
  place: { title: 'Fixture Alder, Ward 3', countLabel: '1 of 6 offices' },
  offices: OFFICES,
  status: 'ready',
  emptyText: 'No offices here yet.',
  caution: 'Confirm with your election office.',
  onSwipePlace: nothing,
  onHoverOffice: nothing,
  onCoveredHeightChange: nothing,
  closeLabel: 'Whole map',
  onClose: nothing,
} as const satisfies Omit<MapSheetProps, 'testID'>;

export const STATES = {
  half: { ...SHARED, testID: 'gallery.map-sheet-half' },
  peek: { ...SHARED, initialDetent: 'peek', testID: 'gallery.map-sheet-peek' },
  full: { ...SHARED, initialDetent: 'full', testID: 'gallery.map-sheet-full' },
  // "My issues": four rows carry their lead issue's tile, named for a screen reader.
  myIssues: {
    ...SHARED,
    offices: [
      { ...COUNCIL, issueId: 'wages-workers', issueName: 'Wages' },
      { ...TREASURER, issueId: 'property-taxes', issueName: 'Property taxes' },
      { ...WATER, issueId: 'water-land', issueName: 'Water and land' },
      CLERK,
      { ...SCHOOLS, issueId: 'schools', issueName: 'Schools' },
      FIRE,
    ],
    testID: 'gallery.map-sheet-my-issues',
  },
  loading: { ...SHARED, offices: [], status: 'loading', testID: 'gallery.map-sheet-loading' },
  placeLoading: {
    ...SHARED,
    place: null,
    offices: [],
    status: 'loading',
    testID: 'gallery.map-sheet-place-loading',
  },
  empty: {
    ...SHARED,
    place: { title: 'Fixture Alder, Ward 3', countLabel: '0 offices' },
    offices: [],
    status: 'empty',
    testID: 'gallery.map-sheet-empty',
  },
  // The first page of the list: the rest is one press away.
  more: {
    ...SHARED,
    more: { label: 'Show more', shown: '6 of 41', busy: false, onPress: nothing },
    testID: 'gallery.map-sheet-more',
  },
  // The page that was asked for did not come: the rows stay, and the same button asks again.
  moreFailed: {
    ...SHARED,
    more: {
      label: 'Try again',
      shown: '6 of 41',
      failed: "The next offices didn't load.",
      busy: false,
      onPress: nothing,
    },
    testID: 'gallery.map-sheet-more-failed',
  },
  zoomIn: {
    ...SHARED,
    place: { title: 'Fixture Wren County', countLabel: '0 offices' },
    offices: [],
    status: 'empty',
    emptyText: 'Zoom in to see offices.',
    testID: 'gallery.map-sheet-zoom-in',
  },
  // A 60-character office and a 70-character place: the title wraps, the heading stops at two lines.
  longTitles: {
    ...SHARED,
    place: {
      title: 'Fixture Upper Pike Landing Regional Water Reclamation District, Zone 3',
      countLabel: '2 of 12 offices',
    },
    offices: [
      {
        ...WATER,
        title: 'Fixture Regional Water Reclamation District Board, Section 4',
        issueId: 'water-land',
        issueName: 'Water and land',
        deadline: { flagLabel: '5 days to file', text: 'Closes Fri, Nov 20' },
      },
      TREASURER,
    ],
    testID: 'gallery.map-sheet-long-titles',
  },
  // Rows with a last general on record: one more line under the row line.
  wonBy: {
    ...SHARED,
    offices: [
      { ...COUNCIL, win: 'Won by 12.8 points (530 votes) in 2024.' },
      { ...TREASURER, win: 'Won by 10.4 points (5,400 votes) in 2024.' },
      WATER,
      CLERK,
      SCHOOLS,
      FIRE,
    ],
    testID: 'gallery.map-sheet-won-by',
  },
  // Nobody ran against the winner; the fourth row has no closing line under the sentence.
  unopposed: {
    ...SHARED,
    offices: [
      { ...COUNCIL, win: 'The winner ran unopposed in 2024.' },
      TREASURER,
      WATER,
      { ...CLERK, win: 'The winner ran unopposed in 2022.' },
      SCHOOLS,
      FIRE,
    ],
    testID: 'gallery.map-sheet-unopposed',
  },
  // A count that is not certified yet says so in the sentence, which wraps and is never cut.
  wonByUnofficial: {
    ...SHARED,
    offices: [
      { ...COUNCIL, win: 'Won by 12.8 points (530 votes) in 2024, unofficial.' },
      TREASURER,
      WATER,
      CLERK,
      SCHOOLS,
      FIRE,
    ],
    testID: 'gallery.map-sheet-won-by-unofficial',
  },
  // Rows with a win line: what winning took and takes, and a holder's money as the API sends it (D-948).
  win: {
    ...SHARED,
    offices: [
      {
        ...COUNCIL,
        win: 'Won by 530 votes in 2024 · 38.2% turnout · About 640 votes to win · $25 fee',
      },
      {
        ...TREASURER,
        win: 'Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000)',
      },
      WATER,
      CLERK,
      SCHOOLS,
      FIRE,
    ],
    testID: 'gallery.map-sheet-win',
  },
  // A row whose pay is known only as its maximum leads the list.
  payUpTo: {
    ...SHARED,
    offices: [DISTRICT_2, COUNCIL, TREASURER, WATER, CLERK, SCHOOLS],
    testID: 'gallery.map-sheet-pay-up-to',
  },
  // The President's row leads the list.
  president: {
    ...SHARED,
    offices: [PRESIDENT, COUNCIL, TREASURER, WATER, CLERK, SCHOOLS],
    testID: 'gallery.map-sheet-president',
  },
  // One district's offices, each with the mark of its level of government.
  levels: {
    ...SHARED,
    offices: [
      { ...COUNCIL, level: { id: 'local', label: 'Local' } },
      { ...TREASURER, level: { id: 'county', label: 'County' } },
      { ...WATER, level: { id: 'special', label: 'Special' } },
      { ...CLERK, level: { id: 'county', label: 'County' } },
      { ...SCHOOLS, level: { id: 'local', label: 'Local' } },
      { ...PRESIDENT, level: { id: 'federal', label: 'Federal' } },
    ],
    testID: 'gallery.map-sheet-levels',
  },
  // The place's counts could not be read: the sentence and the way to try again.
  byLevelFailed: {
    ...SHARED,
    place: { title: 'Fixture Wren County', countLabel: null },
    offices: [],
    groups: [],
    status: 'empty',
    emptyText: 'Something went wrong. Try again.',
    retry: { label: 'Try again', onPress: nothing },
    testID: 'gallery.map-sheet-by-level-failed',
  },
  // The place is named while its offices are counted.
  byLevelLoading: {
    ...SHARED,
    place: { title: 'Fixture Wren County', countLabel: null },
    offices: [],
    groups: [],
    status: 'loading',
    testID: 'gallery.map-sheet-by-level-loading',
  },
  // One level could not be read; the others stand. The level being read keeps room for its two rows.
  byLevelPartFailed: {
    ...SHARED,
    place: {
      title: 'Fixture Wren County',
      countLabel: '5 offices cover some or all of this place',
    },
    offices: [],
    groups: [
      {
        level: 'county',
        heading: 'County · 3 offices',
        open: true,
        onToggle: nothing,
        offices: [],
        loading: false,
        failed: {
          text: "These offices didn't load.",
          retry: { label: 'Try again', onPress: nothing },
        },
        more: null,
      },
      {
        level: 'federal',
        heading: 'Federal · 2 offices',
        open: true,
        onToggle: nothing,
        offices: [],
        loading: true,
        expected: 2,
        more: null,
      },
    ],
    testID: 'gallery.map-sheet-by-level-part-failed',
  },
  // A county's offices by level: its own level first, open on three rows of seven; one level
  // closed, one being read, and the rest open on the rows they have.
  byLevel: {
    ...SHARED,
    place: {
      title: 'Fixture Wren County',
      countLabel: '19 offices cover some or all of this place',
    },
    offices: [],
    groups: [
      {
        level: 'county',
        heading: 'County · 7 offices',
        open: true,
        onToggle: nothing,
        offices: [
          inPlace(TREASURER, 'Pays about $52,900 a year', 'closes Fri, Nov 27'),
          inPlace(CLERK, 'Pays $61,200 a year'),
          // The pay is not known: the line holds the date alone.
          inPlace(DISTRICT_2, '', 'Closes Fri, Nov 27'),
        ],
        loading: false,
        more: { label: 'Show all 7', onPress: nothing },
      },
      {
        level: 'local',
        heading: 'Local · 2 offices',
        open: true,
        onToggle: nothing,
        offices: [
          { ...COUNCIL, line: 'Fixture Alder, ZZ · Pays $18,400 a year' },
          // Neither the pay nor a date is known: the title stands alone.
          inPlace(SCHOOLS, ''),
        ],
        loading: false,
        more: null,
      },
      {
        level: 'special',
        heading: 'Special · 2 offices',
        open: true,
        onToggle: nothing,
        offices: [
          inPlace(WATER, 'Unpaid · Placed approximately', 'closes Fri, Jan 8, 2027'),
          inPlace(FIRE, 'Placed approximately'),
        ],
        loading: false,
        more: null,
      },
      {
        level: 'state',
        heading: 'State · 6 offices',
        open: true,
        onToggle: nothing,
        offices: [],
        loading: true,
        more: null,
      },
      {
        level: 'federal',
        heading: 'Federal · 2 offices',
        open: false,
        onToggle: nothing,
        offices: [],
        loading: false,
        more: null,
      },
    ],
    focusHeading: false,
    testID: 'gallery.map-sheet-by-level',
  },
  // The filters leave the place no office.
  byLevelEmpty: {
    ...SHARED,
    place: {
      title: 'Fixture Wren County',
      countLabel: '0 offices cover some or all of this place',
    },
    offices: [],
    groups: [],
    status: 'empty',
    emptyText: 'No offices here match your filters.',
    testID: 'gallery.map-sheet-by-level-empty',
  },
} as const satisfies Readonly<Record<string, MapSheetProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

const WELL: ColorToken = 'well';

/** Every specimen stands on the well, which stands in for the map under the sheet. */
export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {
  half: WELL,
  peek: WELL,
  full: WELL,
  myIssues: WELL,
  loading: WELL,
  placeLoading: WELL,
  empty: WELL,
  more: WELL,
  moreFailed: WELL,
  zoomIn: WELL,
  longTitles: WELL,
  wonBy: WELL,
  unopposed: WELL,
  wonByUnofficial: WELL,
  win: WELL,
  payUpTo: WELL,
  president: WELL,
  levels: WELL,
  byLevelFailed: WELL,
  byLevelLoading: WELL,
  byLevelPartFailed: WELL,
  byLevel: WELL,
  byLevelEmpty: WELL,
};
