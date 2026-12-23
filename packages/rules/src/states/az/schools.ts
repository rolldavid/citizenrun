// Arizona's school and education boards (D-950). School district, career technical education
// district and community college district boards are elected at the November general election of
// even years (A.R.S. 15-424(A), 15-428(A), 15-1442(B)), each candidate filing a nomination paper
// and petitions not less than 120 nor more than 150 days before the election (16-311(B)) with the
// county school superintendent or the county officer (16-311(F), 15-1442(A)); a write-in candidate
// for such an election, which the board of supervisors may cancel (16-410), files by the 106th day
// (16-312(B)(2)). The Superintendent of Public Instruction (Const. art. 5, § 1) and each county's
// superintendent of schools (Const. art. 12, § 3) are partisan offices nominated at the primary
// (16-301(A)) in the window of 16-311(A), on the primary date 16-201 gives (the first Tuesday in
// August, Laws 2024, ch. 1, § 20's July 30 in 2024, and the second to last Tuesday in July from
// Laws 2026, ch. 1). The State Board of Education and the Board of Regents are appointed (Const.
// art. 11, §§ 3 and 5).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { TUESDAY, daysBefore, novemberElectionDay, nthWeekdayOfMonth, roll } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'AZ';
const ARS = 'https://www.azleg.gov/ars/';
const CONST = 'https://www.azleg.gov/const/';

/** The November election of school district and career technical education district boards. */
export const AZ_SCHOOL_BOARD = 'az_school_board';
/** The November election of community college district boards. */
export const AZ_SCHOOL_COLLEGE = 'az_school_college';
/**
 * A partisan school office, as schedule and track set: the even-year party primaries and the
 * general election, with the party nomination paper, the independent nomination petition and the
 * write-in nomination paper. Which even years an office is elected in follows from its template's
 * stagger group.
 */
export const AZ_SCHOOL_PARTISAN = 'az_school_partisan';

/** The first cycle the part serves. */
const FIRST_YEAR = 2022;
const SERVED_FROM: IsoDate = '2022-01-01';
/** 16-201 as it read before Laws 2026, ch. 1 (approved and operative February 6, 2026). */
const BEFORE_2026_ACT: IsoDate = '2026-02-05';
const ACT_2026_FROM: IsoDate = '2026-02-06';
/** Laws 2024, ch. 1 (approved and operative February 9, 2024). */
const ACT_2024_FROM: IsoDate = '2024-02-09';
const ACT_2024_TO: IsoDate = '2024-12-31';
/** Laws 2025, ch. 18 (16-312's sixtieth day), in force from the general effective date. */
const WRITE_IN_60_FROM: IsoDate = '2025-09-26';
const WRITE_IN_40_TO: IsoDate = '2025-09-25';

const URL_16_201 = `${ARS}16/00201.htm`;
const URL_16_211 = `${ARS}16/00211.htm`;
const URL_16_301 = `${ARS}16/00301.htm`;
const URL_16_311 = `${ARS}16/00311.htm`;
const URL_16_312 = `${ARS}16/00312.htm`;
const URL_16_322 = `${ARS}16/00322.htm`;
const URL_16_341 = `${ARS}16/00341.htm`;
const URL_15_421 = `${ARS}15/00421.htm`;
const URL_15_422 = `${ARS}15/00422.htm`;
const URL_15_424 = `${ARS}15/00424.htm`;
const URL_15_301 = `${ARS}15/00301.htm`;
const URL_15_1442 = `${ARS}15/01442.htm`;
const URL_1_243 = `${ARS}1/00243.htm`;
const URL_CONST_5_1 = `${CONST}5/1.htm`;
const URL_LAWS_2024_1 = 'https://www.azleg.gov/legtext/56leg/2R/laws/0001.htm';
const URL_CANVASS_2026 =
  'https://greenlee.az.gov/wp-content/uploads/2020/07/2026-Primary-Canvass.pdf';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** A day that falls on a weekend or a holiday moves to the next business day. */
function moved(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', holidays(yearOf(d)));
}

const FIVE_PM: LocalTime = '17:00';

// ---------------------------------------------------------------------------------------------
// Dates of the elections.

