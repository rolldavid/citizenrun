import { AVATAR_PHOTO_FIXTURE } from './avatar-photo';
import { FIXTURE_LONG_NAME } from './feed-items';
import { fixtureT } from './fixture-canvas';

// What the fixtures of the feed's chrome and of the right column's modules show. Dana Okafor,
// Luis Marrero, Tasha Whitfield and Renee Castillo are invented people of the reference mockups,
// and Alder and Wren County are invented places. The module titles, the end line, the pill's
// label and the get-the-app line are the English a screen passes; each reason is one of the
// public reasons a suggestion carries.

export const FIXTURE_CHROME_STRINGS = {
  people: 'People in your races',
  mixed: 'Suggested follows',
  deadlines: 'Deadlines near you',
  newPosts: 'New posts',
  caughtUp: 'You are caught up',
  getApp: 'Get deadline alerts on your phone.',
  getAppLong:
    'Get deadline alerts on your phone, and keep every office you follow and every filing date with you wherever you are.',
  getAppButton: 'Get the app',
} as const;

/** The one caution sentence of the app, as a screen passes it to the ledger. */
export const FIXTURE_CAUTION: string = fixtureT()('common:confirmBeforeFiling');

type Suggested = {
  kind: 'user' | 'person' | 'office';
  id: string;
  image: { key: string; url: string } | null;
  illustration: string | null;
  name: string | null;
  handle: string | null;
  line: string;
  href: string;
  following: boolean;
  canFollow?: boolean;
};

export const FIXTURE_SUGGESTED_DANA: Suggested = {
  kind: 'person',
  id: 'fixture-dana',
  image: AVATAR_PHOTO_FIXTURE,
  illustration: null,
  name: 'Dana Okafor',
  handle: null,
  line: 'Candidate for an office near you',
  href: '/c/test-dana-okafor',
  following: false,
};

export const FIXTURE_SUGGESTED_LUIS: Suggested = {
  kind: 'person',
  id: 'fixture-luis',
  image: AVATAR_PHOTO_FIXTURE,
  illustration: null,
  name: 'Luis Marrero',
  handle: null,
  line: 'Candidate for an office on your issues',
  href: '/c/test-luis-marrero',
  following: false,
};

export const FIXTURE_SUGGESTED_TASHA: Suggested = {
  kind: 'user',
  id: 'fixture-tasha',
  image: null,
  illustration: null,
  name: 'Tasha Whitfield',
  handle: 'test_tasha',
  line: 'Followed by people you follow',
  href: '/u/test_tasha',
  following: false,
};

export const FIXTURE_SUGGESTED_RENEE: Suggested = {
  kind: 'user',
  id: 'fixture-renee',
  image: null,
  illustration: null,
  name: 'Renee Castillo',
  handle: 'test_renee',
  line: 'Posts about offices near you',
  href: '/u/test_renee',
  following: false,
};

/** An account with a handle and no name: the row shows the handle. */
export const FIXTURE_SUGGESTED_ANN: Suggested = {
  kind: 'user',
  id: 'fixture-ann',
  image: null,
  illustration: null,
  name: null,
  handle: 'test_ann',
  line: "Says they're running for an office near you",
  href: '/u/test_ann',
  following: false,
};

export const FIXTURE_SUGGESTED_OFFICE: Suggested = {
  kind: 'office',
  id: 'fixture-county-treasurer',
  image: null,
  illustration: 'county-treasurer',
  name: 'County Treasurer, Wren County',
  handle: null,
  line: 'Like offices you follow or bookmark',
  href: '/office/fixture-county-treasurer',
  following: false,
};

/** A name of 60 characters and a reason too long for one line: both wrap and neither is cut. */
export const FIXTURE_SUGGESTED_LONG: Suggested = {
  kind: 'user',
  id: 'fixture-long',
  image: null,
  illustration: null,
  name: FIXTURE_LONG_NAME,
  handle: 'test_riverbend',
  line: 'Posts about offices near you, and is followed by people you follow in Wren County',
  href: '/u/test_riverbend',
  following: false,
};

type Deadline = {
  id: string;
  daysLeft: number;
  unit: string;
  office: string;
  line: string;
  href: string;
};

/** Six offices whose filing closes, nearest first; the ledger draws five at most. */
export const FIXTURE_DEADLINES: readonly Deadline[] = [
  {
    id: 'fixture-city-council-ward-3',
    daysLeft: 5,
    unit: 'days',
    office: 'City Council Ward 3',
    line: 'Alder · closes Fri, Nov 20',
    href: '/office/fixture-city-council-ward-3',
  },
  {
    id: 'fixture-county-treasurer',
    daysLeft: 12,
    unit: 'days',
    office: 'County Treasurer',
    line: 'Wren County · closes Fri, Nov 27',
    href: '/office/fixture-county-treasurer',
  },
  {
    id: 'fixture-school-board',
    daysLeft: 26,
    unit: 'days',
    office: 'School Board Seat 4',
    line: 'Alder Schools · closes Fri, Dec 11',
    href: '/office/fixture-school-board',
  },
  {
    id: 'fixture-county-assessor',
    daysLeft: 33,
    unit: 'days',
    office: 'County Assessor',
    line: 'Wren County · closes Fri, Dec 18',
    href: '/office/fixture-county-assessor',
  },
  {
    id: 'fixture-library-board',
    daysLeft: 54,
    unit: 'days',
    office: 'Library Board Seat 1',
    line: 'Alder · closes Fri, Jan 8, 2027',
    href: '/office/fixture-library-board',
  },
  {
    id: 'fixture-water-board',
    daysLeft: 124,
    unit: 'days',
    office: 'Water Board Seat 2',
    line: 'Wren County · closes Fri, Mar 19, 2027',
    href: '/office/fixture-water-board',
  },
];
