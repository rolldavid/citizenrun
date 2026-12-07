// Hawaii's party offices (D-318, D-950). Every political party maintains a regularly constituted
// central committee and county committees in each county other than Kalawao (HRS § 11-61(a)), files
// its rules with the chief election officer (§ 11-63) and lists the officers of those committees with
// the chief election officer and the county clerks (§ 11-64). No section puts a party office on a
// public ballot: the primary nominates candidates for elective office (§§ 12-1, 12-2), and no paper
// for a party office is filed with an election officer. The part's one schedule therefore gives no
// contest in any year it serves, and its one track set gives no track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const CHAPTER_11 = 'https://data.capitol.hawaii.gov/hrscurrent/Vol01_Ch0001-0042F/HRS0011/';
const CHAPTER_12 = 'https://data.capitol.hawaii.gov/hrscurrent/Vol01_Ch0001-0042F/HRS0012/';

/** The schedule of a county committee officer chosen by the party itself. */
export const HI_PARTY_MEETING = 'hi_party_meeting';
/** The track set of a party office whose candidates file no paper with an election officer. */
export const HI_PARTY_NO_FILING = 'hi_party_no_filing';

/** The first year the part serves: the earliest primary of the state's fixtured calendars (2022). */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** A party keeps its own central committee and county committees, every county but Kalawao. */
export const PARTY_ORGANIZATION: Basis = {
  citation: 'HRS § 11-61(a)',
  sourceUrl: `${CHAPTER_11}HRS_0011-0061.htm`,
  quote:
    'A political party shall be an association of voters united for the purpose of promoting a common political end or carrying out a particular line of political policy and which maintains a general organization throughout the State, including a regularly constituted central committee and county committees in each county other than Kalawao.',
};

/** The party's rules are filed with the chief election officer. */
export const PARTY_RULES: Basis = {
  citation: 'HRS § 11-63',
  sourceUrl: `${CHAPTER_11}HRS_0011-0063.htm`,
  quote:
    'All parties must file their rules with the chief election officer not later than 4:30 p.m. on the one hundred seventieth day prior to the next primary.',
};

/** The officers the party chose are listed with election officers, not elected by voters. */
export const OFFICERS_LISTED: Basis = {
  citation: 'HRS § 11-64',
  sourceUrl: `${CHAPTER_11}HRS_0011-0064.htm`,
  quote:
    'All parties shall submit to the chief election officer and the respective county clerks not later than 4:30 p.m. on the one hundred seventieth day prior to the next primary, a list of names and addresses of officers of the central committee and of the respective county committees.',
};

/** The primary nominates the candidates for elective office, and nothing else is on it. */
export const PRIMARY_NOMINATES: Basis = {
  citation: 'HRS § 12-1',
  sourceUrl: `${CHAPTER_12}HRS_0012-0001.htm`,
  quote:
    'All candidates for elective office, except as provided in section 14-21, shall be nominated in accordance with this chapter and not otherwise.',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`HI party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== HI_PARTY_MEETING) {
    throw new RangeError(`HI party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== HI_PARTY_NO_FILING) {
    throw new RangeError(`HI party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const hiPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [HI_PARTY_MEETING],
  trackSets: [HI_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
