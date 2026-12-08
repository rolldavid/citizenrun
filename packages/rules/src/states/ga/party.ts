// Georgia's party offices (D-318, D-950). Each political party keeps a county executive committee in
// each county in which it holds a primary, and its state executive committee determines how the members
// are selected (O.C.G.A. § 21-2-111(a)): no party office is on a public ballot by the code's own terms
// and no paper for one is filed with an election officer. The part's one schedule therefore gives no
// contest in any year it serves, and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

/** Ga. L. 2001, p. 240 (Act 165, H.B. 479), in the official session laws on the Digital Library of Georgia. */
const ACTS_2001 = 'https://dlg.usg.edu/record/dlg_ggpd_y-ga-bl407-b2001-bv-p1/fulltext.text';

/** The schedule of a county executive committee member selected as the party determines. */
export const GA_PARTY_COUNTY_EXECUTIVE = 'ga_party_county_executive';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const GA_PARTY_NO_FILING = 'ga_party_no_filing';

/** The first year the part serves: the first general primary under Ga. L. 2001, p. 240 (2002). */
export const FIRST_SERVED_YEAR = 2002;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The party's state executive committee determines how its committees' members are selected. */
export const COMMITTEE_SELECTION: Basis = {
  citation: 'O.C.G.A. § 21-2-111(a)',
  sourceUrl: ACTS_2001,
  quote:
    'The membership of such committees shall be selected in the manner determined by the state executive committee.',
};

/** A county executive committee exists in each county in which the party holds a primary. */
export const COUNTY_COMMITTEE: Basis = {
  citation: 'O.C.G.A. § 21-2-111(a)',
  sourceUrl: ACTS_2001,
  quote:
    'a county executive committee in each county in which it holds a primary, exercising county-wide jurisdiction and control over party affairs',
};

/** A party office goes on a primary only by party rule, never by the code's own terms. */
export const PARTY_RULE_PRIMARY: Basis = {
  citation: 'O.C.G.A. § 21-2-131(a)(3)',
  sourceUrl: ACTS_2001,
  quote:
    'A reasonable qualifying fee may be set according to party rule for each political party office to be filled in a primary.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`GA party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== GA_PARTY_COUNTY_EXECUTIVE) {
    throw new RangeError(`GA party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== GA_PARTY_NO_FILING) {
    throw new RangeError(`GA party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const gaPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [GA_PARTY_COUNTY_EXECUTIVE],
  trackSets: [GA_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
