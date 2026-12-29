// Montana's school and education boards (D-950). School district trustees are elected every year
// on the regular school election day, the first Tuesday after the first Monday in May (MCA
// 20-20-105(1), 20-3-301(1)); a candidate files a declaration of intent with the district clerk
// and a write-in candidate a declaration of intent by its own deadline (20-3-305). An election the
// trustees cancel by acclamation (20-3-313) keeps its contest: the filing deadlines decide it. The
// county superintendent of schools is a partisan county office elected at the even-year general
// election (20-3-201, 13-1-104(2)(b)) after the June primary (13-1-107(1)). The Board of Public
// Education and the Board of Regents are appointed (Mont. Const. art. X, § 9), and the elected
// Superintendent of Public Instruction has no office here while its entry is held.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { mtLocalCertification, mtSchoolCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  LocalTime,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'MT';
const MCA = 'https://mca.legmt.gov/bills/mca/';

/** The regular school election of every district, each year in May. */
export const MT_SCHOOL_TRUSTEE = 'mt_school_trustee';
/**
 * A partisan school office, as schedule and track set: the even-year party primaries and general
 * election, and the declaration for nomination, independent petition and write-in declaration.
 * Which even years an office is elected in follows from its template's stagger group.
 */
export const MT_SCHOOL_PARTISAN = 'mt_school_partisan';

/** The first year whose school election the part serves: the earliest calendar it reproduces. */
const FIRST_SERVED_YEAR = 2024;
const SERVED_FROM: IsoDate = '2024-01-01';
/** 2025 HB 406 (ch. 652) names no date, so it took effect on 1 October 2025 (1-2-201(1)(a)). */
const HB_406_FROM: IsoDate = '2025-10-01';
const BEFORE_HB_406: IsoDate = '2025-09-30';
/** 2025 HB 207 (ch. 643) took effect on approval; the part serves it from the 2026 cycle on. */
const PARTISAN_FROM: IsoDate = '2026-01-01';

const OPI_2025 =
  'https://beaverheadcountymt.gov/wp-content/uploads/2025/03/OPI-School-District-Election-Calendar-2025.pdf';
const YELLOWSTONE = 'https://www.yellowstonecountymt.gov/elections/candidates/';

const URL_20_3_305 = `${MCA}title_0200/chapter_0030/part_0030/section_0050/0200-0030-0030-0050.html`;
const URL_20_20_105 = `${MCA}title_0200/chapter_0200/part_0010/section_0050/0200-0200-0010-0050.html`;
const URL_13_1_104 = `${MCA}title_0130/chapter_0010/part_0010/section_0040/0130-0010-0010-0040.html`;
const URL_13_1_107 = `${MCA}title_0130/chapter_0010/part_0010/section_0070/0130-0010-0010-0070.html`;
const URL_13_10_201 = `${MCA}title_0130/chapter_0100/part_0020/section_0010/0130-0100-0020-0010.html`;
const URL_13_10_202 = `${MCA}title_0130/chapter_0100/part_0020/section_0020/0130-0100-0020-0020.html`;
const URL_13_10_211 = `${MCA}title_0130/chapter_0100/part_0020/section_0110/0130-0100-0020-0110.html`;
const URL_13_10_501 = `${MCA}title_0130/chapter_0100/part_0050/section_0010/0130-0100-0050-0010.html`;
const URL_13_10_502 = `${MCA}title_0130/chapter_0100/part_0050/section_0020/0130-0100-0050-0020.html`;
const URL_13_10_503 = `${MCA}title_0130/chapter_0100/part_0050/section_0030/0130-0100-0050-0030.html`;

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

// ---------------------------------------------------------------------------------------------
// Dates of the elections.

const REGULAR_DAY = cite(
  'MCA 20-20-105(1)',
  URL_20_20_105,
  'Except as provided in subsection (5), the first Tuesday after the first Monday in May of each year is the regular school election day.',
  SERVED_FROM,
);
const PRIMARY_DAY = cite(
  'MCA 13-1-107(1)',
  URL_13_1_107,
  'On the first Tuesday after the first Monday in June preceding a general election held in an even-numbered year, a primary election must be held throughout the state.',
  PARTISAN_FROM,
);
const GENERAL_DAY = cite(
  'MCA 13-1-104(1), (2)(b)',
  URL_13_1_104,
  'A general election must be held throughout the state on the first Tuesday after the first Monday in November.',
  PARTISAN_FROM,
);

