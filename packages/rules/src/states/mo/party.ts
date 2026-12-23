// Missouri's party family part (D-318, D-950): each established party's county committee (the City of
// St. Louis's city committee) is a committeeman and a committeewoman from each precinct, township or
// ward, elected on the party's ballot at the August primary (RSMo 115.607, 115.611, 115.613). The City
// of St. Louis and the county of over nine hundred thousand inhabitants elect them at the primary before
// each gubernatorial election, every fourth year from 2024; every other county at each primary (RSMo
// 115.609). The highest man and woman of each committee district are members of the committee, so the
// primary elects outright (D-329). A candidate files a declaration of candidacy with the county or city
// election authority by 5:00 p.m. on the last Tuesday in March, in the window every primary candidate
// files in, which opens at 8:00 a.m. on the last Tuesday in February (RSMo 115.349, 115.611). A write-in
// candidate files a declaration of intent by 5:00 p.m. on the second Friday before the election (RSMo
// 115.453). No independent filer exists for a party office.
import { waiverNotice } from './fee-waiver.ts';
import { MONDAY, TUESDAY, daysBefore, firstWeekdayAfter, nthWeekdayOfMonth } from '../../dates.ts';
import { MO_WRITE_IN_NO_FEE } from './statewide.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** Every county but the two below: the committees are elected at each primary. */
export const MO_PARTY_COMMITTEE = 'mo_party_committee';
/** The City of St. Louis and St. Louis County: the primary before each gubernatorial election. */
export const MO_PARTY_COMMITTEE_GUBERNATORIAL = 'mo_party_committee_gubernatorial';
/** The track set of both: the declaration of candidacy, and the write-in declaration of intent. */
export const MO_PARTY_COMMITTEE_TRACKS = 'mo_party_committee';

/** The template keys of the fragment's two entries. */
export const ST_LOUIS_COMMITTEE_KEY = 'st-louis-committee-member';
export const COUNTY_COMMITTEE_KEY = 'county-committee-member';

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/** Jackson County, the county of the first class with the major portion of Kansas City. */
export const JACKSON_COUNTY_GEOID = '29095';

const REVISOR = 'https://revisor.mo.gov/main/OneSection.aspx?section=';
const ST_LOUIS_DATES =
  'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/candidates/dates.cfm';
const JACKSON_2026 =
  'https://www.jacksongov.org/files/sharedassets/public/v/1/departments/clerk-of-the-county/2026-election/august-november-2026-election-information.pdf';