const GENERAL_DAY = cite(
  'A.R.S. § 16-211',
  URL_16_211,
  'On the first Tuesday after the first Monday in November of every even-numbered year, a general election shall be held for the election of representatives in Congress, members of the legislature, and state, county and precinct officers',
  SERVED_FROM,
);
const SCHOOL_DAY = cite(
  'A.R.S. § 15-424(A)',
  URL_15_424,
  'A regular election shall be held for each school district at the time and place, and in the manner, of general elections as provided in title 16.',
  SERVED_FROM,
);
const COLLEGE_DAY = cite(
  'A.R.S. § 15-1442(B)',
  URL_15_1442,
  'Members of the district board shall be elected at the time and place, and in the manner, of general elections as provided in title 16.',
  SERVED_FROM,
);
const PRIMARY_AUGUST = cite(
  'A.R.S. § 16-201 (before Laws 2026, ch. 1; web.archive.org capture 20251218042943)',
  URL_16_201,
  'A primary election shall be held on the first Tuesday in August in any year in which a general election or special election is held and at which candidates for public office are to be elected.',
  SERVED_FROM,
  BEFORE_2026_ACT,
);
const PRIMARY_2024 = cite(
  'Laws 2024, ch. 1, § 20 (HB 2785)',
  URL_LAWS_2024_1,
  'Notwithstanding section 16-204, Arizona Revised Statutes, as amended by this act, and any other law, the 2024 primary election shall be held on July 30, 2024.',
  ACT_2024_FROM,
  ACT_2024_TO,
);
const PRIMARY_JULY = cite(
  'A.R.S. § 16-201 (Laws 2026, ch. 1, § 2)',
  URL_16_201,
  'A primary election shall be held on the second to last Tuesday in July in any year in which a general election or special election is held and at which candidates for public office are to be elected.',
  ACT_2026_FROM,
);

/**
 * The primary of an even year and the text that dates it: the first Tuesday in August before Laws
 * 2026, ch. 1, except 2024's July 30 under Laws 2024, ch. 1, § 20; the second to last Tuesday in
 * July from 2026 on.
 */
export function primaryOf(year: number): { readonly date: IsoDate; readonly citation: Citation } {
  if (year === 2024) {
    return { date: '2024-07-30', citation: PRIMARY_2024 };
  }
  if (year < yearOf(ACT_2026_FROM)) {
    return { date: nthWeekdayOfMonth(year, 8, TUESDAY, 1), citation: PRIMARY_AUGUST };
  }
  return { date: daysBefore(nthWeekdayOfMonth(year, 7, TUESDAY, -1), 7), citation: PRIMARY_JULY };
}

/**
 * The parties that held a primary in 2026: Greenlee County's official canvass of the 21 July 2026
 * primary counts Republican, Democratic, Libertarian, Green and No Labels ballots, each with its
 * contest for the Superintendent of Public Instruction. A later year takes 2026's parties until a
 * newer canvass is read; no earlier year's list was read, so earlier years have no primary contests.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2026, ['republican', 'democratic', 'libertarian', 'green', 'no_labels']],
]);
const LAST_LISTED_YEAR = 2026;
const PARTIES_LISTED = cite(
  'Greenlee County, Official Canvass of the July 21, 2026 Primary Election',
  URL_CANVASS_2026,
  'Ballots Cast - Republican',
  ACT_2026_FROM,
);

function partiesOf(year: number): readonly string[] {
  return year >= LAST_LISTED_YEAR ? (PRIMARY_PARTIES.get(LAST_LISTED_YEAR) ?? []) : [];
}

function general(year: number, dateCitation: Citation): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation,
    electsOutright: false,
  };
}

function boardContests(year: number, dateCitation: Citation): readonly ContestOut[] {
  return year >= FIRST_YEAR && year % 2 === 0 ? [general(year, dateCitation)] : [];
}

function partisanContests(year: number): readonly ContestOut[] {
  if (year < FIRST_YEAR || year % 2 !== 0) {
    return [];
  }
  const primary = primaryOf(year);
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary.date,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    general(year, GENERAL_DAY),
  ];
}

// ---------------------------------------------------------------------------------------------
// The nonpartisan nomination paper and the write-in nomination paper of a board candidate.

const NONPARTISAN_WINDOW = cite(
  'A.R.S. § 16-311(B)',
  URL_16_311,
  "Any person desiring to become a candidate at any nonpartisan election and to have the person's name printed on the official ballot shall be at the time of filing a qualified elector of the county, city, town or district and, not less than one hundred twenty nor more than one hundred fifty days before the election, shall sign and cause to be filed a nomination paper",
  SERVED_FROM,
);
const LAST_DAY_HOLIDAY = cite(
  'A.R.S. § 1-243(A)',
  URL_1_243,
  'the time in which an act is required to be done shall be computed by excluding the first day and including the last day, unless the last day is a holiday, and then it is also excluded.',
  SERVED_FROM,
);
/**
 * A last day for filing: the day the section's count gives, cited to it, or, when that day is a
 * holiday, the next business day, cited to 1-243(A).
 */