/** The first Tuesday after the first Monday in May (20-20-105(1)). */
export function regularSchoolElectionDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY);
}

/** The first Tuesday after the first Monday in June of an even year (13-1-107(1)). */
function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

/**
 * The parties that held a primary for the county superintendent of schools: the Sweet Grass
 * County Elections office's official results of the 2 June 2026 primary list the office under the
 * Republican, Libertarian and Democratic primaries. A later year takes the last listed year's
 * parties until a newer list is read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2026, ['democratic', 'libertarian', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

function trusteeContests(year: number): readonly ContestOut[] {
  if (year < FIRST_SERVED_YEAR) {
    return [];
  }
  return [
    {
      date: regularSchoolElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: REGULAR_DAY,
      electsOutright: false,
    },
  ];
}

function partisanContests(year: number): readonly ContestOut[] {
  if (year % 2 !== 0 || year < yearOf(PARTISAN_FROM)) {
    return [];
  }
  const primary = primaryDay(year);
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The trustee's declaration of intent and the write-in declaration (20-3-305).

const FIVE_PM: LocalTime = '17:00';

type TrusteeRule = {
  readonly opens: (election: IsoDate) => Computed<IsoDate>;
  readonly closes: (election: IsoDate) => Computed<IsoDate>;
  readonly withdraws: (election: IsoDate, holidays: StateHolidays) => Computed<IsoDate>;
  readonly writeIn: (election: IsoDate, holidays: StateHolidays) => Computed<IsoDate>;
  readonly writeInTime: Citation;
  readonly whereToFile: Computed<string>;
  readonly writeInWhereToFile: Computed<string>;
  readonly fee: Computed<FeeRule> | null;
};

// Before HB 406: the text the Office of Public Instruction's 2025 calendar applies, and the words
// HB 406 struck from 20-3-305 and 20-20-401.
const OLD_WINDOW = cite(
  'MCA 13-10-201, 20-3-305 (before 2025 HB 406), Office of Public Instruction School Election Calendar 2025',
  OPI_2025,
  'No earlier than 145 days, or later than 40 days before',
  SERVED_FROM,
  BEFORE_HB_406,
);
const URL_20_3_305_2023 =
  'https://archive.legmt.gov/bills/2023/mca/title_0200/chapter_0030/part_0030/section_0050/0200-0030-0030-0050.html';
const OLD_FORTY_DAYS = cite(
  'MCA 20-3-305(2)(a) (2023)',
  URL_20_3_305_2023,
  'a declaration of intent to be a candidate must be submitted to the clerk of the district at least 40 days before the regular school election day at which the person is to be a candidate.',
  SERVED_FROM,
  BEFORE_HB_406,
);
const OLD_WRITE_IN = cite(
  'MCA 20-3-305(2)(b) (2023)',
  URL_20_3_305_2023,
  'A person seeking to become a write-in candidate for a trustee position shall file a declaration of intent no later than 5 p.m. on the day before the ballot certification deadline in',
  SERVED_FROM,
  BEFORE_HB_406,
);
const OLD_FILES_WITH_CLERK = OLD_FORTY_DAYS;
const OLD_WITHDRAWAL = cite(
  'MCA 20-3-305(3)(b) (2023)',
  URL_20_3_305_2023,
  'A candidate may not withdraw after 5 p.m. the day before the ballot certification deadline in',
  SERVED_FROM,
  BEFORE_HB_406,
);
const OLD_WRITE_IN_CLERK = cite(
  'MCA 20-3-305(2)(b) (before 2025 HB 406), Office of Public Instruction School Election Calendar 2025',
  OPI_2025,
  'Deadline for write-in candidate for a trustee position on a school board to file Declaration of Intent (must be filed with the district clerk, regardless of who is running the election).',
  SERVED_FROM,
  BEFORE_HB_406,
);

const NEW_WINDOW = cite(
  'MCA 20-3-305(2)(a)',
  URL_20_3_305,
  'a declaration of intent to be a candidate must be submitted to the clerk of the district no sooner than 145 days and no later than 85 days before the regular school election day at which the person is to be a candidate.',
  HB_406_FROM,
);
const NEW_WITHDRAWAL = cite(
  'MCA 20-3-305(3)(b)',
  URL_20_3_305,
  'A candidate may not withdraw after 5 p.m. on the candidate filing deadline provided in subsection (2)(a).',
  HB_406_FROM,
);
const NEW_WRITE_IN = cite(
  'MCA 20-3-305(2)(b)',
  URL_20_3_305,
  'A person seeking to become a write-in candidate for a trustee position shall file a declaration of intent no later than 5 p.m. on the 65th day before the election.',
  HB_406_FROM,
);
const NEW_WRITE_IN_CLERK = cite(
  'MCA 13-10-211(1)',
  URL_13_10_211,
  'The declaration of intent must be filed with the secretary of state or election administrator, depending on where a declaration of nomination for the desired office is required to be filed under 13-10-201, or with the school district clerk for a school district office.',
  HB_406_FROM,
);
const OLD_NO_TRUSTEE_FEE = cite(
  'MCA 20-3-311; MCA 13-10-202(6)',
  'https://archive.legmt.gov/bills/mca/title_0200/chapter_0030/part_0030/section_0110/0200-0030-0030-0110.html',
  'The members of the trustees of any district may not receive compensation for their services as trustees … (6) for officers of political parties, presidential electors, and officers who receive no salary or fees, no filing fee is required.',
  SERVED_FROM,
  BEFORE_HB_406,
);
const NO_TRUSTEE_FEE = cite(
  'Yellowstone County Elections, Candidate Filing, School District Elections',
  YELLOWSTONE,
  'There are no fees required to file for these positions.',
  HB_406_FROM,
);

const TRUSTEE_RULES: readonly Versioned<TrusteeRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_HB_406,
    rule: {
      // 145 days before a Tuesday is a Thursday; 40 days before it is a Thursday.
      opens: (election) => computed(daysBefore(election, 145), OLD_WINDOW),
      closes: (election) => computed(daysBefore(election, 40), OLD_FORTY_DAYS),
      // The ballot was certified not less than 30 days before the election, a Sunday, so on the
      // business day before it; the write-in and withdrawal deadline is the day before that.
      withdraws: (election, holidays) =>
        computed(oldCertificationEve(election, holidays), OLD_WITHDRAWAL),
      writeIn: (election, holidays) =>
        computed(oldCertificationEve(election, holidays), OLD_WRITE_IN),
      writeInTime: OLD_WRITE_IN,
      whereToFile: computed('the clerk of the district', OLD_FILES_WITH_CLERK),
      writeInWhereToFile: computed('the clerk of the district', OLD_WRITE_IN_CLERK),
      fee: computed({ kind: 'none' }, OLD_NO_TRUSTEE_FEE),
    },
  },
  {
    validFrom: HB_406_FROM,
    validTo: null,
    rule: {
      // 145 days before a Tuesday is a Thursday; 85 days before it is a Monday.
      opens: (election) => computed(daysBefore(election, 145), NEW_WINDOW),
      closes: (election) => computed(daysBefore(election, 85), NEW_WINDOW),
      withdraws: (election) => computed(daysBefore(election, 85), NEW_WITHDRAWAL),
      // 65 days before a Tuesday is always a Sunday: the act is done on the next business day
      // (1-1-307).
      writeIn: (election, holidays) =>
        computed(
          roll(daysBefore(election, 65), 'next_business_day', holidays(yearOf(election))),
          NEW_WRITE_IN,
        ),
      writeInTime: NEW_WRITE_IN,
      whereToFile: computed('the clerk of the district', NEW_WINDOW),
      writeInWhereToFile: computed('the school district clerk', NEW_WRITE_IN_CLERK),
      fee: computed<FeeRule>({ kind: 'none' }, NO_TRUSTEE_FEE),
    },
  },
];

/**
 * The day before the old ballot certification deadline: the calendar's "Not less than 30 days
 * before" certification falls on a Sunday and is done on the business day before it.
 */