/** The first year the part serves: the earliest published notice its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The primary's date (RSMo 115.121.2). */
export const PRIMARY_DAY = cite(
  'RSMo 115.121.2',
  `${REVISOR}115.121`,
  'The primary election day shall be the first Tuesday after the first Monday in August of even-numbered years.',
);
/** The City of St. Louis and St. Louis County: the primary before each gubernatorial election. */
export const ELECTED_GUBERNATORIAL = cite(
  'RSMo 115.609',
  `${REVISOR}115.609`,
  'In each city not situated in a county and in each county which has over nine hundred thousand inhabitants, all members of the county or city committee shall be elected at the primary election immediately preceding each gubernatorial election and shall hold office until their successors are elected and qualified.',
);
/** Every other county: each primary. */
export const ELECTED_EACH_PRIMARY = cite(
  'RSMo 115.609',
  `${REVISOR}115.609`,
  'In each other county, all members of the county committee shall be elected at each primary election and shall hold office until their successors are elected and qualified.',
);
/** The City of St. Louis's election board gives the four-year years of its committees. */
export const ST_LOUIS_YEARS = cite(
  'RSMo 115.609',
  ST_LOUIS_DATES,
  'The City Treasurer, Circuit Attorney, Sheriff, Committeemen, and Committeewomen stand for reelection every four years: in 2028, 2032, 2026, etc.',
);
/** The highest man and woman of each committee district are members of the committee (D-329). */
export const ELECTED_AT_PRIMARY = cite(
  'RSMo 115.613.1',
  `${REVISOR}115.613`,
  'Except as provided in subsection 4 of this section, the qualified man and woman receiving the highest number of votes from each committee district for committeeman and committeewoman of a party shall be members of the county or city committee of the party.',
);
/** The window opens with every primary candidate's (RSMo 115.349.2). */
export const DECLARATION_OPENS = cite(
  'RSMo 115.349.2',
  `${REVISOR}115.349`,
  'No declaration of candidacy for nomination in a primary election shall be accepted for filing prior to 8:00 a.m. on the last Tuesday in February immediately preceding the primary election.',
);
/** The committee candidate's own deadline (RSMo 115.611.4). */
export const DECLARATION_CLOSES = cite(
  'RSMo 115.611.4',
  `${REVISOR}115.611`,
  "No person's name shall be printed on any official primary ballot as a candidate for county or city committeeman or committeewoman unless the person has filed a declaration of candidacy with the proper election authority not later than 5:00 p.m. on the last Tuesday in March immediately preceding the primary election.",
);
/** Where the declaration is filed (RSMo 115.611.1). */
export const ELECTION_AUTHORITY = cite(
  'RSMo 115.611.1',
  `${REVISOR}115.611`,
  "Except as provided in subsection 4 of section 115.613, any registered voter of the county or a city not within a county may have such voter's name printed on the primary ballot of such voter's party as a candidate for county or city committeeman or committeewoman by filing a declaration of candidacy in the office of the county or city election authority and by paying any filing fee required by subsection 2 of this section.",
);
/** One hundred dollars in the City of St. Louis and the county of over 900,000 (RSMo 115.611.2(1)). */
export const FEE_ST_LOUIS = cite(
  'RSMo 115.611.2(1)',
  `${REVISOR}115.611`,
  'One hundred dollars if such candidate is a candidate for county or city committeeman or committeewoman in any county which has or hereafter has over nine hundred thousand inhabitants or in any city not situated in a county;',
);
/** Twenty-five dollars in Jackson County, as its clerk states it (RSMo 115.611.2(2)). */
export const FEE_JACKSON = cite(
  'RSMo 115.611.2(2)',
  JACKSON_2026,
  'The filing fee for committeeman and committeewoman is $25.00.',
);
/** No fee in every other county (RSMo 115.611.2(3)). */
export const NO_FEE = cite(
  'RSMo 115.611.2(3)',
  `${REVISOR}115.611`,
  'Except as provided in subdivisions (1) and (2) of this subsection, no candidate for county committeeman or committeewoman shall be required to pay a filing fee.',
);
/** A candidate who cannot pay files a declaration of inability to pay and a petition (RSMo 115.357.3). */
export const PETITION_IN_LIEU = cite(
  'RSMo 115.611.3; RSMo 115.357.3',
  `${REVISOR}115.357`,
  'If the person filing a declaration of indigence is to be a candidate for any other office, the petition shall be signed by the number of registered voters in the district or political subdivision which is equal to at least one percent of the total number of votes cast for the office at the last election in which a candidate ran for the office.',
);
/** The write-in declaration of intent (RSMo 115.453(4)). */
export const WRITE_IN_DEADLINE = cite(
  'RSMo 115.453(4)',
  `${REVISOR}115.453`,
  'Write-in votes shall be counted only for candidates for election to office who have filed a declaration of intent to be a write-in candidate for election to office with the proper election authority, who shall then notify the proper filing officer of the write-in candidate prior to 5:00 p.m. on the second Friday immediately preceding the election day;',
);
/** The party committees' write-in candidates (RSMo 115.453(5)). */
export const WRITE_IN_COMMITTEES = cite(
  'RSMo 115.453(5)',
  `${REVISOR}115.453`,
  'Except for candidates for political party committees, no candidate shall be elected as a write-in candidate unless such candidate receives a separate plurality of the votes without party designation regardless of whether or not the total write-in votes for such candidate under all party and without party designations totals a majority of the votes cast;',
);
/** The one-year residency and registration in the county and the committee district (RSMo 115.607.1). */
export const RESIDENCY = cite(
  'RSMo 115.607.1',
  `${REVISOR}115.607`,
  "No person shall be elected or shall serve as a member of a county or city committee who is not, for one year next before the person's election, both a registered voter of and a resident of the county or city not within a county and the committee district from which the person is elected if such district shall have been so long established, and if not, then of the district or districts from which the same shall have been taken.",
);

const FIVE_PM = '17:00';
/** The second Friday before a Tuesday election: eleven days before it. */
const WRITE_IN_DAYS = 11;
/** The gubernatorial cycle: 2024 and every fourth year after. */
const GUBERNATORIAL_FIRST = 2024;
const CYCLE_YEARS = 4;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`MO party: no rules for ${String(year)}`);
  }
}

/** The primary election: the first Tuesday after the first Monday in August (RSMo 115.121.2). */
export function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 8, MONDAY, 1), TUESDAY);
}

