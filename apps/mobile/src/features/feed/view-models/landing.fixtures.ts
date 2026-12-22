import type { FieldMeta, JurisdictionKind, Level, OfficeSummary } from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import { fixtureWinLineNotKnown } from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';

import { buildLanding } from './landing.build';
import type { LandingViewModel } from './landing.types';

// SCR-landing's states. Every office and place here is invented: jurisdictions named Fixture ..., in
// state codes from ISO 3166's user-assigned range (ZZ, XA to XF), so none is a real state, place,
// office or official. Their figures are made up for the capture and are no one's real data.

const CHECKED_AT = '2026-11-09T12:00:00.000Z';
const APP_STORE_URL = 'https://store.example.test/apple-app';
const PLAY_STORE_URL = 'https://store.example.test/google-app';

/** An invented id in the landing fixtures' own range. */
function fid(number: number): string {
  return `01890000-0000-7000-8000-${String(700_000 + number).padStart(12, '0')}`;
}

function proof(sourceUrl: string, quote: string): FieldMeta {
  return {
    sourceUrl,
    quote,
    confidence: 'medium',
    checkedAt: CHECKED_AT,
    ruleCitation: null,
    asOf: CHECKED_AT.slice(0, 10),
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

/** One complete invented office: the County Clerk of Fixture Wren County, ZZ. Every key is present. */
export const LANDING_OFFICE_BASE: OfficeSummary = {
  id: fid(1),
  slug: 'zz-fixture-wren-county-county-clerk',
  title: 'County Clerk',
  officeTypeId: 'county-clerk',
  level: 'county',
  electorate: 'public',
  state: 'ZZ',
  jurisdiction: {
    id: fid(101),
    name: 'Fixture Wren County',
    kind: 'county',
    state: 'ZZ',
    website: 'https://example.test/fixture-wren-county',
    timezone: 'America/Chicago',
  },
  district: {
    id: fid(201),
    tileId: 1,
    name: 'Fixture Wren County',
    level: 'county',
    geometryQuality: 'exact',
  },
  outline: null,
  placeholder: false,
  completeness: 'complete',
  partisan: true,
  seats: 1,
  bodySize: null,
  seatsUpNext: null,
  payAnnualCents: 6120000,
  payKind: 'salary',
  payAmountCents: 6120000,
  payPeriod: 'year',
  payMaxCents: null,
  payMaxPeriod: null,
  payMaxAnnualCents: null,
  paySort: { cents: 6120000, basis: 'annual' },
  hoursPerWeek: 40,
  fitsDayJob: 'no',
  fullTime: true,
  signaturesRequired: null,
  filingFeeCents: 6120,
  costToRunCents: null,
  ease: 71,
  easeConfidence: 'medium',
  impact: 48,
  impactMode: 'personal',
  impactIssueId: null,
  opportunity: 63,
  overall: 61,
  votesToWin: null,
  votesLow: null,
  votesHigh: null,
  votesEstimated: null,
  nextElection: {
    id: fid(301),
    electionDate: '2027-04-06',
    kind: 'general',
    party: null,
  },
  filingDeadline: { date: '2027-01-15', time: null, timezone: 'America/Chicago' },
  filingStatus: 'open',
  headlineIssueId: 'voting-access',
  issues: [{ issueId: 'voting-access', relevance: 3 }],
  featuredOfficeholder: null,
  featuredHolderSince: null,
  featuredHolderTermEnd: null,
  featuredHolderParty: null,
  openSeat: null,
  lastResult: null,
  electoral: null,
  winLine: fixtureWinLineNotKnown,
  fieldMeta: {
    payAnnualCents: proof(
      'https://example.test/fixture-wren-county/budget',
      'The county clerk is paid $61,200 a year.',
    ),
    filingDeadline: proof(
      'https://example.test/fixture-wren-county/elections',
      'Filing closes on January 15.',
    ),
  },
  retiredAt: null,
  viewer: { following: false, bookmarked: false, running: false, declarationId: null },
};

type OfficeSpec = {
  n: number;
  slugTail: string;
  title: string;
  officeTypeId: string;
  level: Level;
  state: string;
  place: string;
  placeKind: JurisdictionKind;
  timezone: string;
  /** Yearly pay in cents, or null for pay not known. */
  pay: number | null;
  ease: number | null;
  easeConfidence: OfficeSummary['easeConfidence'];
  impact: number | null;
  issueId: string;
  partisan: boolean;
  seats: number;
  /** The filing deadline, or null when its date is not known. */
  closes: string | null;
};

function placeSlug(place: string): string {
  return place.toLowerCase().replaceAll(' ', '-');
}

function landingOffice(spec: OfficeSpec): OfficeSummary {
  const placePath = `https://example.test/${placeSlug(spec.place)}`;
  const payKnown = spec.pay !== null;
  return {
    ...LANDING_OFFICE_BASE,
    id: fid(spec.n),
    slug: `${spec.state.toLowerCase()}-${placeSlug(spec.place)}-${spec.slugTail}`,
    title: spec.title,
    officeTypeId: spec.officeTypeId,
    level: spec.level,
    state: spec.state,
    partisan: spec.partisan,
    seats: spec.seats,
    jurisdiction: {
      id: fid(100 + spec.n),
      name: spec.place,
      kind: spec.placeKind,
      state: spec.state,
      website: placePath,
      timezone: spec.timezone,
    },
    district: {
      id: fid(200 + spec.n),
      tileId: spec.n,
      name: spec.place,
      level: spec.level,
      geometryQuality: 'exact',
    },
    payAnnualCents: spec.pay,
    payKind: payKnown ? 'salary' : null,
    payAmountCents: spec.pay,
    payPeriod: payKnown ? 'year' : null,
    paySort: { cents: spec.pay, basis: payKnown ? 'annual' : null },
    hoursPerWeek: null,
    fitsDayJob: null,
    fullTime: null,
    filingFeeCents: null,
    ease: spec.ease,
    easeConfidence: spec.easeConfidence,
    impact: spec.impact,
    opportunity: null,
    overall: null,
    nextElection: {
      id: fid(300 + spec.n),
      electionDate: '2027-04-06',
      kind: 'general',
      party: null,
    },
    filingDeadline:
      spec.closes === null ? null : { date: spec.closes, time: null, timezone: spec.timezone },
    filingStatus: spec.closes === null ? 'dates_not_known' : 'open',
    headlineIssueId: spec.issueId,
    issues: [{ issueId: spec.issueId, relevance: 3 }],
    fieldMeta: {
      ...(spec.pay === null
        ? {}
        : {
            payAnnualCents: proof(`${placePath}/budget`, `The ${spec.title} is paid each year.`),
          }),
      ...(spec.closes === null
        ? {}
        : { filingDeadline: proof(`${placePath}/elections`, 'Filing closes on the date shown.') }),
    },
  };
}

const SPECS: readonly OfficeSpec[] = [
  {
    n: 2,
    slugTail: 'city-council',
    title: 'City Council Member',
    officeTypeId: 'city-council',
    level: 'local',
    state: 'XA',
    place: 'Fixture Alder',
    placeKind: 'city',
    timezone: 'America/Denver',
    pay: 1800000,
    ease: 66,
    easeConfidence: 'high',
    impact: 72,
    issueId: 'rent-housing',
    partisan: false,
    seats: 7,
    closes: '2027-01-29',
  },
  {
    n: 3,
    slugTail: 'state-house',
    title: 'State Representative',
    officeTypeId: 'state-house',
    level: 'state',
    state: 'XB',
    place: 'Fixture Larch',
    placeKind: 'state',
    timezone: 'America/New_York',
    pay: 4500000,
    ease: 38,
    easeConfidence: 'medium',
    impact: 81,
    issueId: 'healthcare',
    partisan: true,
    seats: 1,
    closes: '2027-02-12',
  },
  {
    n: 4,
    slugTail: 'water-district-board',
    title: 'Water District Director',
    officeTypeId: 'water-district-board',
    level: 'special',
    state: 'ZZ',
    place: 'Fixture Wren Valley Water District',
    placeKind: 'special_district',
    timezone: 'America/Chicago',
    pay: 360000,
    // The capture's low-confidence ease: drawn in its "about" form.
    ease: 84,
    easeConfidence: 'low',
    impact: 55,
    issueId: 'water-land',
    partisan: false,
    seats: 5,
    closes: '2027-01-15',
  },
  {
    n: 5,
    slugTail: 'school-board',
    title: 'School Board Member',
    officeTypeId: 'school-board',
    level: 'local',
    state: 'XC',
    place: 'Fixture Hazel School District',
    placeKind: 'school_district',
    timezone: 'America/Los_Angeles',
    pay: null,
    ease: 74,
    easeConfidence: 'medium',
    impact: 68,
    issueId: 'schools',
    partisan: false,
    seats: 5,
    closes: '2027-02-05',
  },
  {
    n: 6,
    slugTail: 'county-treasurer',
    title: 'County Treasurer',
    officeTypeId: 'county-treasurer',
    level: 'county',
    state: 'XD',
    place: 'Fixture Rowan County',
    placeKind: 'county',
    timezone: 'America/New_York',
    pay: 5290000,
    ease: 69,
    easeConfidence: 'high',
    impact: 41,
    issueId: 'property-taxes',
    partisan: true,
    seats: 1,
    closes: '2027-02-19',
  },
  {
    n: 7,
    slugTail: 'soil-water-conservation-board',
    title: 'Conservation District Supervisor',
    officeTypeId: 'soil-water-conservation-board',
    level: 'special',
    state: 'XE',
    place: 'Fixture Birch Conservation District',
    placeKind: 'special_district',
    timezone: 'America/Chicago',
    pay: null,
    ease: 88,
    easeConfidence: 'medium',
    impact: 37,
    issueId: 'water-land',
    partisan: false,
    seats: 5,
    closes: null,
  },
  {
    n: 8,
    slugTail: 'mayor',
    title: 'Mayor',
    officeTypeId: 'mayor',
    level: 'local',
    state: 'XF',
    place: 'Fixture Elm Springs',
    placeKind: 'city',
    timezone: 'America/Denver',
    pay: 2400000,
    ease: 52,
    easeConfidence: 'medium',
    impact: 77,
    issueId: 'transit',
    partisan: false,
    seats: 1,
    closes: '2027-01-22',
  },
  {
    n: 9,
    slugTail: 'county-assessor',
    title: 'County Assessor',
    officeTypeId: 'county-assessor',
    level: 'county',
    state: 'XA',
    place: 'Fixture Cedar County',
    placeKind: 'county',
    timezone: 'America/Denver',
    pay: null,
    ease: 63,
    easeConfidence: 'medium',
    impact: 44,
    issueId: 'property-taxes',
    partisan: true,
    seats: 1,
    closes: '2027-03-05',
  },
  {
    n: 10,
    slugTail: 'township-board',
    title: 'Township Trustee',
    officeTypeId: 'township-board',
    level: 'local',
    state: 'XB',
    place: 'Fixture Aspen Township',
    placeKind: 'township',
    timezone: 'America/New_York',
    pay: 600000,
    ease: 79,
    easeConfidence: 'high',
    impact: 33,
    issueId: 'public-money',
    partisan: true,
    seats: 3,
    closes: '2027-02-12',
  },
  {
    n: 11,
    slugTail: 'fire-district-board',
    title: 'Fire District Commissioner',
    officeTypeId: 'fire-district-board',
    level: 'special',
    state: 'XC',
    place: 'Fixture Hazel Fire District',
    placeKind: 'special_district',
    timezone: 'America/Los_Angeles',
    pay: 240000,
    ease: 81,
    easeConfidence: 'medium',
    impact: 29,
    issueId: 'public-money',
    partisan: false,
    seats: 5,
    closes: '2027-02-05',
  },
  {
    n: 12,
    slugTail: 'state-senate',
    title: 'State Senator',
    officeTypeId: 'state-senate',
    level: 'state',
    state: 'XE',
    place: 'Fixture Maple',
    placeKind: 'state',
    timezone: 'America/Chicago',
    pay: 3800000,
    ease: 31,
    easeConfidence: 'medium',
    impact: 85,
    issueId: 'utility-bills',
    partisan: true,
    seats: 1,
    closes: '2027-03-12',
  },
];

/** The twelve invented offices of the sample, in the order the server would send them. */
export const LANDING_OFFICES: readonly OfficeSummary[] = [
  LANDING_OFFICE_BASE,
  ...SPECS.map(landingOffice),
];

const LANDING_CHROME: PublicPageChrome = {
  signUpHref: '/sign-in',
  onOpenInApp: noop,
  onReady: noop,
  qr: {
    open: false,
    matrix: null,
    appStoreUrl: APP_STORE_URL,
    playStoreUrl: PLAY_STORE_URL,
    onOpenStore: noop,
    onClose: noop,
  },
};

const NO_STORE_CHROME: PublicPageChrome = {
  ...LANDING_CHROME,
  qr: { ...LANDING_CHROME.qr, appStoreUrl: null, playStoreUrl: null },
};

function landing(
  overrides: {
    next?: string | null;
    stores?: boolean;
    offices?: readonly OfficeSummary[] | null;
  } = {},
): LandingViewModel {
  const stores = overrides.stores ?? true;
  const offices = overrides.offices === undefined ? LANDING_OFFICES : overrides.offices;
  return buildLanding({
    data: offices === null ? null : { offices },
    next: overrides.next ?? null,
    appStoreUrl: stores ? APP_STORE_URL : null,
    playStoreUrl: stores ? PLAY_STORE_URL : null,
    publicPage: stores ? LANDING_CHROME : NO_STORE_CHROME,
    navigate: noop,
    openStore: noop,
  });
}

/** The header and twelve cards. */
export const landingSample: LandingViewModel = landing();

/** The page carried no sample: the header without the section header, and no cards. */
export const landingNoSample: LandingViewModel = landing({ offices: null });

/** Both store URLs unset: C-StoreBadges draws nothing. */
export const landingNoStores: LandingViewModel = landing({ stores: false });

/** Reached as `/?next=/explore`: both sign-up links carry it. */
export const landingNext: LandingViewModel = landing({ next: '/explore' });

/** The same content as landingSample, a distinct object: the fixture registry draws it with the fonts not ready. */
export const landingFontsPending: LandingViewModel = { ...landingSample };