function lastDay(d: IsoDate, rule: Citation, holidays: StateHolidays): Computed<IsoDate> {
  const day = moved(d, holidays);
  return computed(day, day === d ? rule : LAST_DAY_HOLIDAY);
}

const FILES_WITH_SCHOOL_SUPERINTENDENT = cite(
  'A.R.S. § 16-311(F)',
  URL_16_311,
  'The nomination paper of a candidate for school district office shall be filed with the county school superintendent not later than 5:00 p.m. on the last date for filing.',
  SERVED_FROM,
);
const FILES_WITH_COUNTY_OFFICER = cite(
  'A.R.S. § 15-1442(A)',
  URL_15_1442,
  'Candidates for the district board must file nominating petitions, conforming to section 16-314, with the appropriate county officer.',
  SERVED_FROM,
);
const FILES_WITH_COUNTY_ELECTIONS = cite(
  'A.R.S. § 16-311(F)',
  URL_16_311,
  'The nomination paper of a candidate for superior court judge or for a county, district and precinct office for which the electors of a county or a subdivision of a county other than an incorporated city or town are entitled to vote shall be filed with the county elections officer not later than 5:00 p.m. on the last date for filing as prescribed by subsection A of this section.',
  SERVED_FROM,
);
const SCHOOL_SIGNERS = cite(
  'A.R.S. § 16-322(A)(12)',
  URL_16_322,
  'If for a candidate for a governing board of a school district or a career technical education district, at least one-half of one percent of the total voter registration in the school district or career technical education district if the board members are elected at large',
  SERVED_FROM,
);
const COLLEGE_SIGNERS = cite(
  'A.R.S. § 16-322(A)(5)',
  URL_16_322,
  'If for a candidate for a community college district, at least one-quarter of one percent but not more than ten percent of the total voter registration in the precinct as established pursuant to section 15-1441.',
  SERVED_FROM,
);
const WRITE_IN_OPENS = cite(
  'A.R.S. § 16-312(B)',
  URL_16_312,
  'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election',
  SERVED_FROM,
);
const WRITE_IN_CANCELABLE = cite(
  'A.R.S. § 16-312(B)(2)',
  URL_16_312,
  'A candidate running as a write-in candidate for an election that may be canceled pursuant to section 16-410 shall file the nomination paper not later than 5:00 p.m. on the one hundred sixth day before the election.',
  SERVED_FROM,
);
const WRITE_IN_SAME_OFFICER = cite(
  'A.R.S. § 16-312(C)',
  URL_16_312,
  'The write-in filing procedure shall be in the same manner as prescribed in section 16-311.',
  SERVED_FROM,
);

function boardFiling(office: OfficeRef): {
  readonly whereToFile: Computed<string>;
  readonly signatures: Computed<SignatureRule>;
  readonly hour: Citation;
} {
  if (office.officeTypeId === 'community-college-board') {
    return {
      whereToFile: computed(
        'the county officer for the community college district',
        FILES_WITH_COUNTY_OFFICER,
      ),
      signatures: computed<SignatureRule>(
        { kind: 'percent_of_registered', percent: 0.25 },
        COLLEGE_SIGNERS,
      ),
      hour: FILES_WITH_COUNTY_ELECTIONS,
    };
  }
  return {
    whereToFile: computed('the county school superintendent', FILES_WITH_SCHOOL_SUPERINTENDENT),
    signatures: computed<SignatureRule>(
      { kind: 'percent_of_registered', percent: 0.5 },
      SCHOOL_SIGNERS,
    ),
    hour: FILES_WITH_SCHOOL_SUPERINTENDENT,
  };
}

