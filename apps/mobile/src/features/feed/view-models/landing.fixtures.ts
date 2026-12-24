import type { LandingHighlights, LandingStripItem, OfficeSummary } from '@citizenrun/shared';

import type { PublicPageChrome } from '@/features/nudges';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';

import { LANDING_OFFICES } from './__fixtures__/landing-offices';
import { LANDING_STRIP, officeAt } from './__fixtures__/landing-strip';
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
).slice(0, 3); // E-EXP-07 answers four offices at most
const SAMPLE: readonly OfficeSummary[] = [FEATURED, ...ROW];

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
    methodLinks: true,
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
