// Alaska's party offices (D-318, D-950). Title 15 puts no party office on a public ballot: the section
// that provided for electing party committeemen and committeewomen (AS 15.25.135) was repealed in 1963,
// and the primary does not determine any party's nominee (AS 15.25.010). The code names a precinct
// party committee, a party district committee and a state party chairperson only as bodies a party
// may have (AS 15.10.170(a), 15.80.010(25) and (41)), and a party is recognized on submitting its
// bylaws (AS 15.80.008(a)(2)). No party office is elected by the voters and no paper for one is filed
// with an election officer. The part's one schedule therefore gives no contest in any year it serves,
// and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

/** AS 15.10.010 to 15.10.220 (election administration), the Legislature's print view. */
const AS_15_10 =
  'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=15.10.010&secEnd=15.10.220';
/** AS 15.25.010 to 15.25.200 (nominations), the Legislature's print view. */
const AS_15_25 =
  'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=15.25.010&secEnd=15.25.200';
/** AS 15.80.005 to 15.80.020 (general provisions and definitions), the Legislature's print view. */
const AS_15_80 =
  'https://www.akleg.gov/basis/statutes.asp?media=print&secStart=15.80.005&secEnd=15.80.020';

/** The schedule of a party committee seat the party fills under its own bylaws. */
export const AK_PARTY_COMMITTEE = 'ak_party_committee';
/** The track set of a party office whose holders file no paper with an election officer. */
export const AK_PARTY_NO_FILING = 'ak_party_no_filing';

/** The first and last years the part serves: the range of the state's holiday list (akHolidays). */
export const FIRST_SERVED_YEAR = 2021;
export const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** A precinct committee exists only where the party has organized one. */
export const PRECINCT_COMMITTEE_IF_ORGANIZED: Basis = {
  citation: 'AS 15.10.170(a)',
  sourceUrl: AS_15_10,
  quote:
    'The precinct party committee, where an organized precinct committee exists, or the party district committee where no organized precinct committee exists, or the state party chairperson where neither a precinct nor a party district committee exists, may appoint one or more persons as watchers in each precinct and counting center for any election.',
};

/** The party district committee, which the code defines by the region it serves. */
export const PARTY_DISTRICT_COMMITTEE: Basis = {
  citation: 'AS 15.80.010(25)',
  sourceUrl: AS_15_80,
  quote:
    'means the political party committee that performs the executive function for a region representing an area larger than a precinct and smaller than the state;',
};

/** The state chairperson is elected within the party, not by the voters. */
export const STATE_CHAIRPERSON: Basis = {
  citation: 'AS 15.80.010(41)',
  sourceUrl: AS_15_80,
  quote:
    'means the political party official elected as the highest ranking statewide party executive;',
};

/** A party is recognized on submitting its bylaws, which govern its organization. */
export const PARTY_BYLAWS: Basis = {
  citation: 'AS 15.80.008(a)(2)',
  sourceUrl: AS_15_80,
  quote:
    'submits bylaws to the director and the United States Department of Justice as required of political parties in AS 15.25.014; and',
};

/** The primary narrows the field for the general election and nominates no party's candidate. */
export const PRIMARY_NOMINATES_NO_PARTY: Basis = {
  citation: 'AS 15.25.010',
  sourceUrl: AS_15_25,
  quote:
    'The primary election does not serve to determine the nominee of a political party or political group but serves only to narrow the number of candidates whose names will appear on the ballot at the general election.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`AK party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== AK_PARTY_COMMITTEE) {
    throw new RangeError(`AK party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== AK_PARTY_NO_FILING) {
    throw new RangeError(`AK party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const akPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [AK_PARTY_COMMITTEE],
  trackSets: [AK_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
