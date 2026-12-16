// Oklahoma's party offices (D-318, D-950). Title 26 names each party's county central committee and
// its county chair only as bodies that already exist: the committee nominates county election board
// members and its chair submits names for the absentee voting boards (26 O.S. §§ 2-111, 14-115.5),
// and § 2-111 provides for a county where a party has no committee at all. No section says how they
// are chosen, and the primary nominates candidates for the offices of the general election only
// (§ 1-102): no party office is on a public ballot and no paper for one is filed with an election
// officer. The part's one schedule therefore gives no contest in any year it serves, and its one
// track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

/** Title 26 (Elections) of the Oklahoma Statutes, as the Legislature publishes the complete title. */
const OK_TITLE_26 = 'https://oklegislature.gov/OK_Statutes/CompleteTitles/os26.pdf';

/** The schedule of a county central committee office chosen as the party determines. */
export const OK_PARTY_COUNTY_CENTRAL_COMMITTEE = 'ok_party_county_central_committee';
/** The track set of a party office whose holders file no paper with an election officer. */
export const OK_PARTY_NO_FILING = 'ok_party_no_filing';

/** The first and last years the part serves: the range of the state's holiday list (okHolidays). */
export const FIRST_SERVED_YEAR = 2021;
export const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** A party may have no county central committee in a county: the code does not create one. */
export const COMMITTEE_MAY_NOT_EXIST: Basis = {
  citation: '26 O.S. § 2-111',
  sourceUrl: OK_TITLE_26,
  quote:
    'If the county central committee for a party in a county fails to submit a nominee or if there is no county central committee for a party in a county, the state central committee for the party may submit to the State Election Board a nominee for membership on the county election board and a nominee to serve as the alternate.',
};

/** Every political party has a county chair, whom the county election board notifies. */
export const COUNTY_CHAIR: Basis = {
  citation: '26 O.S. § 9-115',
  sourceUrl: OK_TITLE_26,
  quote:
    'the secretary of the county election board shall mail a notice to the county chair of each political party stating the time and place the voting devices will be tested for the election',
};

/** The chair of a county central committee submits names for the absentee voting boards. */
export const CHAIR_OF_COMMITTEE: Basis = {
  citation: '26 O.S. § 14-115.5(B)',
  sourceUrl: OK_TITLE_26,
  quote:
    'the chair of the county central committees of the two political parties having the highest number of registered voters in the county shall each submit a list of ten names to the secretary.',
};

/** The committee's members sign its nominations; the code sets no number of members. */
export const COMMITTEE_MEMBERS: Basis = {
  citation: '26 O.S. § 2-111',
  sourceUrl: OK_TITLE_26,
  quote:
    'The nominations must be submitted in writing and signed by at least two members of each county central committee.',
};

/** The primary nominates candidates for the offices of the general election; it names no party office. */
export const PRIMARY_NOMINATES: Basis = {
  citation: '26 O.S. § 1-102',
  sourceUrl: OK_TITLE_26,
  quote:
    'each political party recognized by the laws of this state shall nominate its candidates for the offices to be filled at the next succeeding General Election unless otherwise provided by law.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`OK party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== OK_PARTY_COUNTY_CENTRAL_COMMITTEE) {
    throw new RangeError(`OK party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== OK_PARTY_NO_FILING) {
    throw new RangeError(`OK party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const okPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [OK_PARTY_COUNTY_CENTRAL_COMMITTEE],
  trackSets: [OK_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
