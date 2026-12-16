// Delaware's party offices (D-318, D-950). Title 15 puts no party office on a public ballot: a
// primary determines only a major party's nominees for offices at a general election (15 Del. C.
// § 101(11)c.), the officers within a party may be chosen by convention (§ 3113), and the party's
// state committee is elected by a state convention of delegates from each representative district
// (§ 101(21)). Each party's county committee is the body the party itself constitutes (§ 101(9)).
// No party office is elected by the voters and no paper for one is filed with an election officer,
// so the part's one schedule gives no contest in any year it serves and its one track set gives no
// track.
import type { StateRulesPart } from '../../compose.ts';
import type { Citation, ContestOut, OfficeRef, TrackOut } from '../../types.ts';

const STATE = 'DE';
/** 15 Del. C. chapter 1 (§ 101, definitions), the Delaware Code Online. */
const TITLE_15_CHAPTER_1 = 'https://delcode.delaware.gov/title15/c001/index.html';
/** 15 Del. C. chapter 31, subchapter I (primary elections, §§ 3101 to 3113). */
const TITLE_15_CHAPTER_31 = 'https://delcode.delaware.gov/title15/c031/sc01/index.html';
/** 15 Del. C. chapter 33 (nominations of candidates by parties, §§ 3301 to 3308). */
const TITLE_15_CHAPTER_33 = 'https://delcode.delaware.gov/title15/c033/index.html';

/** The schedule of a county committee seat the party fills at its own meetings and conventions. */
export const DE_PARTY_COUNTY_COMMITTEE = 'de_party_county_committee';
/** The track set of a party office whose holders file no paper with an election officer. */
export const DE_PARTY_NO_FILING = 'de_party_no_filing';

/** The office type of the fragment's one entry. */
export const PARTY_OFFICE_TYPE = 'party-committee';

/** The first and last years the part serves: the range of the state's holiday list (deHolidays). */
export const FIRST_SERVED_YEAR = 2021;
export const LAST_SERVED_YEAR = 2100;

/** A statute text the part rests on; the part returns no contest or track that could carry it. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** Officers within a party may be chosen by convention: the code's word for the selection. */
export const PARTY_OFFICERS_BY_CONVENTION: Basis = {
  citation: '15 Del. C. § 3113',
  sourceUrl: TITLE_15_CHAPTER_31,
  quote:
    'The method of nominating candidates for the national Electoral College, for offices within a particular political party and for formulation of the party platform may be by convention.',
};

/** A party elects its state committee at a state convention of representative-district delegates. */
export const STATE_COMMITTEE_BY_CONVENTION: Basis = {
  citation: '15 Del. C. § 101(21)',
  sourceUrl: TITLE_15_CHAPTER_1,
  quote:
    'means any political organization which elects a state committee and officers of a state committee, by a state convention composed of delegates elected from each representative district in which the party has registered members, and which nominates candidates for electors of President and Vice-President, or nominates candidates for offices to be decided at the general election.',
};

/** The county committee is the body the party itself organizes and constitutes. */
export const COUNTY_COMMITTEE: Basis = {
  citation: '15 Del. C. § 101(9)',
  sourceUrl: TITLE_15_CHAPTER_1,
  quote:
    'means the regularly organized and constituted county committee or governing authority of a political party.',
};

/** A primary determines a major party's nominees for general-election offices, and nothing else. */
export const PRIMARY_NOMINATES_ONLY: Basis = {
  citation: '15 Del. C. § 101(11)c.',
  sourceUrl: TITLE_15_CHAPTER_1,
  quote:
    'means an election at which voters affiliated with a major political party may vote to determine the nominees of that political party for offices at a general election.',
};

/** The county committee certifies the party's nominations: a party body, partisan by nature. */
export const COUNTY_COMMITTEE_CERTIFIES: Basis = {
  citation: '15 Del. C. § 3301(d)',
  sourceUrl: TITLE_15_CHAPTER_33,
  quote:
    'The presiding officer and secretary of the county committee of each political party eligible to place candidates on the ballot shall submit a certificate of nomination for candidates for the General Assembly and county and municipal offices to the Department office for the county in which the candidate resides, as follows:',
};

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE} party: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== DE_PARTY_COUNTY_COMMITTEE) {
    throw new RangeError(`${STATE} party: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  return [];
}

function filingTracks(office: OfficeRef): readonly TrackOut[] {
  if (office.trackSet !== DE_PARTY_NO_FILING) {
    throw new RangeError(`${STATE} party: unknown track set ${office.trackSet}`);
  }
  return [];
}

export const dePartyPart: StateRulesPart = {
  family: 'party',
  schedules: [DE_PARTY_COUNTY_COMMITTEE],
  trackSets: [DE_PARTY_NO_FILING],
  // No office of the part files a paper or runs in a public election, so it answers no run plan.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office }) => filingTracks(office),
  certificationDate: () => null,
  runPlan: () => null,
};
