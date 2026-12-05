// Utah's party offices (D-318, D-950). The Election Code leaves each party's officers, committees and
// their selection to the party's own constitution and bylaws (Utah Code 20A-8-401(2)) and defines
// the convention as the party meeting at which party officers and delegates are selected
// (20A-1-102(14)): no party office is on a public ballot and no paper for one is filed with an
// election officer. The part's one schedule therefore gives no contest in any year it serves, and
// its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const CODE = 'https://le.utah.gov/xcode/Title20A/';

/** The schedule of a party office selected at a party meeting: no public election. */
export const UT_PARTY_CONVENTION = 'ut_party_convention';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const UT_PARTY_NO_FILING = 'ut_party_no_filing';

/** The first year the part serves: the earliest candidate manual its record reads. */
export const FIRST_SERVED_YEAR = 2024;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The party convention selects party officers and delegates. */
export const CONVENTION: Basis = {
  citation: 'Utah Code 20A-1-102(14)',
  sourceUrl: `${CODE}Chapter1/C20A-1-S102_2026050620260506.html`,
  quote:
    '"Convention" means the political party convention at which party officers and delegates are selected.',
};

/** Each party's constitution or bylaws hold the procedure that selects its officers. */
export const OFFICER_SELECTION: Basis = {
  citation: 'Utah Code 20A-8-401(2)(b)',
  sourceUrl: `${CODE}Chapter8/C20A-8-S401_2025050720250507.html`,
  quote:
    '(b) a procedure for selecting party officers that allows active participation by party members;',
};

/** The officers selected are reported by the party to the Lieutenant Governor, not elected by voters. */
export const OFFICERS_REPORTED: Basis = {
  citation: 'Utah Code 20A-8-402(2)(a)',
  sourceUrl: `${CODE}Chapter8/C20A-8-S402_2025050720250507.html`,
  quote:
    'submit the name, address, and phone number of each officer to the lieutenant governor no later than 5 p.m. on the first business day that is at least seven calendar days after the officers are selected;',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`UT party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== UT_PARTY_CONVENTION) {
    throw new RangeError(`UT party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== UT_PARTY_NO_FILING) {
    throw new RangeError(`UT party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const utPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [UT_PARTY_CONVENTION],
  trackSets: [UT_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
