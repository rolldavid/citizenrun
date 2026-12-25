import type { ColorToken } from '@/ui/tokens';

import { FollowButton } from './follow-button';
import type { OfficeRowProps } from './office-row';
import type { InteractionPreviewState } from './pressable';

// Every place here is invented: place names start with "Fixture", and ZZ is no state.

/** The County Treasurer of Fixture Wren County, ZZ: pay and deadline known, nothing at the right but the chevron. */
const KNOWN = {
  illustration: 'county-treasurer',
  title: 'County Treasurer',
  line: 'Fixture Wren County, ZZ · pays $52,900 a year',
  win: null,
  deadline: 'closes Fri, Nov 27',
  flag: null,
  tag: null,
  action: null,
  href: '/office/fixture-county-treasurer',
} as const;

/** The same office as a run of the viewer's own: no tag, no action, and the run plan as where it leads. */
const RUNNING = { ...KNOWN, href: '/office/fixture-county-treasurer/run' } as const;

export const STATES = {
  known: { ...KNOWN, testID: 'gallery.office-row-known' },
  // Seven days or fewer left: the flag before the date.
  flagged: {
    ...KNOWN,
    deadline: 'closes Fri, Nov 20',
    flag: '5 days to file',
    testID: 'gallery.office-row-flagged',
  },
  // Nothing known is said in words, never a blank.
  unknown: {
    ...KNOWN,
    illustration: 'school-board',
    title: 'School Board',
    line: 'Fixture Alder, ZZ · pay not known yet',
    deadline: 'filing deadline not known yet',
    href: '/office/fixture-school-board',
    testID: 'gallery.office-row-unknown',
  },
  // A title of 70 characters: two lines at most.
  long: {
    ...KNOWN,
    illustration: 'water-district-board',
    title: 'Fixture Pike Landing Irrigation and Water Conservation District Seat 4',
    href: '/office/fixture-irrigation-district-seat-4',
    testID: 'gallery.office-row-long',
  },
  withTag: { ...KNOWN, tag: 'Running', testID: 'gallery.office-row-with-tag' },
  // The action is a target of its own beside the row's link.
  withAction: {
    ...KNOWN,
    action: (
      <FollowButton
        following={false}
        onToggle={() => undefined}
        size="sm"
        subject="County Treasurer"
        itemKey="fixture-office-1"
        testID="gallery.office-row-with-action-follow"
      />
    ),
    testID: 'gallery.office-row-with-action',
  },
  noDeadline: { ...KNOWN, deadline: null, testID: 'gallery.office-row-no-deadline' },
  // A run of the viewer's own: the line says who can see it, and the row opens its run plan.
  runningPrivate: {
    ...RUNNING,
    line: 'Only you can see this',
    deadline: 'closes Sat, Dec 5',
    testID: 'gallery.office-row-running-private',
  },
  // A public run with five days left: the flag before the date.
  runningPublic: {
    ...RUNNING,
    line: 'Public · listed as not verified',
    deadline: 'closes Fri, Nov 20',
    flag: '5 days to file',
    testID: 'gallery.office-row-running-public',
  },
  // Filing has closed and the office's page no longer lists the run.
  runningPublicUnlisted: {
    ...RUNNING,
    line: 'Public · no longer listed',
    deadline: 'closed Mon, Oct 26',
    testID: 'gallery.office-row-running-public-unlisted',
  },
  runningFiled: {
    ...RUNNING,
    line: 'Filed · verified',
    testID: 'gallery.office-row-running-filed',
  },
  // A title of 120 characters: two lines at most.
  runningLongTitle: {
    ...RUNNING,
    illustration: 'water-district-board',
    title:
      'Fixture Regional Water Quality Control and Groundwater Management District Board of Directors, Seat 4, Lower Basin Ridge',
    line: 'Only you can see this',
    href: '/office/fixture-water-quality-district-seat-4/run',
    testID: 'gallery.office-row-running-long-title',
  },
  // A last general on record: one more line under the row line.
  wonBy: {
    ...KNOWN,
    win: 'Won by 10.4 points (5,400 votes) in 2024.',
    testID: 'gallery.office-row-won-by',
  },
  unopposed: {
    ...KNOWN,
    win: 'The winner ran unopposed in 2024.',
    testID: 'gallery.office-row-unopposed',
  },
  // A count that is not certified yet says so in the sentence, which wraps and is never cut.
  wonByUnofficial: {
    ...KNOWN,
    win: 'Won by 10.4 points (5,400 votes) in 2024, unofficial.',
    testID: 'gallery.office-row-won-by-unofficial',
  },
  // The win line where the last result stood: what winning took and takes, in whole clauses.
  win: {
    ...KNOWN,
    win: 'Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win · File by Friday, November 27, 2026 · $50 fee · 0 signatures',
    testID: 'gallery.office-row-win',
  },
  // The holder's money beside the last result, as the API sends it (D-948).
  winMoney: {
    ...KNOWN,
    win: 'Unopposed in 2024 · Dana Okafor raised $152,000 (winners: about $98,000)',
    testID: 'gallery.office-row-win-money',
  },
  // The pay itself is not known: the line says the most the law allows, after "up to" (D-317).
  payUpTo: {
    ...KNOWN,
    illustration: 'city-council',
    title: 'County Council, District 2',
    line: 'Fixture Wren County, ZZ · pays up to $12,000 a year',
    href: '/office/fixture-county-council-district-2',
    testID: 'gallery.office-row-pay-up-to',
  },
  // Only the least the law allows is known: the line says so as the law's (D-1111).
  payAtLeast: {
    ...KNOWN,
    illustration: 'county-clerk',
    title: 'County Clerk',
    line: 'Fixture Wren County, ZZ · pay by law at least $30,000 a year',
    href: '/office/fixture-county-clerk',
    testID: 'gallery.office-row-pay-at-least',
  },
  // The President of an invented nation: the pay is known, and no filing date is.
  president: {
    ...KNOWN,
    illustration: 'us-president',
    title: 'President',
    line: 'Fixture Nation, US · pays $400,000 a year',
    deadline: 'filing deadline not known yet',
    href: '/office/fixture-president',
    testID: 'gallery.office-row-president',
  },
} as const satisfies Readonly<Record<string, OfficeRowProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