const NO_FEE: Citation = {
  citation: 'Ariz. Const. art. VII, § 14',
  sourceUrl: 'https://www.azleg.gov/const/7/14.htm',
  quote:
    'No fee shall ever be required in order to have the name of any candidate placed on the official ballot for any election or primary.',
  validFrom: '1912-02-14',
  validTo: null,
};

function boardTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    year < FIRST_YEAR ||
    year % 2 !== 0 ||
    contest.date !== novemberElectionDay(year)
  ) {
    return [];
  }
  // The 150th day before a Tuesday is a Saturday and opens the window as it falls; the 120th is a
  // Monday and the 106th a Monday, each moved off a holiday (1-243(A)).
  const filing = boardFiling(office);
  const closes = lastDay(daysBefore(contest.date, 120), NONPARTISAN_WINDOW, holidays);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(daysBefore(contest.date, 150), NONPARTISAN_WINDOW),
      closesOn: closes,
      closesTime: computed(FIVE_PM, filing.hour),
      petitionOpens: null,
      // The petitions are filed with the nomination paper (15-422(A)).
      petitionDue: closes,
      fee: computed({ kind: 'none' }, NO_FEE),
      signatures: filing.signatures,
      alternatives: [],
      whereToFile: filing.whereToFile,
      // No withdrawal section was read: not known yet.
      withdrawalDeadline: null,
    },
    {
      track: 'write_in',
      opensOn: computed(daysBefore(contest.date, 150), WRITE_IN_OPENS),
      closesOn: lastDay(daysBefore(contest.date, 106), WRITE_IN_CANCELABLE, holidays),
      closesTime: computed(FIVE_PM, WRITE_IN_CANCELABLE),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, NO_FEE),
      signatures: computed({ kind: 'none' }, WRITE_IN_CANCELABLE),
      alternatives: [],
      whereToFile: computed(filing.whereToFile.value, WRITE_IN_SAME_OFFICER),
      withdrawalDeadline: null,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The partisan Superintendent of Public Instruction and county superintendents of schools.

const PARTY_WINDOW = cite(
  'A.R.S. § 16-311(A)',
  URL_16_311,
  "Any person desiring to become a candidate at a primary election for a political party and to have the person's name printed on the official ballot shall be a qualified elector of the party and, not less than one hundred twenty nor more than one hundred fifty days before the primary election, shall sign and cause to be filed a nomination paper",
  SERVED_FROM,
);
const INDEPENDENT_WINDOW = cite(
  'A.R.S. § 16-341(C)',
  URL_16_341,
  'Except for candidates for the office of presidential elector filed pursuant to this section, the petition shall be filed not less than one hundred twenty days nor more than one hundred fifty days before the primary election.',
  SERVED_FROM,
);
const FILES_WITH_SECRETARY = cite(
  'A.R.S. § 16-311(E)',
  URL_16_311,
  'The nomination paper of a candidate for the office of United States senator or representative in Congress, for the office of presidential elector or for a state office, including a member of the legislature, or for any other office for which the electors of the entire state or a subdivision of the state greater than a county are entitled to vote, shall be filed with the secretary of state not later than 5:00 p.m. on the last date for filing.',
  SERVED_FROM,
);
const WRITE_IN_FORTIETH = cite(
  'A.R.S. § 16-312(B) (before Laws 2025, ch. 18; web.archive.org capture 20220221182537)',
  URL_16_312,
  'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election and not later than 5:00 p.m. on the fortieth day before the election',
  SERVED_FROM,
  WRITE_IN_40_TO,
);
const WRITE_IN_SIXTIETH = cite(
  'A.R.S. § 16-312(B) (Laws 2025, ch. 18)',
  URL_16_312,
  'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election and not later than 5:00 p.m. on the sixtieth day before the election',
  WRITE_IN_60_FROM,
);

/** The write-in deadline before an election: the fortieth day until Laws 2025, ch. 18, then the sixtieth. */
function writeInDays(election: IsoDate): { readonly days: number; readonly citation: Citation } {
  return election >= WRITE_IN_60_FROM
    ? { days: 60, citation: WRITE_IN_SIXTIETH }
    : { days: 40, citation: WRITE_IN_FORTIETH };
}

