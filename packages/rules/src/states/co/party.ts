// Colorado's party offices (D-318, D-950). Each political party's precinct committeepersons and its
// delegates to the county assemblies are elected at the party's own precinct caucuses (C.R.S.
// 1-3-102), whose time and place the party's county central committee fixes: no party office is on a
// public ballot and no paper for one is filed with an election officer. The part's one schedule
// therefore gives no contest in any year it serves, and its one track set gives no track; a caucus
// date is never turned into a deadline (D-318).
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const STATUTES = 'https://olls.info/crs/crs2026-title-01.htm';

/** The schedule of a party office elected at a precinct caucus: no public election. */
export const CO_PARTY_CAUCUS = 'co_party_caucus';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const CO_PARTY_NO_FILING = 'co_party_no_filing';

/**
 * The first year the part serves: the first even-numbered year of caucuses after the caucus-date
 * text of 1-3-102(1)(a)(I) took its present form (L. 2021, SB 21-250, effective June 21, 2021).
 */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** Precinct committeepersons and county assembly delegates are elected at the party's caucuses. */
export const PRECINCT_CAUCUS: Basis = {
  citation: 'C.R.S. 1-3-102(1)(a)(I)',
  sourceUrl: STATUTES,
  quote:
    'Precinct committeepersons and delegates to county assemblies must be elected at precinct caucuses that must be held in a public place or in a private home that is open to the public during the caucus in or proximate to each precinct at a time and place to be fixed by the county central committee or executive committee of each political party.',
};

/** The caucuses' window in each even-numbered year, which the party, not the code, fixes inside. */
export const CAUCUS_WINDOW: Basis = {
  citation: 'C.R.S. 1-3-102(1)(a)(I)',
  sourceUrl: STATUTES,
  quote:
    'The precinct caucuses must be held in each even-numbered year on a date no earlier than the first Tuesday in March and no later than the first Saturday after the first Tuesday in March.',
};

/** The caucus elects two precinct committeepersons. */
export const COMMITTEEPERSONS: Basis = {
  citation: 'C.R.S. 1-3-102(2)(a)',
  sourceUrl: STATUTES,
  quote: 'The participants at the precinct caucus shall also elect two precinct committeepersons.',
};

/** The persons the caucus elects are certified to the party's county assembly, not to an election officer. */
export const CAUCUS_RESULTS: Basis = {
  citation: 'C.R.S. 1-3-102(2)(a)',
  sourceUrl: STATUTES,
  quote:
    'The names of the committeepersons elected must be certified to the county assembly of the political party by the officers of the caucus.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`CO party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== CO_PARTY_CAUCUS) {
    throw new RangeError(`CO party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== CO_PARTY_NO_FILING) {
    throw new RangeError(`CO party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const coPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [CO_PARTY_CAUCUS],
  trackSets: [CO_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
