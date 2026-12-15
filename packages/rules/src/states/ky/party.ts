// Kentucky's party offices (D-318, D-950). A political party governs itself through its own
// constituted authority (KRS 118.015(1)); the code names each party's county executive committee
// only as a body that submits names for the county board of elections and the precinct election
// officers (KRS 117.035, 117.045(2)) and puts no party office on a primary or regular election
// ballot. No paper for a party office is filed with an election officer. The part's one schedule
// therefore gives no contest in any year it serves, and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const KRS = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';

/** The schedule of a county executive committee member chosen as the party determines. */
export const KY_PARTY_COUNTY_EXECUTIVE = 'ky_party_county_executive';
/** The track set of a party office whose members file no paper with an election officer. */
export const KY_PARTY_NO_FILING = 'ky_party_no_filing';

/** The first year the part serves, the first year of the state's holiday list (kyHolidays). */
export const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** A party is an organization of electors with its own constituted authority. */
export const PARTY_SELF_GOVERNED: Basis = {
  citation: 'KRS 118.015(1)',
  sourceUrl: `${KRS}56999`,
  quote:
    '"Political party" means an affiliation or organization of electors representing a political policy and having a constituted authority for its government and regulation',
};

/** Each party's county executive committee submits names for the county board of elections. */
export const COUNTY_COMMITTEE: Basis = {
  citation: 'KRS 117.035(2)(a)3.',
  sourceUrl: `${KRS}54634`,
  quote:
    'One (1) member shall be appointed from a list of five (5) names submitted by the county executive committee of each political party as defined in KRS 118.015.',
};

/** Where two committees of one party contend, the state central committee's chair recognizes one. */
export const CONTENDING_COMMITTEES: Basis = {
  citation: 'KRS 117.045(2)',
  sourceUrl: `${KRS}56441`,
  quote:
    'If there are two (2) or more contending executive committees of the same party in any county, the one recognized by the written certificate of the chair of the state central committee of the party shall be the one authorized to submit the lists.',
};

/** The primary nominates candidates for elective offices; it names no party office. */
export const PRIMARY_NOMINATES: Basis = {
  citation: 'KRS 118.105(1)',
  sourceUrl: `${KRS}53821`,
  quote:
    'every political party shall nominate all of its candidates for elective offices to be voted for at any regular election at a primary held as provided in this chapter',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`KY party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== KY_PARTY_COUNTY_EXECUTIVE) {
    throw new RangeError(`KY party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== KY_PARTY_NO_FILING) {
    throw new RangeError(`KY party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const kyPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [KY_PARTY_COUNTY_EXECUTIVE],
  trackSets: [KY_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