function partisanOfficer(office: OfficeRef): Computed<string> {
  return office.jurisdictionKind === 'county'
    ? computed('the county elections officer', FILES_WITH_COUNTY_ELECTIONS)
    : computed('the secretary of state', FILES_WITH_SECRETARY);
}

function partisanWriteIn(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut {
  const { days, citation } = writeInDays(election);
  return {
    track: 'write_in',
    // The 150th day before a Tuesday is a Saturday; the published calendars open the filing on the
    // Monday after.
    opensOn: computed(moved(daysBefore(election, 150), holidays), citation),
    closesOn: lastDay(daysBefore(election, days), citation, holidays),
    closesTime: computed(FIVE_PM, citation),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, citation),
    alternatives: [],
    whereToFile: computed(partisanOfficer(office).value, WRITE_IN_SAME_OFFICER),
    withdrawalDeadline: null,
  };
}

function partisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (year < FIRST_YEAR || year % 2 !== 0) {
    return [];
  }
  const primary = primaryOf(year).date;
  // The window opens on the 150th day before the primary, a Saturday, which the published calendars
  // open on the Monday after; it closes on the 120th, a Monday, moved off a holiday (1-243(A)).
  const opens = moved(daysBefore(primary, 150), holidays);
  const closes = daysBefore(primary, 120);
  const officer = partisanOfficer(office);
  if (contest.kind === 'primary' && contest.date === primary) {
    const closesOn = lastDay(closes, PARTY_WINDOW, holidays);
    return [
      {
        track: 'party_primary',
        opensOn: computed(opens, PARTY_WINDOW),
        closesOn,
        closesTime: computed(FIVE_PM, officer.citation),
        petitionOpens: null,
        // The nomination petitions are filed with the nomination paper.
        petitionDue: closesOn,
        fee: computed({ kind: 'none' }, NO_FEE),
        // 16-322(A) counts a share of the qualified signers, which needs the registration counts.
        signatures: null,
        alternatives: [],
        whereToFile: officer,
        withdrawalDeadline: null,
      },
      partisanWriteIn(office, primary, holidays),
    ];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    const closesOn = lastDay(closes, INDEPENDENT_WINDOW, holidays);
    return [
      {
        track: 'independent',
        opensOn: computed(opens, INDEPENDENT_WINDOW),
        closesOn,
        closesTime: computed(FIVE_PM, officer.citation),
        petitionOpens: null,
        petitionDue: closesOn,
        fee: computed({ kind: 'none' }, NO_FEE),
        // 16-341(E): three percent of the voters registered outside the qualified parties.
        signatures: null,
        alternatives: [],
        whereToFile: officer,
        withdrawalDeadline: null,
      },
      partisanWriteIn(office, contest.date, holidays),
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// Run plans.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

const BOARD_ELIGIBLE = cite(
  'A.R.S. § 15-421(C)',
  URL_15_421,
  'A person is eligible for election to the office of governing board member if all of the following apply:',
  SERVED_FROM,
);
const BOARD_PETITIONS = cite(
  'A.R.S. § 15-422(A)',
  URL_15_422,
  'Nominating petitions shall be filed with the county school superintendent as prescribed by title 16, chapter 3. Nominating petitions shall be signed by a number of qualified electors of the district as provided in section 16-322.',
  SERVED_FROM,
);
const PARTY_NOMINATES = cite(
  'A.R.S. § 16-301(A)',
  URL_16_301,
  'At a primary election, each political party entitled and intending to make nominations for the ensuing general or special election, if it desires to have the names of its candidates printed on the official ballot at that general or special election, shall nominate its candidates for all elective, senatorial, congressional, state, judicial, county and precinct offices to be filled at such election except as provided in section 16-344.',
  SERVED_FROM,
);
const INDEPENDENT_NOMINATED = cite(
  'A.R.S. § 16-341(A)',
  URL_16_341,
  'Any qualified elector who is not a registered member of a political party that is recognized pursuant to this title may be nominated as a candidate for public office otherwise than by primary election or by party committee pursuant to this section.',
  SERVED_FROM,
);
const COUNTY_SUPERINTENDENT_ELIGIBLE = cite(
  'A.R.S. § 15-301(A)',
  URL_15_301,
  'A person is eligible for election as county school superintendent if the person holds a basic or standard certificate to teach in the schools of this state.',
  SERVED_FROM,
);
const STATE_SUPERINTENDENT = cite(
  'Ariz. Const. art. 5, § 1(A)',
  URL_CONST_5_1,
  'The executive department shall consist of the governor, lieutenant governor, secretary of state, attorney general, state treasurer and superintendent of public instruction',
  SERVED_FROM,
);

/** The generic steps in the generic order with their generic `when`, anchors and form kinds. */
const BOARD_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], note(BOARD_ELIGIBLE)),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], note(BOARD_PETITIONS)),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(NONPARTISAN_WINDOW)),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], note(FILES_WITH_SCHOOL_SUPERINTENDENT)),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  // No section read requires a notarized paper or a paid notice of the candidate.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function partisanPlan(
  filer: 'party_primary' | 'independent',
  eligible: Citation,
  files: Citation,
): RunPlanTemplate {
  const independent = filer === 'independent';
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], note(eligible)),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        note(independent ? INDEPENDENT_NOMINATED : PARTY_NOMINATES),
      ),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        note(independent ? INDEPENDENT_WINDOW : PARTY_WINDOW),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], note(files)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const STATE_PLANS = {
  party_primary: partisanPlan('party_primary', STATE_SUPERINTENDENT, FILES_WITH_SECRETARY),
  independent: partisanPlan('independent', STATE_SUPERINTENDENT, FILES_WITH_SECRETARY),
} as const;
const COUNTY_PLANS = {
  party_primary: partisanPlan(
    'party_primary',
    COUNTY_SUPERINTENDENT_ELIGIBLE,
    FILES_WITH_COUNTY_ELECTIONS,
  ),
  independent: partisanPlan(
    'independent',
    COUNTY_SUPERINTENDENT_ELIGIBLE,
    FILES_WITH_COUNTY_ELECTIONS,
  ),
} as const;

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < SERVED_FROM) {
    return null;
  }
  if (officeTypeId === 'school-board' || officeTypeId === 'community-college-board') {
    return track === 'nonpartisan' ? BOARD_PLAN : null;
  }
  const plans =
    officeTypeId === 'state-education-board'
      ? STATE_PLANS
      : officeTypeId === 'school-superintendent'
        ? COUNTY_PLANS
        : null;
  if (plans === null) {
    return null;
  }
  if (track === 'party_primary' || track === 'independent') {
    return plans[track];
  }
  return null;
}

