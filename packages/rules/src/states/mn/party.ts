// Minnesota's party offices (D-318, D-950). A major party's precinct officers and its delegates to
// county or district conventions are elected at the party's precinct caucus (Minn. Stat. 202A.14),
// which the party conducts itself: no party office is on a public ballot and no paper for one is
// filed with an election officer. The part's one schedule therefore gives no contest in any year it
// serves, and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const STATUTES = 'https://www.revisor.mn.gov/statutes/cite/';

/** The schedule of a party office elected at a precinct caucus: no public election. */
export const MN_PARTY_PRECINCT_CAUCUS = 'mn_party_precinct_caucus';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const MN_PARTY_NO_FILING = 'mn_party_no_filing';

/** The first year the part serves: the earliest political parties calendar its record reads. */
export const FIRST_SERVED_YEAR = 2024;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** A caucus for every precinct in every state general election year. */
export const PRECINCT_CAUCUS: Basis = {
  citation: 'Minn. Stat. 202A.14, subd. 1(a)',
  sourceUrl: `${STATUTES}202A.14`,
  quote:
    '(a) In every state general election year, beginning at 7:00 p.m. on the date established pursuant to paragraph (b), there shall be held for every election precinct a party caucus in the manner provided in sections 202A.14 to 202A.19.',
};

/** The caucus's business: its chair and officers, and the delegates to the conventions. */
export const CAUCUS_BUSINESS: Basis = {
  citation: 'Minn. Stat. 202A.14, subd. 2(g)',
  sourceUrl: `${STATUTES}202A.14`,
  quote:
    '(g) a statement of business to be conducted including the election of a chair and such other officers as may be provided by party rules, and the election of delegates to county or district conventions;',
};

/** The persons the caucus elects are certified to the party's own chairs, not to an election officer. */
export const CAUCUS_RESULTS: Basis = {
  citation: 'Minn. Stat. 202A.18, subd. 4',
  sourceUrl: `${STATUTES}202A.18`,
  quote:
    'Upon completion of the counting of votes the chair shall announce the names of persons who are elected, and shall certify the names to the chair of the county or legislative district executive committee and to the chair of the state central committee.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`MN party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== MN_PARTY_PRECINCT_CAUCUS) {
    throw new RangeError(`MN party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== MN_PARTY_NO_FILING) {
    throw new RangeError(`MN party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const mnPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [MN_PARTY_PRECINCT_CAUCUS],
  trackSets: [MN_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