function oldCertificationEve(election: IsoDate, holidays: StateHolidays): IsoDate {
  const certification = roll(
    daysBefore(election, 30),
    'previous_business_day',
    holidays(yearOf(election)),
  );
  return daysBefore(certification, 1);
}

/**
 * A community college district's trustee files the declaration of candidacy with the county
 * election administrator, in the period of 20-3-305(2) (20-15-221(4)); where a write-in files is
 * not stated in the sections read.
 */
const COLLEGE_FILES_WITH_ADMINISTRATOR = cite(
  'MCA 20-15-221(4)',
  `${MCA}title_0200/chapter_0150/part_0020/section_0210/0200-0150-0020-0210.html`,
  '(4) Candidates for the office of trustee shall file their declarations of candidacy with the county election administrator within the time period specified in 20-3-305 (2).',
  '2024-01-01',
);

function trusteeTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    year < FIRST_SERVED_YEAR ||
    contest.date !== regularSchoolElectionDay(year)
  ) {
    return [];
  }
  const rule = selectVersion(TRUSTEE_RULES, contest.date);
  const college = office.officeTypeId === 'community-college-board';
  const closes = rule.closes(contest.date);
  const writeInCloses = rule.writeIn(contest.date, holidays);
  return [
    {
      track: 'nonpartisan',
      opensOn: rule.opens(contest.date),
      closesOn: closes,
      // 20-3-305(2)(a) states no hour for the declaration itself.
      closesTime: null,
      petitionOpens: null,
      petitionDue: null,
      fee: rule.fee,
      signatures: computed({ kind: 'none' }, closes.citation),
      alternatives: [],
      whereToFile: college
        ? computed('the county election administrator', COLLEGE_FILES_WITH_ADMINISTRATOR)
        : rule.whereToFile,
      withdrawalDeadline: rule.withdraws(contest.date, holidays),
    },
    {
      track: 'write_in',
      opensOn: null,
      closesOn: writeInCloses,
      closesTime: computed(FIVE_PM, rule.writeInTime),
      petitionOpens: null,
      petitionDue: null,
      fee: rule.fee,
      signatures: computed({ kind: 'none' }, rule.writeInTime),
      alternatives: [],
      whereToFile: college ? null : rule.writeInWhereToFile,
      withdrawalDeadline: null,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The partisan county superintendent of schools (Title 13, chapter 10, as 2025 HB 207 left it).

const DECLARATION_WINDOW = cite(
  'MCA 13-10-201(7)',
  URL_13_10_201,
  "Except as provided in 13-10-211, a candidate's declaration for nomination must be filed no sooner than 105 days before the election and no later than 5 p.m., 90 days before the date of the primary election.",
  PARTISAN_FROM,
);
const FILES_WITH_ADMINISTRATOR = cite(
  'MCA 13-10-201(2)(b)',
  URL_13_10_201,
  '(b) the election administrator for a county, municipal, precinct, or district office (other than a member of the legislature or a judge of the district court) to be voted for in only one county.',
  PARTISAN_FROM,
);
const FILES_WITH_SECRETARY = cite(
  'MCA 13-10-201(2)(a)',
  URL_13_10_201,
  '(a) the secretary of state for placement of a name on the ballot for the presidential preference primary, a congressional office, a state or district office to be voted for in more than one county, a member of the legislature, or a judge of the district court; or',
  PARTISAN_FROM,
);
const COUNTY_FEE = cite(
  'MCA 13-10-202(2)',
  URL_13_10_202,
  '(2) for county offices having an annual salary of more than $2,500, 0.5% of the total annual salary;',
  PARTISAN_FROM,
);
const STATE_FEE = cite(
  'MCA 13-10-202(4)',
  URL_13_10_202,
  '(4) for other offices having an annual salary of more than $2,500, 1% of the total annual salary;',
  PARTISAN_FROM,
);
const INDEPENDENT = cite(
  'MCA 13-10-501(1)',
  URL_13_10_501,
  'nominations for public office by an independent candidate or a political party that does not meet the requirements of 13-10-601 may be made by filing a declaration of intent and paying the filing fee in accordance with 13-10-201 and by circulating a petition for nomination.',
  PARTISAN_FROM,
);
const INDEPENDENT_SIGNERS = cite(
  'MCA 13-10-502(2)(b)',
  URL_13_10_502,
  '(b) For legislative districts and other races not included in subsection (2)(a), the number of signatures must be 4% or more of the total vote cast for the successful candidate for the same office at the last general election.',
  PARTISAN_FROM,
);
const STATEWIDE_SIGNERS = cite(
  'MCA 13-10-502(2)(a)',
  URL_13_10_502,
  '(a) For statewide and federal offices, the number of signatures must be 4% or more of the total vote cast for the successful candidate for the same office at the last general election.',
  PARTISAN_FROM,
);
const PETITION_BEFORE_PRIMARY = cite(
  'MCA 13-10-503(2)',
  URL_13_10_503,
  'each petition for nomination must be filed before the scheduled primary election or the filing deadline for the special or general election if a primary election is not scheduled.',
  PARTISAN_FROM,
);
const PETITIONS_A_WEEK_BEFORE = cite(
  'MCA 13-10-503(1)(a)',
  URL_13_10_503,
  'Petitions must be submitted, at least 1 week before the deadline for filing, to the election administrator in the county where the signer resides for verification and certification by the procedures provided in 13-27-303 through 13-27-306 .',
  PARTISAN_FROM,
);
const PARTISAN_WRITE_IN = cite(
  'MCA 13-10-211(1)',
  URL_13_10_211,
  'the declaration must be filed no later than 5 p.m. on the 90th day before the election',
  PARTISAN_FROM,
);
const PARTISAN_DECLARATION_ONLY = cite(
  'MCA 13-10-201(3)',
  URL_13_10_201,
  '(3) Each candidate shall sign the declaration and send with it the required filing fee or, in the case of an indigent candidate, send with it the documents required by 13-10-203.',
  PARTISAN_FROM,
);
const PARTISAN_INDIGENT_PETITION = cite(
  'MCA 13-10-203(2)(b)',
  `${MCA}title_0130/chapter_0100/part_0020/section_0030/0130-0100-0020-0030.html`,
  '(2) from a candidate for nomination, a statement that the candidate is unable to pay the filing fee and a written petition for nomination as a candidate that meets the following requirements: ... (b) the petition contains signatures numbering 5% or more of the total vote cast for the successful candidate for the same office at the last general election;',
  PARTISAN_FROM,
);
const PARTISAN_WITHDRAWAL = cite(
  'MCA 13-10-325(1)(b)',
  `${MCA}title_0130/chapter_0100/part_0030/section_0250/0130-0100-0030-0250.html`,
  '(b) A candidate may not withdraw after the candidate filing deadline established in 13-10-201(7).',
  PARTISAN_FROM,
);

type Level = {
  readonly fee: Computed<FeeRule>;
  readonly whereToFile: Computed<string>;
  readonly signers: Citation;
};

function levelOf(office: OfficeRef): Level {
  if (office.jurisdictionKind === 'state') {
    return {
      fee: computed<FeeRule>({ kind: 'percent_of_annual_pay', percent: 1 }, STATE_FEE),
      whereToFile: computed('the secretary of state', FILES_WITH_SECRETARY),
      signers: STATEWIDE_SIGNERS,
    };
  }
  return {
    fee: computed<FeeRule>({ kind: 'percent_of_annual_pay', percent: 0.5 }, COUNTY_FEE),
    whereToFile: computed('the county election administrator', FILES_WITH_ADMINISTRATOR),
    signers: INDEPENDENT_SIGNERS,
  };
}

function writeInTrack(contest: ContestRef, level: Level): TrackOut {
  // 90 days before a Tuesday is a Wednesday.
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(daysBefore(contest.date, 90), PARTISAN_WRITE_IN),
    closesTime: computed(FIVE_PM, PARTISAN_WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: level.fee,
    signatures: computed({ kind: 'none' }, PARTISAN_WRITE_IN),
    alternatives: [],
    whereToFile: level.whereToFile,
    withdrawalDeadline: null,
  };
}

function partisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (contest.date < PARTISAN_FROM || year % 2 !== 0) {
    return [];
  }
  const primary = primaryDay(year);
  const level = levelOf(office);
  // 105 days before a Tuesday primary is a Tuesday; 90 days before it is a Wednesday.
  const opens = computed(daysBefore(primary, 105), DECLARATION_WINDOW);
  const closes = computed(daysBefore(primary, 90), DECLARATION_WINDOW);
  if (contest.kind === 'primary' && contest.date === primary) {
    return [
      {
        track: 'party_primary',
        opensOn: opens,
        closesOn: closes,
        closesTime: computed(FIVE_PM, DECLARATION_WINDOW),
        petitionOpens: null,
        petitionDue: null,
        fee: level.fee,
        signatures: computed({ kind: 'none' }, PARTISAN_DECLARATION_ONLY),
        alternatives: [
          {
            kind: 'petition_in_lieu_of_fee',
            signatures: computed(
              { kind: 'percent_of_votes', percent: 5, base: 'last_same_office' },
              PARTISAN_INDIGENT_PETITION,
            ),
          },
        ],
        whereToFile: level.whereToFile,
        withdrawalDeadline: computed(closes.value, PARTISAN_WITHDRAWAL),
      },
      writeInTrack(contest, level),
    ];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    // The declaration of intent and the petition are filed "before the scheduled primary
    // election": by the day before it; the signatures go to the county a week before that day
    // (13-10-503), each moved off a holiday or a Saturday to the next business day (1-1-307), as
    // the Secretary of State's 2026 calendar publishes them (Monday June 1; Tuesday May 26 for
    // Memorial Day, May 25).
    const dayBefore = roll(daysBefore(primary, 1), 'next_business_day', holidays(year));
    const petitions = roll(daysBefore(dayBefore, 7), 'next_business_day', holidays(year));
    return [
      {
        track: 'independent',
        opensOn: null,
        closesOn: computed(dayBefore, PETITION_BEFORE_PRIMARY),
        closesTime: null,
        petitionOpens: null,
        petitionDue: computed(petitions, PETITIONS_A_WEEK_BEFORE),
        fee: level.fee,
        signatures: computed(
          { kind: 'percent_of_votes', percent: 4, base: 'last_same_office' },
          level.signers,
        ),
        alternatives: [],
        whereToFile: level.whereToFile,
        withdrawalDeadline: null,
      },
      writeInTrack(contest, level),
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

const TRUSTEE_ELIGIBLE = cite(
  'MCA 20-3-305(1)',
  URL_20_3_305,
  'any person who is qualified to vote in a district under the provisions of 20-20-301 is eligible for the office of trustee.',
  HB_406_FROM,
);
const ONE_PARTY = cite(
  'MCA 13-10-201(5)',
  URL_13_10_201,
  "For a partisan election, an elector may not file a declaration for more than one party's nomination.",
  PARTISAN_FROM,
);

/** The generic steps in the generic order with their generic `when`, anchors and form kinds (D-614). */
const TRUSTEE_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: HB_406_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], note(TRUSTEE_ELIGIBLE)),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(NEW_WINDOW)),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], note(NEW_WINDOW)),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  // No section read requires a notarized declaration or a paid notice of the candidate.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function partisanPlan(filer: 'party_primary' | 'independent'): RunPlanTemplate {
  const independent = filer === 'independent';
  return {
    state: STATE,
    validFrom: PARTISAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], note(independent ? INDEPENDENT : ONE_PARTY)),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        independent ? note(PETITION_BEFORE_PRIMARY) : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(DECLARATION_WINDOW)),
      step('pay_filing_fee', 'fee', 'closes_on', [], note(COUNTY_FEE)),
      step('file_paperwork', 'always', 'closes_on', [], note(FILES_WITH_ADMINISTRATOR)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PARTY_PRIMARY_PLAN = partisanPlan('party_primary');
const INDEPENDENT_PLAN = partisanPlan('independent');

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId === 'school-board') {
    return track === 'nonpartisan' && on >= HB_406_FROM ? TRUSTEE_PLAN : null;
  }
  if (officeTypeId === 'school-superintendent' && on >= PARTISAN_FROM) {
    if (track === 'party_primary') {
      return PARTY_PRIMARY_PLAN;
    }
    return track === 'independent' ? INDEPENDENT_PLAN : null;
  }
  return null;
}

