import type {
  LandingHighlights,
  LandingStripItem,
  OfficeSummary,
  PersonSummary,
} from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import { fixturePost } from '@/lib/view-models/__fixtures__/social';

import { LANDING_OFFICES } from './__fixtures__/landing-offices';
import { buildLanding } from './landing.build';
import type { LandingViewModel, LandingZip } from './landing.types';

// SCR-landing's states. Every office and place here is invented: jurisdictions named Fixture ..., in
// state codes from ISO 3166's user-assigned range (ZZ, XA to XF), so none is a real state, place,
// office or official. Their figures are made up for the capture and are no one's real data.

const APP_STORE_URL = 'https://store.example.test/apple-app';
const PLAY_STORE_URL = 'https://store.example.test/google-app';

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

const IDLE_ZIP: LandingZip = {
  value: '',
  status: 'idle',
  onChange: noop,
  onSubmit: noop,
  onWholeCountry: noop,
};

function officeAt(index: number): OfficeSummary {
  const office = LANDING_OFFICES[index];
  if (office === undefined) throw new Error(`No office ${String(index)} in the sample`);
  return office;
}

/** A person who filed for an office of the sample. */
function filing(index: number, name: string, office: OfficeSummary): LandingStripItem {
  const id = (kind: number): string =>
    `01890000-0000-7000-8000-0000000019${String(kind)}${String(index)}`;
  const partyLabel: PersonSummary['partyLabel'] = {
    kind: 'unknown',
    key: null,
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  };
  return {
    kind: 'candidate',
    office,
    candidacy: {
      id: id(1),
      person: {
        id: id(2),
        slug: name.toLowerCase().replaceAll(' ', '-'),
        name,
        party: null,
        partyLabel,
        photo: null,
        photoCredit: null,
        claimed: false,
        rosterOnly: false,
        retiredAt: null,
        viewer: { following: false },
      },
      office: {
        id: office.id,
        slug: office.slug,
        title: office.title,
        state: office.state,
        jurisdictionName: office.jurisdiction.name,
        retiredAt: null,
      },
      electionId: id(3),
      electionDate: '2027-04-06',
      electionKind: 'general',
      electionParty: null,
      party: null,
      partyLabel,
      status: 'filed',
      statusHistory: [{ status: 'filed', on: '2026-11-20', sourceUrl: null }],
      filedOn: '2026-11-20',
      sourceUrl: null,
      campaignLinks: [],
    },
  };
}

/** The featured office with every part of its sentence known. */
const FEATURED: OfficeSummary = {
  ...officeAt(5),
  hoursPerWeek: 20,
  impact: 86,
  impactMode: 'single_issue',
  impactIssueId: 'property-taxes',
  votesToWin: 2100,
  votesEstimated: true,
};
const ROW: readonly OfficeSummary[] = LANDING_OFFICES.filter(
  (office) => office.payAnnualCents !== null && office.id !== FEATURED.id,
).slice(0, 5);
const SAMPLE: readonly OfficeSummary[] = [FEATURED, ...ROW];

/** Five people who filed and one post, as the server would send them. */
export const LANDING_STRIP: readonly LandingStripItem[] = [
  filing(1, 'Dana Fixture', officeAt(1)),
  filing(2, 'Luis Fixture', officeAt(2)),
  { kind: 'post', post: fixturePost() },
  filing(3, 'Renee Fixture', officeAt(3)),
  filing(4, 'Tasha Fixture', officeAt(7)),
  filing(5, 'Omar Fixture', officeAt(9)),
];

function landing(
  overrides: {
    next?: string | null;
    offices?: readonly OfficeSummary[] | null;
    strip?: readonly LandingStripItem[];
    pending?: boolean;
    signedIn?: boolean;
    zip?: Partial<LandingZip>;
  } = {},
): LandingViewModel {
  const offices = overrides.offices === undefined ? SAMPLE : overrides.offices;
  const pending = overrides.pending ?? false;
  const highlights: LandingHighlights | null = pending
    ? null
    : { offices: [], strip: [...(overrides.strip ?? LANDING_STRIP)] };
  return buildLanding({
    data: offices === null ? null : { offices },
    highlights,
    highlightsPending: pending,
    next: overrides.next ?? null,
    signedIn: overrides.signedIn ?? false,
    zip: { ...IDLE_ZIP, ...overrides.zip },
    publicPage: LANDING_CHROME,
    askForAccount: noop,
    subjectOf: {
      office: (office) => ({
        kind: 'office',
        title: office.title,
        detail: null,
        illustration: null,
      }),
      candidate: ({ candidacy }) => ({
        kind: 'person',
        title: candidacy.person.name,
        detail: null,
        image: null,
      }),
    },
  });
}