/** True when `year`'s primary precedes a gubernatorial election: 2024 and every fourth year. */
export function isGubernatorialYear(year: number): boolean {
  return year >= GUBERNATORIAL_FIRST && (year - GUBERNATORIAL_FIRST) % CYCLE_YEARS === 0;
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function electedIn(schedule: string, year: number): boolean {
  if (schedule === MO_PARTY_COMMITTEE) {
    return year % 2 === 0;
  }
  if (schedule === MO_PARTY_COMMITTEE_GUBERNATORIAL) {
    return isGubernatorialYear(year);
  }
  throw new RangeError(`MO party: unknown schedule ${schedule}`);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (!electedIn(office.schedule, year)) {
    return [];
  }
  // One contest on the primary; the party of each committee is its office's (PIPE-expand step 8).
  return [
    {
      date: primaryDay(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: true,
    },
  ];
}

/** The fee of RSMo 115.611.2 for the office's county, cited. */
function feeOf(office: OfficeRef): Computed<FeeRule> {
  if (office.templateKey === ST_LOUIS_COMMITTEE_KEY) {
    return computed({ kind: 'fixed', cents: 10_000 }, FEE_ST_LOUIS);
  }
  if (office.countyGeoid === JACKSON_COUNTY_GEOID) {
    return computed({ kind: 'fixed', cents: 2_500 }, FEE_JACKSON);
  }
  return computed({ kind: 'none' }, NO_FEE);
}

function declarationTrack(office: OfficeRef, year: number): TrackOut {
  const fee = feeOf(office);
  return {
    track: 'party_primary',
    opensOn: computed(nthWeekdayOfMonth(year, 2, TUESDAY, -1), DECLARATION_OPENS),
    closesOn: computed(nthWeekdayOfMonth(year, 3, TUESDAY, -1), DECLARATION_CLOSES),
    closesTime: computed(FIVE_PM, DECLARATION_CLOSES),
    petitionOpens: null,
    petitionDue: null,
    fee,
    signatures: computed({ kind: 'none' }, DECLARATION_CLOSES),
    alternatives:
      fee.value.kind === 'none'
        ? []
        : [
            {
              kind: 'petition_in_lieu_of_fee',
              signatures: computed(
                { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' },
                PETITION_IN_LIEU,
              ),
            },
          ],
    whereToFile: computed('County or city election authority', ELECTION_AUTHORITY),
    withdrawalDeadline: null,
  };
}

function writeInTrack(primary: IsoDate): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(daysBefore(primary, WRITE_IN_DAYS), WRITE_IN_DEADLINE),
    closesTime: computed(FIVE_PM, WRITE_IN_DEADLINE),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, MO_WRITE_IN_NO_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN_DEADLINE),
    alternatives: [],
    whereToFile: computed('County or city election authority', WRITE_IN_DEADLINE),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== MO_PARTY_COMMITTEE_TRACKS) {
    throw new RangeError(`MO party: unknown track set ${office.trackSet}`);
  }
  const year = yearOf(contest.date);
  assertServed(year);
  if (contest.kind !== 'primary' || contest.date !== primaryDay(year)) {
    return [];
  }
  // The second Friday before the primary is from 22 to 28 July: no legal holiday falls on it.
  return [declarationTrack(office, year), writeInTrack(contest.date)];
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Citation | null,
): RunPlanTemplateStep {
  return {
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note:
      note === null
        ? null
        : { quote: note.quote, sourceUrl: note.sourceUrl, ruleCitation: note.citation },
  };
}

/**
 * The run plan of a committeeman or committeewoman candidate: the seven generic steps with their
 * generic `when`, anchors and form kinds. The campaign finance chapter was not read for party
 * offices, so no `register_committee` step is added.
 */
const PARTY_OFFICE_PLAN: RunPlanTemplate = {
  state: 'MO',
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], RESIDENCY),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], ELECTION_AUTHORITY),
    step('pay_filing_fee', 'fee', 'closes_on', [], waiverNotice('committee')),
    step('file_paperwork', 'always', 'closes_on', [], DECLARATION_CLOSES),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const PLAN_TRACKS: readonly (TrackKind | null)[] = ['party_primary'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARTY_OFFICE_TYPE || on < SERVED_FROM || !PLAN_TRACKS.includes(track)) {
    return null;
  }
  return PARTY_OFFICE_PLAN;
}

export const moPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [MO_PARTY_COMMITTEE, MO_PARTY_COMMITTEE_GUBERNATORIAL],
  trackSets: [MO_PARTY_COMMITTEE_TRACKS],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => {
    electedIn(office.schedule, yearOf(contest.date));
    assertServed(yearOf(contest.date));
    // The canvass sections were not read for the party offices, so no date is computed (D-322).
    return null;
  },
  runPlan,
};