/** The parties citation, for a test that reads where the party list comes from. */
export const AZ_SCHOOL_PRIMARY_PARTIES: Computed<readonly string[]> = computed(
  partiesOf(LAST_LISTED_YEAR),
  PARTIES_LISTED,
);

export const azSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [AZ_SCHOOL_BOARD, AZ_SCHOOL_COLLEGE, AZ_SCHOOL_PARTISAN],
  trackSets: [AZ_SCHOOL_BOARD, AZ_SCHOOL_PARTISAN],
  runPlanOfficeTypes: [
    'school-board',
    'community-college-board',
    'state-education-board',
    'school-superintendent',
  ],
  contests: ({ office, year }) => {
    if (office.schedule === AZ_SCHOOL_BOARD) {
      return boardContests(year, SCHOOL_DAY);
    }
    if (office.schedule === AZ_SCHOOL_COLLEGE) {
      return boardContests(year, COLLEGE_DAY);
    }
    if (office.schedule === AZ_SCHOOL_PARTISAN) {
      return partisanContests(year);
    }
    throw new RangeError(`az schools: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet === AZ_SCHOOL_BOARD) {
      return boardTracks(office, contest, holidays);
    }
    if (office.trackSet === AZ_SCHOOL_PARTISAN) {
      return partisanTracks(office, contest, holidays);
    }
    throw new RangeError(`az schools: unknown track set ${office.trackSet}`);
  },
  // 15-426(B) sets a latest day for the canvass (within thirty days), not a computable date (D-322).
  certificationDate: () => null,
  runPlan: runPlanFor,
};
