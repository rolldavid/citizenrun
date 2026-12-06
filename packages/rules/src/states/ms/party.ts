// Mississippi's party offices (D-318, D-950). Each party's State Executive Committee determines how
// the party's county executive committees are selected (Miss. Code Ann. § 23-15-1053), and its State
// Executive Committee is selected by the party's state convention (§ 23-15-1057(1)): no party office
// is on a public ballot and no paper for one is filed with an election officer. The part's one
// schedule therefore gives no contest in any year it serves, and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

/** Laws 2017, ch. 441 (H.B. 467), as signed, on the Legislature's bill status host. */
const HB_467_2017 =
  'https://billstatus.ls.state.ms.us/documents/2017/html/HB/0400-0499/HB0467SG.htm';
/** The Secretary of State's political party registration pamphlet, which sets the sections out. */
const PARTY_PAMPHLET =
  'https://www.sos.ms.gov/content/documents/Elections/Political%20Party%20Pamphlet.pdf';

/** The schedule of a county executive committee member selected by the party itself. */
export const MS_PARTY_COUNTY_EXECUTIVE = 'ms_party_county_executive';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const MS_PARTY_NO_FILING = 'ms_party_no_filing';

/** The first year the part serves: the earliest published primary its record reads (2023). */
export const FIRST_SERVED_YEAR = 2023;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The party's State Executive Committee determines how its county executive committees are selected. */
export const COMMITTEE_SELECTION: Basis = {
  citation: 'Miss. Code Ann. § 23-15-1053',
  sourceUrl: HB_467_2017,
  quote:
    'Subject to federal law and national party rules, the State Executive Committee of each political party shall determine the method and procedures',
};

/** The State Executive Committee is selected by the party's state convention. */
export const STATE_CONVENTION: Basis = {
  citation: 'Miss. Code Ann. § 23-15-1057(1)',
  sourceUrl: HB_467_2017,
  quote:
    'reconvene the state convention that selected them as members of the state executive committee at any time after the adjournment of',
};

/** A county with no committee has a temporary one, selected at a mass convention of the party. */
export const TEMPORARY_COMMITTEE: Basis = {
  citation: 'Miss. Code Ann. § 23-15-1054(1)',
  sourceUrl: PARTY_PAMPHLET,
  quote:
    'At the mass convention, the members of that political faith shall select a temporary county executive committee.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`MS party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== MS_PARTY_COUNTY_EXECUTIVE) {
    throw new RangeError(`MS party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== MS_PARTY_NO_FILING) {
    throw new RangeError(`MS party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const msPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [MS_PARTY_COUNTY_EXECUTIVE],
  trackSets: [MS_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