export const mtSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [MT_SCHOOL_TRUSTEE, MT_SCHOOL_PARTISAN],
  trackSets: [MT_SCHOOL_TRUSTEE, MT_SCHOOL_PARTISAN],
  runPlanOfficeTypes: ['school-board', 'school-superintendent'],
  contests: ({ office, year }) => {
    if (office.schedule === MT_SCHOOL_TRUSTEE) {
      return trusteeContests(year);
    }
    if (office.schedule === MT_SCHOOL_PARTISAN) {
      return partisanContests(year);
    }
    throw new RangeError(`mt schools: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet === MT_SCHOOL_TRUSTEE) {
      return trusteeTracks(office, contest, holidays);
    }
    if (office.trackSet === MT_SCHOOL_PARTISAN) {
      return partisanTracks(office, contest, holidays);
    }
    throw new RangeError(`mt schools: unknown track set ${office.trackSet}`);
  },
  // School district trustees organize after certificates are issued, not later than 25 days after
  // the election (MCA 20-3-321(1), 20-20-415, 20-20-416); partisan county school superintendent is
  // canvassed by the county within 14 days (MCA 13-15-401(1)).
  certificationDate: ({ office, contest }, holidays) =>
    office.schedule === MT_SCHOOL_PARTISAN
      ? mtLocalCertification(contest, holidays)
      : mtSchoolCertification(contest),
  runPlan: runPlanFor,
};
