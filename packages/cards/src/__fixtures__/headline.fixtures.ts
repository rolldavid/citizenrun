import type { CandidacyView, OfficeSummary, OfficeType, PersonSummary } from '@citizenrun/shared';
import type {
  IssueSpotlightData,
  NationwideStoryData,
  NewFilingData,
  PaidOfficesData,
} from '../model/card-data.ts';
import { FIXTURE_OFFICE } from './office.fixtures.ts';

// CARD-tests: the fixtures of the headline canvas. Every place, person, office and filing here is
// invented: names start with "Fixture", ZZ and the two-letter codes of the story are no states, and
// every link is on a reserved test host.

/** One more invented office: the fixture office under another id, with some of its fields replaced. */
function office(number: number, overrides: Partial<OfficeSummary>): OfficeSummary {
  return {
    ...FIXTURE_OFFICE,
    id: `fixture-office-${String(number)}`,
    slug: `fixture-office-${String(number)}`,
    ...overrides,
  };
}

const DATA_CENTERS: Pick<OfficeSummary, 'headlineIssueId' | 'issues'> = {
  headlineIssueId: 'data-centers-ai',
  issues: [{ issueId: 'data-centers-ai', relevance: 3 }],
};

/** Five offices that decide data center deals, in the viewer's own districts. */
const SPOTLIGHT_OFFICES: OfficeSummary[] = [
  office(11, { ...DATA_CENTERS, title: 'County Commissioner, District 2', officeTypeId: 'county-commission' }),
  office(12, { ...DATA_CENTERS, title: 'City Council, Ward 3', officeTypeId: 'city-council', level: 'local' }),
  office(13, {
    ...DATA_CENTERS,
    title: 'Public Utility District Commissioner',
    officeTypeId: 'public-power-board',
    level: 'special',
  }),
  office(14, {
    ...DATA_CENTERS,
    title: 'Water District Board Member',
    officeTypeId: 'water-district-board',
    level: 'special',
  }),
  office(15, { ...DATA_CENTERS, title: 'County Assessor', officeTypeId: 'county-assessor' }),
];

/** Four offices of the viewer's state that pay $40,000 a year or more. */
const PAID_OFFICES: OfficeSummary[] = [
  office(21, { title: 'County Sheriff', officeTypeId: 'sheriff', payAnnualCents: 9800000, payAmountCents: 9800000 }),
  office(22, { title: 'County Clerk', officeTypeId: 'county-clerk', payAnnualCents: 7400000, payAmountCents: 7400000 }),
  office(23, { title: 'County Assessor', officeTypeId: 'county-assessor', payAnnualCents: 6100000, payAmountCents: 6100000 }),
  FIXTURE_OFFICE,
];

/** An invented person: the fixture office's holder under another id and name. */
function person(id: string, slug: string, name: string): PersonSummary {
  const holder = FIXTURE_OFFICE.featuredOfficeholder;
  if (holder === null) {
    throw new Error('The fixture office has a holder.');
  }
  return { ...holder, id, slug, name };
}

const FILER = person('fixture-person-3', 'fixture-luis-marrero', 'Fixture Luis Marrero');

/** The filer's candidacy for the fixture office: filed on November 9, with the filing office's own page as its source. */
function candidacyFor(filedOffice: OfficeSummary): CandidacyView {
  return {
    id: 'fixture-candidacy-1',
    person: FILER,
    office: {
      id: filedOffice.id,
      slug: filedOffice.slug,
      title: filedOffice.title,
      state: filedOffice.state,
      jurisdictionName: filedOffice.jurisdiction.name,
      retiredAt: null,
    },
    electionId: 'fixture-election-1',
    electionDate: '2027-04-06',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: FILER.partyLabel,
    status: 'filed',
    statusHistory: [
      { status: 'filed', on: '2026-11-09', dayKnown: true, sourceUrl: 'https://elections.fixture.test/filings' },
    ],
    filedOn: '2026-11-09',
    sourceUrl: 'https://elections.fixture.test/filings',
    campaignLinks: [],
  };
}

/** The fixture office under a title of sixty characters. */
const LONG_TITLE_OFFICE: OfficeSummary = office(31, {
  title: 'Fixture Regional Water and Sanitation District Board Members',
  officeTypeId: 'water-district-board',
  level: 'special',
});

const UTILITY_COMMISSION: OfficeType = {
  id: 'utility-commission',
  name: 'Fixture utility commission',
  level: 'state',
  illustration: 'utility-commission',
  electorate: 'public',
};

/** One utility regulator's seat in an invented state. */
function regulator(number: number, state: string): OfficeSummary {
  return office(number, {
    title: 'Public Utility Commissioner',
    officeTypeId: 'utility-commission',
    level: 'state',
    state,
    jurisdiction: { ...FIXTURE_OFFICE.jurisdiction, name: `Fixture State ${state}`, kind: 'state', state },
    headlineIssueId: 'utility-bills',
    issues: [{ issueId: 'utility-bills', relevance: 3 }],
  });
}

/** Eleven invented codes: none is a state. */
const STORY_STATES = ['ZA', 'ZB', 'ZC', 'ZD', 'ZE', 'ZF', 'ZG', 'ZH', 'ZI', 'ZJ', 'ZK'];

const STORY: NationwideStoryData = {
  officeType: UTILITY_COMMISSION,
  electionYear: 2026,
  states: STORY_STATES,
  offices: [regulator(41, 'ZA'), regulator(42, 'ZB'), regulator(43, 'ZC')],
  seatsUp: null,
  unfiledSeats: null,
};

/** The headline canvas: one fixture per card that uses it, and per state of the two that have more than one. */
export const HEADLINE_FIXTURES: Readonly<{
  spotlightTitle: IssueSpotlightData;
  paidTitle: PaidOfficesData;
  newFiling: NewFilingData;
  newFilingLongOffice: NewFilingData;
  story: NationwideStoryData;
  storySeatsUp: NationwideStoryData;
  storyWithFacts: NationwideStoryData;
  setLocation: null;
  confirmDistricts: null;
}> = {
  // Five offices near the viewer: the count, the sentence for one's own districts, the issue's tile, six pager marks.
  spotlightTitle: { issueId: 'data-centers-ai', scope: 'districts', offices: SPOTLIGHT_OFFICES },
  // Four offices of the state that pay $40,000 or more: the threshold, and the banknote on the brand's tile.
  paidTitle: { scope: 'state', thresholdCents: 4000000, offices: PAID_OFFICES },
  // A filing three days after it was made, the third for its election, with the deadline twelve days away.
  newFiling: { office: FIXTURE_OFFICE, candidacy: candidacyFor(FIXTURE_OFFICE), filedCount: 3 },
  // The same for an office with a sixty-character title: the statement at a smaller step.
  newFilingLongOffice: {
    office: LONG_TITLE_OFFICE,
    candidacy: candidacyFor(LONG_TITLE_OFFICE),
    filedCount: 3,
  },
  // Utility regulators in eleven states, with neither count known: the statement and one source line.
  story: STORY,
  // As the API sends it: the seats up alone, in one tile as wide as two.
  storySeatsUp: { ...STORY, seatsUp: 14 },
  // The same with both counts: the two fact tiles over the source line.
  storyWithFacts: { ...STORY, seatsUp: 14, unfiledSeats: 6 },
  // The two prompts take no data.
  setLocation: null,
  confirmDistricts: null,
};
