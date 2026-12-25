// Iowa's party offices (D-318, D-950). Each political party's county central committee members and
// its delegates to the county convention are elected at the party's own precinct caucuses (Iowa Code
// § 43.4(1)), on a date the parties' state central committees set: no party office is on a public
// ballot and no paper for one is filed with an election officer. The part's one schedule therefore
// gives no contest in any year it serves, and its one track set gives no track; a caucus date is
// never turned into a deadline (D-318).
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const CODE = 'https://www.legis.iowa.gov/docs/code/';

/** The schedule of a party office elected at a precinct caucus: no public election. */
export const IA_PARTY_PRECINCT_CAUCUS = 'ia_party_precinct_caucus';
/** The schedule of a county party chair elected by the county central committee: no public election. */
export const IA_PARTY_COUNTY_CHAIR = 'ia_party_county_chair';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const IA_PARTY_NO_FILING = 'ia_party_no_filing';

/**
 * The first year the part serves: the first caucus year after § 43.4 took its present form
 * (2023 Acts, ch 165, § 2).
 */
export const FIRST_SERVED_YEAR = 2024;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** Committee members and county convention delegates are elected at the precinct caucuses. */
export const PRECINCT_CAUCUS: Basis = {
  citation: 'Iowa Code § 43.4(1)',
  sourceUrl: `${CODE}43.4.pdf`,
  quote:
    'Delegates to county conventions of political parties and party committee members shall be elected at precinct caucuses held not later than the fourth Monday in February of each even-numbered year.',
};

/** The parties, not the code, set the caucus date. */
export const CAUCUS_DATE: Basis = {
  citation: 'Iowa Code § 43.4(1)',
  sourceUrl: `${CODE}43.4.pdf`,
  quote:
    'The state central committees of the political parties shall set the date for their caucuses.',
};

/** Two county central committee members from each precinct. */
export const COMMITTEE_MEMBERS: Basis = {
  citation: 'Iowa Code § 43.99',
  sourceUrl: `${CODE}43.99.pdf`,
  quote:
    'Two members of the county central committee for each political party shall, at the precinct caucuses, be elected from each precinct.',
};

/** The persons the caucus elects are certified to the party's county central committee. */
export const CAUCUS_RESULTS: Basis = {
  citation: 'Iowa Code § 43.4(2)',
  sourceUrl: `${CODE}43.4.pdf`,
  quote:
    'There shall be selected among those present at a precinct caucus a chairperson and a secretary who shall within seven days certify to the county central committee the names of those elected as party committee members and delegates to the county convention.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`IA party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== IA_PARTY_PRECINCT_CAUCUS && office.schedule !== IA_PARTY_COUNTY_CHAIR) {
    throw new RangeError(`IA party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== IA_PARTY_NO_FILING) {
    throw new RangeError(`IA party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const iaPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [IA_PARTY_PRECINCT_CAUCUS, IA_PARTY_COUNTY_CHAIR],
  trackSets: [IA_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
