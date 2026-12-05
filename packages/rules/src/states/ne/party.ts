// Nebraska's party offices (D-318, D-950). The Election Act leaves a party's county conventions and
// the choice of their delegates to the party (Neb. Rev. Stat. 32-707), and since LB 521 (2025) the
// statewide primary no longer elects delegates to party conventions (32-401): no party office is on
// a public ballot and no paper for one is filed with an election officer. The part's one schedule
// therefore gives no contest in any year it serves, and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const STATUTES = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';

/** The schedule of a party office chosen at a party's own convention: no public election. */
export const NE_PARTY_NO_PUBLIC_ELECTION = 'ne_party_no_public_election';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const NE_PARTY_NO_FILING = 'ne_party_no_filing';

/**
 * The first year the part serves. Even before LB 521 a party office could be on the ballot only at
 * the statewide primary, which 32-401 holds in even-numbered years, so 2025 has no contest under
 * either text; the 2026 primary is the first held under LB 521's sections 31 and 57.
 */
export const FIRST_SERVED_YEAR = 2025;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The statewide primary's purposes, which no longer include electing party convention delegates. */
export const PRIMARY_PURPOSES: Basis = {
  citation: 'Neb. Rev. Stat. 32-401',
  sourceUrl: `${STATUTES}32-401`,
  quote:
    'The statewide primary election shall be held for the purposes of (1) nominating all candidates to be voted for at the statewide general election except (a) candidates who were unopposed at the primary election and not required to be on the ballot and (b) candidates who petition on the ballot or are nominated by their political party, (2) in each presidential election year, voting on a preference for President of the United States, and (3) electing officers in political subdivisions which hold their general elections at the time of the statewide primary election.',
};

/** A party's county conventions, held where and when the party designates. */
export const COUNTY_CONVENTIONS: Basis = {
  citation: 'Neb. Rev. Stat. 32-707(1)',
  sourceUrl: `${STATUTES}32-707`,
  quote:
    'A political party may conduct county conventions at an hour and place to be designated by a political party.',
};

/** The convention's delegates, in the quota the party sets, completed by the convention itself. */
export const CONVENTION_QUOTA: Basis = {
  citation: 'Neb. Rev. Stat. 32-707(2)',
  sourceUrl: `${STATUTES}32-707`,
  quote:
    'If there is not a full quota of delegates for the county convention as established by the political party, the delegates at the county convention may select delegates to fill the quota from the registered voters affiliated with the political party in the county.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NE party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== NE_PARTY_NO_PUBLIC_ELECTION) {
    throw new RangeError(`NE party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== NE_PARTY_NO_FILING) {
    throw new RangeError(`NE party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const nePartyPart: StateRulesPart = {
  family: 'party',
  schedules: [NE_PARTY_NO_PUBLIC_ELECTION],
  trackSets: [NE_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
