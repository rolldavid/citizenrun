// South Carolina's party offices (D-318, D-950). Each certified party's county convention elects the
// county chairman, the county vice-chairman and a member of the state committee from the county
// (S.C. Code § 7-9-80), at a convention whose date the party's own committees set (§§ 7-9-70,
// 7-9-100): no party office is on a public ballot and no paper for one is filed with an election
// officer. The part's one schedule therefore gives no contest in any year it serves, and its one
// track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

/** Title 7, Chapter 9 (Party Organization) of the Code of Laws, on the General Assembly's host. */
const CODE_T7_C9 = 'https://www.scstatehouse.gov/code/t07c009.php';

/** The schedule of a party office elected by the party's county convention. */
export const SC_PARTY_COUNTY_CONVENTION = 'sc_party_county_convention';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const SC_PARTY_NO_FILING = 'sc_party_no_filing';

/** The first year the part serves: § 7-9-70 reads as 2021 Act No. 10 left it from that year. */
export const FIRST_SERVED_YEAR = 2021;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The county convention elects the county chairman, vice-chairman and state committee member. */
export const COUNTY_CONVENTION_ELECTS: Basis = {
  citation: 'S.C. Code § 7-9-80',
  sourceUrl: CODE_T7_C9,
  quote:
    'It shall also elect the county chairman, the county vice-chairman and a member of the state committee from the county',
};

/** The county committee sets the convention's date within the month the state committee chooses. */
export const CONVENTION_DATE: Basis = {
  citation: 'S.C. Code § 7-9-70',
  sourceUrl: CODE_T7_C9,
  quote:
    'The county committee shall set the date, time, and location during the month designated by the state committee for the county convention to be held.',
};

/** The state committee members serve two years. */
export const STATE_COMMITTEE_TERM: Basis = {
  citation: 'S.C. Code § 7-9-90',
  sourceUrl: CODE_T7_C9,
  quote:
    'The members of the state committee shall continue in office for two years from the time of their election, and until their successors are elected.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`SC party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== SC_PARTY_COUNTY_CONVENTION) {
    throw new RangeError(`SC party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== SC_PARTY_NO_FILING) {
    throw new RangeError(`SC party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const scPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [SC_PARTY_COUNTY_CONVENTION],
  trackSets: [SC_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
