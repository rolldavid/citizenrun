// Nevada's party offices (D-318, D-950). Chapter 293 of the Nevada Revised Statutes names a major
// political party's central committee as the county or the state authority of the party (NRS 293.033)
// and the precinct meeting as a meeting of the state or county central committee held to elect
// delegates and alternates for a state or county convention (NRS 293.168(2)); it puts no party office
// on a public ballot and says nothing of how the central committee's members are chosen. No paper
// for a party office is filed with an election officer, so the part's one schedule gives no contest
// in any year it serves, and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const CODE = 'https://www.leg.state.nv.us/NRS/NRS-293.html';

/** The schedule of a party office elected at a party meeting: no public election. */
export const NV_PARTY_MEETING = 'nv_party_meeting';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const NV_PARTY_NO_FILING = 'nv_party_no_filing';

/** The first year the part serves: the first published cycle the state's fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2024;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The precinct meeting elects the delegates and alternates to the county or state convention. */
export const PRECINCT_MEETING: Basis = {
  citation: 'NRS 293.168(2)',
  sourceUrl: CODE,
  quote:
    'As used in this section, “precinct meeting” means a meeting of the state or central committee of a major political party held to elect delegates and alternates for a state or county convention of a major political party.',
};

/** The county central committee is the county authority of a major political party. */
export const CENTRAL_COMMITTEE: Basis = {
  citation: 'NRS 293.033',
  sourceUrl: CODE,
  quote: '“Central committee” means the county or the state authority of a major political party.',
};

/** The county central committee designates the candidate who fills a vacant party nomination. */
export const VACANCY_DESIGNATION: Basis = {
  citation: 'NRS 293.165(1)',
  sourceUrl: CODE,
  quote:
    'a vacancy occurring in a major or minor political party nomination for a partisan office may be filled by a candidate designated by the party central committee of the county or State, as the case may be, of the major political party',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NV party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== NV_PARTY_MEETING) {
    throw new RangeError(`NV party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== NV_PARTY_NO_FILING) {
    throw new RangeError(`NV party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const nvPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [NV_PARTY_MEETING],
  trackSets: [NV_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