/** The featured office, the row, two people and four pictures. */
export const landingSample: LandingViewModel = landing();

/** The page was reached inside the app and its offices are on their way. */
export const landingLoading: LandingViewModel = landing({ offices: null, pending: true });

/** No office and nobody running: the words, the ZIP field, how the numbers are made. */
export const landingNoSample: LandingViewModel = landing({ offices: null, strip: [] });

/** Two offices only: the featured one, and no row. */
export const landingThin: LandingViewModel = landing({
  offices: SAMPLE.slice(0, 2),
  strip: LANDING_STRIP.slice(0, 1),
});

/** Someone with an account: one way in, to it. */
export const landingSignedIn: LandingViewModel = landing({ signedIn: true });

export const landingZipInvalid: LandingViewModel = landing({
  zip: { value: '005', status: 'invalid' },
});
export const landingZipLooking: LandingViewModel = landing({
  zip: { value: '00501', status: 'looking' },
});
export const landingZipFailed: LandingViewModel = landing({
  zip: { value: '00501', status: 'failed' },
});

/** Reached as `/?next=/explore`: both ways in carry it. */
export const landingNext: LandingViewModel = landing({ next: '/explore' });

/** An office's facts when no source gives any of them. */
const UNKNOWN_FACTS = {
  completeness: null,
  partisan: null,
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
  paySort: { cents: null, basis: null },
  hoursPerWeek: null,
  fitsDayJob: null,
  fullTime: null,
  filingFeeCents: null,
  ease: null,
  easeConfidence: null,
  impact: null,
  opportunity: null,
  overall: null,
  nextElection: null,
  filingDeadline: null,
  filingStatus: 'dates_not_known',
  headlineIssueId: null,
  issues: [],
  lastResult: null,
  fieldMeta: {},
} satisfies Partial<OfficeSummary>;

/** Offices with no pay, votes or deadline known. */
export const landingAllUnknown: LandingViewModel = landing({
  offices: LANDING_OFFICES.slice(0, 4).map((office) => ({ ...office, ...UNKNOWN_FACTS })),
});

/** A figure at its longest where the office has one; a value not known stays not known. */
function longFigure(value: number | null, long: number): number | null {
  return value === null ? null : long;
}

/** The office with every name and figure a card draws of it at its longest. */
function longOffice(office: OfficeSummary): OfficeSummary {
  return {
    ...office,
    title: LONG_TEXT.officeTitle,
    jurisdiction: { ...office.jurisdiction, name: LONG_TEXT.placeName },
    district: { ...office.district, name: LONG_TEXT.placeName },
    payAnnualCents: longFigure(office.payAnnualCents, LONG_NUMBERS.moneyCents),
    payAmountCents: longFigure(office.payAmountCents, LONG_NUMBERS.moneyCents),
    payMaxCents: longFigure(office.payMaxCents, LONG_NUMBERS.moneyCents),
    payMaxAnnualCents: longFigure(office.payMaxAnnualCents, LONG_NUMBERS.moneyCents),
    paySort: {
      ...office.paySort,
      cents: longFigure(office.paySort.cents, LONG_NUMBERS.moneyCents),
    },
    filingFeeCents: longFigure(office.filingFeeCents, LONG_NUMBERS.moneyCents),
    costToRunCents: longFigure(office.costToRunCents, LONG_NUMBERS.moneyCents),
    votesToWin: longFigure(office.votesToWin, LONG_NUMBERS.votes),
    votesLow: longFigure(office.votesLow, LONG_NUMBERS.votes),
    votesHigh: longFigure(office.votesHigh, LONG_NUMBERS.votes),
  };
}

/** landingSample with every name and figure at its longest. */
export const landingLongText: LandingViewModel = landing({
  offices: SAMPLE.map(longOffice),
});

/** The same content as landingSample, a distinct object: the fixture registry draws it with the fonts not ready. */
export const landingFontsPending: LandingViewModel = { ...landingSample };
