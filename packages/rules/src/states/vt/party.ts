// Vermont's party offices (D-318, D-950). Title 17 puts no party office on a public ballot: a major
// party organizes every second year (17 V.S.A. § 2301); its voters in each town meet in caucus on a
// day between September 10 and September 30 of an odd-numbered year that the party's State chair
// sets (§ 2302(a)) and elect a town committee (§ 2304(a)(1)), which elects the town's delegates to
// the county committee at its first meeting (§ 2305(a)(2)). No paper for either seat is filed with
// an election officer. The part's one schedule therefore gives no contest in any year it serves,
// and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const CHAPTER_45 = 'https://legislature.vermont.gov/statutes/fullchapter/17/045';

/** The schedule of a party office chosen at a party's own caucus or committee: no public election. */
export const VT_PARTY_NO_PUBLIC_ELECTION = 'vt_party_no_public_election';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const VT_PARTY_NO_FILING = 'vt_party_no_filing';

/** The first general election year of the Secretary of State's calendars the state's parts read. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** A major party organizes every second year under chapter 45. */
export const ORGANIZE_BIENNIALLY: Basis = {
  citation: '17 V.S.A. § 2301',
  sourceUrl: CHAPTER_45,
  quote: 'A major political party shall organize biennially as provided in this chapter.',
};

/** The caucus day: one the State chair sets in a window, never a date the code fixes. */
export const CAUCUS_DAY: Basis = {
  citation: '17 V.S.A. § 2302(a)',
  sourceUrl: CHAPTER_45,
  quote:
    'The date shall be between September 10 and September 30, inclusive, in each odd-numbered year.',
};

/** The town caucus elects the town committee. */
export const TOWN_CAUCUS: Basis = {
  citation: '17 V.S.A. § 2304(a)(1)',
  sourceUrl: CHAPTER_45,
  quote:
    'At the time and place set for the town caucus, the voters of the party residing in the town shall meet in caucus and proceed to elect a town committee, consisting of such number of voters of the town as the caucus deems necessary, to serve during the following two years or until their successors are elected or appointed.',
};

/** The town committee elects the town's delegates to the county committee. */
export const FIRST_MEETING: Basis = {
  citation: '17 V.S.A. § 2305(a)(2)',
  sourceUrl: CHAPTER_45,
  quote:
    'At this meeting, members of the town committee shall elect committee officers and delegates to the county committee.',
};

/** The State committee apportions each town's delegates, at least two. */
export const COUNTY_DELEGATES: Basis = {
  citation: '17 V.S.A. § 2308(a)',
  sourceUrl: CHAPTER_45,
  quote:
    'The number of delegates to the county committee that each town caucus is entitled to elect shall be apportioned by the State committee, based upon the number of votes cast for the party’s candidate for Governor in the last election, provided that each town caucus shall be entitled to elect at least two delegates.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`VT party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== VT_PARTY_NO_PUBLIC_ELECTION) {
    throw new RangeError(`VT party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== VT_PARTY_NO_FILING) {
    throw new RangeError(`VT party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const vtPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [VT_PARTY_NO_PUBLIC_ELECTION],
  trackSets: [VT_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
