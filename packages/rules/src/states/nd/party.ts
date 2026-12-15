// North Dakota's party offices (D-318, D-950). Each legislative district party holds a caucus on or
// before May fifteenth after each general election (N.D.C.C. 16.1-03-01(2)) and, where it organizes
// by precinct, elects its precinct committeemen there (16.1-03-03). The party conducts the caucus
// itself: no party office is on a public ballot and no paper for one is filed with an election
// officer. The part's one schedule therefore gives no contest in any year it serves, and its one
// track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const CHAPTER = 'https://ndlegis.gov/cencode/t16-1c03.pdf';

/** The schedule of a party office elected at a legislative district party's caucus: no public election. */
export const ND_PARTY_CAUCUS = 'nd_party_caucus';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const ND_PARTY_NO_FILING = 'nd_party_no_filing';

/** The first year the part serves, as North Dakota's other parts serve. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** A caucus of every legislative district party after each general election. */
export const DISTRICT_CAUCUS: Basis = {
  citation: 'N.D.C.C. § 16.1-03-01(2)',
  sourceUrl: CHAPTER,
  quote:
    'On or before May fifteenth following the last preceding general election, a party caucus must be held by every legislative district party. The legislative district party may organize the caucus by precinct or on an at-large basis for the entire district.',
};

/** The caucus's date is set by the party's own district chairman, not by an election officer. */
export const CAUCUS_CALL: Basis = {
  citation: 'N.D.C.C. § 16.1-03-01(3)',
  sourceUrl: CHAPTER,
  quote:
    'The legislative district chairman of each party shall set the date and time for the party caucus.',
};

/** The precinct committeemen a party organized by precinct elects, for two years. */
export const PRECINCT_COMMITTEEMEN: Basis = {
  citation: 'N.D.C.C. § 16.1-03-03',
  sourceUrl: CHAPTER,
  quote:
    "If a political party chooses to organize by precinct, the party in each voting precinct of this state is entitled to elect one precinct committeeman for each two hundred fifty votes, or majority of a fraction thereof, cast for the party's presidential electors, governor, attorney general, or secretary of state in the precinct in the last general election.",
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ND party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== ND_PARTY_CAUCUS) {
    throw new RangeError(`ND party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== ND_PARTY_NO_FILING) {
    throw new RangeError(`ND party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const ndPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [ND_PARTY_CAUCUS],
  trackSets: [ND_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
