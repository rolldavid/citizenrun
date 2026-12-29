// Montana's courts (D-950): the chief justice and six numbered justices of the supreme court, elected
// statewide to eight-year terms; the district court judges, each department of a judicial district a
// separate office elected by the district to a six-year term; and the justices of the peace, elected
// by the county to four-year terms. Every judge stands on the nonpartisan judicial ballot: the
// candidate files a declaration for nomination in the filing period for the primary, the two who
// receive the most votes at the primary are the nominees, and an incumbent who is the only candidate
// is placed on the general election ballot to be retained or rejected (Mont. Const. art. VII, sec. 8;
// MCA 13-14-212). A seat whose election years no source gives has no contest (D-923) unless the office
// carries a derived cycle (D-942).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import type { KeyCycleLike } from '../../cycles.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  isBusinessDay,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** The supreme court's chief justice and numbered justices. */
export const MT_COURT_SUPREME = 'mt_court_supreme';
/** A department of a judicial district. */
export const MT_COURT_DISTRICT = 'mt_court_district';
/** A county's justices of the peace. */
export const MT_COURT_JP = 'mt_court_jp';
/** The declaration for nomination on the nonpartisan judicial ballot, and the write-in declaration. */
export const MT_COURT_JUDICIAL = 'mt_court_judicial';

/** The office types this part answers the run plan of. */
export const MT_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

const STATE = 'MT';
/** The first contest date the part serves: the 2021 and 2023 codes carry the text cited before HB 207. */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
/** The last year the part answers; a later year is a RangeError, which the pipeline reads as none. */
const LAST_SERVED_YEAR = 2060;
/** Ch. 643, L. 2025 (HB 207), section 8: "effective on passage and approval" (approved 12 May 2025). */
export const HB_207_FROM: IsoDate = '2025-05-12';

const MCA = 'https://mca.legmt.gov/bills/mca';
const MCA_2023 = 'https://archive.legmt.gov/bills/2023/mca';
const RESULTS = 'https://electionresults.mt.gov/resultsSW.aspx';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FIRST_SERVED_DATE,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const SECTION_13_10_201 = 'title_0130/chapter_0100/part_0020/section_0010/0130-0100-0020-0010.html';

// --- the election days and the terms ---

const PRIMARY_DAY = cite(
  'MCA 13-1-107(1)',
  `${MCA}/title_0130/chapter_0010/part_0010/section_0070/0130-0010-0010-0070.html`,
  '(1) On the first Tuesday after the first Monday in June preceding a general election held in an even-numbered year, a primary election must be held throughout the state.',
);
const GENERAL_DAY = cite(
  'MCA 13-1-104',
  `${MCA}/title_0130/chapter_0010/part_0010/section_0040/0130-0010-0010-0040.html`,
  '(1) A general election must be held throughout the state on the first Tuesday after the first Monday in November.',
);
const SUPREME_TERM = cite(
  'MCA 3-2-101',
  `${MCA}/title_0030/chapter_0020/part_0010/section_0010/0030-0020-0010-0010.html`,
  'The supreme court consists of a chief justice and six associate justices who are elected by the qualified electors of the state at large at the general state elections next preceding the expiration of the terms of office of their predecessors, respectively, and hold their offices for the term of 8 years from and after the first Monday of January next succeeding their election.',
);
const DISTRICT_TERM = cite(
  'MCA 3-5-203',
  `${MCA}/title_0030/chapter_0050/part_0020/section_0030/0030-0050-0020-0030.html`,
  'The term of office of judges of the district court is 6 years and begins on the first Monday of January next succeeding their election.',
);
const SUPREME_EVERY = 8;
const DISTRICT_EVERY = 6;

/**
 * The year each seat was last elected to a full term, as an official page states it; a seat is
 * elected every term after (Mont. Const. art. VII, sec. 8(2): a person elected or retained serves
 * until the expiration of the term for which the predecessor was elected).
 */
const BIO_CHIEF = 'https://courts.mt.gov/Courts/Supreme/About/bios/Swanson';
const RESULTS_JUD = `${RESULTS}?type=JUD&map=CTY`;
const RESULTS_SCJ = `${RESULTS}?type=SCJ&map=CTY`;

function districtAnchor(district: number, dept: number, retention: boolean): KeyCycleLike {
  const office = `DISTRICT COURT JUDGE DISTRICT ${String(district)}, DEPT ${String(dept)}`;
  return {
    first: 2026,
    every: DISTRICT_EVERY,
    citation: cite(
      'General Election - November 3, 2026, District Court results',
      RESULTS_JUD,
      retention
        ? `of the ${office} of the state of Montana be retained in office for another term?`
        : office,
    ),
  };
}

const ANCHORS: ReadonlyMap<string, KeyCycleLike> = new Map([
  [
    'supreme-court-chief-justice',
    {
      first: 2024,
      every: SUPREME_EVERY,
      citation: cite(
        'Montana Supreme Court, Chief Justice biography',
        BIO_CHIEF,
        'was elected Chief Justice of the Montana Supreme Court in November 2024.',
      ),
    },
  ],
  [
    'supreme-court-justice-4',
    {
      first: 2026,
      every: SUPREME_EVERY,
      citation: cite(
        'General Election - November 3, 2026, Supreme Court results',
        RESULTS_SCJ,
        'SUPREME COURT JUSTICE #4',
      ),
    },
  ],
  // The departments elected to a full term on 3 November 2026; Department 2 of the 20th district
  // was an unexpired term ("DEPT 2 UNEXPIRED"), so its regular year is not known from it.
  ['district-court-judge-1-3', districtAnchor(1, 3, false)],
  ['district-court-judge-4-5', districtAnchor(4, 5, true)],
  ['district-court-judge-7-2', districtAnchor(7, 2, false)],
  ['district-court-judge-8-4', districtAnchor(8, 4, true)],
  ['district-court-judge-13-4', districtAnchor(13, 4, true)],
  ['district-court-judge-13-5', districtAnchor(13, 5, true)],
  ['district-court-judge-13-9', districtAnchor(13, 9, true)],
  ['district-court-judge-13-10', districtAnchor(13, 10, true)],
  ['district-court-judge-18-2', districtAnchor(18, 2, true)],
  ['district-court-judge-20-1', districtAnchor(20, 1, true)],
  ['district-court-judge-21-2', districtAnchor(21, 2, true)],
]);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`MT courts: no rules for ${String(year)}`);
  }
}

/** The June primary: the first Tuesday after the first Monday in June (MCA 13-1-107(1)). */
export function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

function contest(date: IsoDate, kind: ContestOut['kind'], dateCitation: Citation): ContestOut {
  return { date, kind, party: null, dateCitation, electsOutright: false };
}

/** The cycle a seat is elected on: its cited anchor, else its derived cycle (D-923, D-942). */
function seatCycle(office: OfficeRef): KeyCycleLike | undefined {
  if (office.schedule === MT_COURT_JP) {
    return cycleOf(office, undefined);
  }
  const anchor = ANCHORS.get(office.templateKey);
  const every = office.schedule === MT_COURT_SUPREME ? SUPREME_EVERY : DISTRICT_EVERY;
  return cycleOf(office, anchor !== undefined && anchor.every === every ? anchor : undefined);
}

function generalCitation(office: OfficeRef, cycle: KeyCycleLike, year: number): Citation {
  if (year === cycle.first) {
    return cycle.citation;
  }
  if (office.schedule === MT_COURT_SUPREME) {
    return SUPREME_TERM;
  }
  if (office.schedule === MT_COURT_DISTRICT) {
    return DISTRICT_TERM;
  }
  // A justice of the peace's later years: the derived cycle dates the year, the code the day.
  return GENERAL_DAY;
}

/** The nonpartisan primary in June and the general in November of each year of the seat's cycle. */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (
    office.schedule !== MT_COURT_SUPREME &&
    office.schedule !== MT_COURT_DISTRICT &&
    office.schedule !== MT_COURT_JP
  ) {
    throw new RangeError(`MT courts: unknown schedule ${office.schedule}`);
  }
  assertServed(year);
  const cycle = seatCycle(office);
  if (cycle === undefined || year % 2 !== 0 || !inCycle(cycle, year)) {
    return [];
  }
  return [
    contest(primaryDay(year), 'primary', PRIMARY_DAY),
    contest(novemberElectionDay(year), 'general', generalCitation(office, cycle, year)),
  ];
}

// --- the declaration for nomination: MCA 13-10-201(7), 13-14-112 ---

type Window = {
  readonly opensBefore: number;
  readonly closesBefore: number;
  readonly citation: Citation;
};

const FILING_WINDOW: readonly Versioned<Window>[] = [
  {
    validFrom: FIRST_SERVED_DATE,
    validTo: addDays(HB_207_FROM, -1),
    rule: {
      opensBefore: 145,
      closesBefore: 85,
      citation: cite(
        'MCA 13-10-201(7) (2023)',
        `${MCA_2023}/${SECTION_13_10_201}`,
        "(7) Except as provided in 13-10-211, a candidate's declaration for nomination must be filed no sooner than 145 days before the election in which the office first appears on the ballot and no later than 5 p.m., 85 days before the date of the primary election.",
        FIRST_SERVED_DATE,
        addDays(HB_207_FROM, -1),
      ),
    },
  },
  {
    validFrom: HB_207_FROM,
    validTo: null,
    rule: {
      opensBefore: 105,
      closesBefore: 90,
      citation: cite(
        'MCA 13-10-201(7)',
        `${MCA}/${SECTION_13_10_201}`,
        "(7) Except as provided in 13-10-211, a candidate's declaration for nomination must be filed no sooner than 105 days before the election and no later than 5 p.m., 90 days before the date of the primary election.",
        HB_207_FROM,
      ),
    },
  },
];

const NEXT_BUSINESS_DAY = cite(
  'MCA 1-1-307',
  `${MCA}/title_0010/chapter_0010/part_0030/section_0070/0010-0010-0030-0070.html`,
  'Whenever any act of a secular nature, other than a work of necessity or mercy, is appointed by law or contract to be performed upon a particular day, which day falls upon a holiday or a Saturday, such act may be performed upon the next business day with the same effect as if it had been performed upon the day appointed.',
);
const FILED_WITH_SECRETARY = cite(
  'MCA 13-10-201(2)(a)',
  `${MCA}/${SECTION_13_10_201}`,
  '(a) the secretary of state for placement of a name on the ballot for the presidential preference primary, a congressional office, a state or district office to be voted for in more than one county, a member of the legislature, or a judge of the district court; or',
);
const FILED_WITH_COUNTY = cite(
  'MCA 13-10-201(2)(b)',
  `${MCA}/${SECTION_13_10_201}`,
  '(b) the election administrator for a county, municipal, precinct, or district office (other than a member of the legislature or a judge of the district court) to be voted for in only one county.',
);
const FEE_SECTION = `${MCA}/title_0130/chapter_0100/part_0020/section_0020/0130-0100-0020-0020.html`;
const FEE_COUNTY = cite(
  'MCA 13-10-202(2)',
  FEE_SECTION,
  '(2) for county offices having an annual salary of more than $2,500, 0.5% of the total annual salary;',
);
const FEE_OTHER = cite(
  'MCA 13-10-202(4)',
  FEE_SECTION,
  '(4) for other offices having an annual salary of more than $2,500, 1% of the total annual salary;',
);
const WITHDRAWAL = cite(
  'MCA 13-10-325(1)(b)',
  `${MCA}/title_0130/chapter_0100/part_0030/section_0250/0130-0100-0030-0250.html`,
  '(b) A candidate may not withdraw after the candidate filing deadline established in 13-10-201(7).',
);
const DECLARATION_ONLY = cite(
  'MCA 13-10-201(3)',
  `${MCA}/${SECTION_13_10_201}`,
  '(3) Each candidate shall sign the declaration and send with it the required filing fee or, in the case of an indigent candidate, send with it the documents required by 13-10-203.',
);
const INDIGENT_PETITION = cite(
  'MCA 13-10-203(2)(b)',
  `${MCA}/title_0130/chapter_0100/part_0020/section_0030/0130-0100-0020-0030.html`,
  '(2) from a candidate for nomination, a statement that the candidate is unable to pay the filing fee and a written petition for nomination as a candidate that meets the following requirements: ... (b) the petition contains signatures numbering 5% or more of the total vote cast for the successful candidate for the same office at the last general election;',
);
const WRITE_IN = cite(
  'MCA 13-10-211(1)',
  `${MCA}/title_0130/chapter_0100/part_0020/section_0110/0130-0100-0020-0110.html`,
  'the declaration must be filed no later than 5 p.m. on the 90th day before the election',
  HB_207_FROM,
);
const WRITE_IN_WHERE = cite(
  'MCA 13-10-211(1)',
  `${MCA}/title_0130/chapter_0100/part_0020/section_0110/0130-0100-0020-0110.html`,
  'The declaration of intent must be filed with the secretary of state or election administrator, depending on where a declaration of nomination for the desired office is required to be filed under 13-10-201',
  HB_207_FROM,
);
const WRITE_IN_FEE = cite(
  'MCA 13-10-211(6)',
  `${MCA}/title_0130/chapter_0100/part_0020/section_0110/0130-0100-0020-0110.html`,
  '(6) A declaration is not valid until the filing fee required pursuant to 13-10-202 is received by the secretary of state or the election administrator.',
  HB_207_FROM,
);
const WRITE_IN_BEFORE = 90;
const CANVASS = cite(
  'MCA 13-15-401(1)',
  `${MCA}/title_0130/chapter_0150/part_0040/section_0010/0130-0150-0040-0010.html`,
  '(1) The governing body of a county or consolidated local government is ex officio a board of county canvassers and shall meet as the board of county canvassers at the usual meeting place of the governing body at a time determined by the board and within 14 days after each election to complete the canvass of returns.',
);
const FIVE_PM = '17:00';
const SECRETARY_OF_STATE = 'the Secretary of State';
const ELECTION_ADMINISTRATOR = 'the county election administrator';

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The state's holidays of the date's year and its neighbours as one calendar. */
function calendarAround(d: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(d);
  const days = [year - 1, year, year + 1].flatMap((y) => {
    try {
      return holidays(y).holidays;
    } catch (error) {
      if (error instanceof RangeError) {
        return []; // a year the state's calendar does not serve has no listed holiday
      }
      throw error;
    }
  });
  return { state: STATE, year, holidays: days };
}

/** MCA 1-1-307: a day that falls on a holiday (every Sunday is one) or a Saturday moves to the next business day. */
function lastDay(
  unrolled: IsoDate,
  citation: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const calendar = calendarAround(unrolled, holidays);
  let value = unrolled;
  while (!isBusinessDay(value, calendar)) {
    value = addDays(value, 1);
  }
  return computed(value, value === unrolled ? citation : NEXT_BUSINESS_DAY);
}

function track(
  kind: TrackKind,
  fields: Partial<Omit<TrackOut, 'track' | 'closesOn' | 'fee' | 'signatures' | 'whereToFile'>> &
    Pick<TrackOut, 'closesOn' | 'fee' | 'signatures' | 'whereToFile'>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
    ...fields,
  };
}

/** A justice of the peace is a county office filed with the county; every other judge files with the Secretary of State. */
function filingOffice(office: OfficeRef): Computed<string> {
  return office.jurisdictionKind === 'state'
    ? computed(SECRETARY_OF_STATE, FILED_WITH_SECRETARY)
    : computed(ELECTION_ADMINISTRATOR, FILED_WITH_COUNTY);
}

function filingFee(
  office: OfficeRef,
): Computed<{ kind: 'percent_of_annual_pay'; percent: number }> {
  return office.jurisdictionKind === 'state'
    ? computed({ kind: 'percent_of_annual_pay', percent: 1 }, FEE_OTHER)
    : computed({ kind: 'percent_of_annual_pay', percent: 0.5 }, FEE_COUNTY);
}

/** The declaration for nomination, in the filing period before the primary. */
function declaration(office: OfficeRef, primary: IsoDate, holidays: StateHolidays): TrackOut {
  const window = selectVersion(FILING_WINDOW, primary);
  const closes = lastDay(daysBefore(primary, window.closesBefore), window.citation, holidays);
  return track('nonpartisan', {
    opensOn: computed(daysBefore(primary, window.opensBefore), window.citation),
    closesOn: closes,
    closesTime: computed(FIVE_PM, window.citation),
    fee: filingFee(office),
    signatures: computed({ kind: 'none' }, DECLARATION_ONLY),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed(
          { kind: 'percent_of_votes', percent: 5, base: 'last_same_office' },
          INDIGENT_PETITION,
        ),
      },
    ],
    whereToFile: filingOffice(office),
    withdrawalDeadline: computed(closes.value, WITHDRAWAL),
  });
}

/** The write-in declaration of intent, by the 90th day before the election (HB 207 on). */
function writeIn(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut[] {
  if (election < HB_207_FROM) {
    // The text in force before HB 207 counts from the day ballots must be available; not given.
    return [];
  }
  const where = filingOffice(office);
  return [
    track('write_in', {
      closesOn: lastDay(daysBefore(election, WRITE_IN_BEFORE), WRITE_IN, holidays),
      closesTime: computed(FIVE_PM, WRITE_IN),
      fee: { value: filingFee(office).value, citation: WRITE_IN_FEE },
      signatures: computed({ kind: 'none' }, WRITE_IN),
      whereToFile: { value: where.value, citation: WRITE_IN_WHERE },
    }),
  ];
}

function filingTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== MT_COURT_JUDICIAL) {
    throw new RangeError(`MT courts: unknown track set ${office.trackSet}`);
  }
  if (contestRef.date < FIRST_SERVED_DATE) {
    return [];
  }
  if (contestRef.kind === 'primary') {
    return [
      declaration(office, contestRef.date, holidays),
      ...writeIn(office, contestRef.date, holidays),
    ];
  }
  if (contestRef.kind === 'general') {
    // The general's nominees are the primary's two highest (MCA 13-14-117(1)).
    return writeIn(office, contestRef.date, holidays);
  }
  return [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const QUALIFICATIONS = cite(
  'Mont. Const. art. VII, sec. 9(1)',
  `${MCA}/title_0000/article_0070/part_0010/section_0090/0000-0070-0010-0090.html`,
  '(1) A citizen of the United States who has resided in the state two years immediately before taking office is eligible to the office of supreme court justice or district court judge if admitted to the practice of law in Montana for at least five years prior to the date of appointment or election.',
  HB_207_FROM,
);
const NONPARTISAN_DECLARATION = cite(
  'MCA 13-14-112(1)',
  `${MCA}/title_0130/chapter_0140/part_0010/section_0120/0130-0140-0010-0120.html`,
  '(1) Nonpartisan candidates shall file declarations for nomination as required by the primary election laws in a form prescribed by the secretary of state except as provided in 13-14-113.',
  HB_207_FROM,
);
const COMMITTEE = cite(
  'MCA 13-37-201(2)(a)',
  `${MCA}/title_0130/chapter_0370/part_0020/section_0010/0130-0370-0020-0010.html`,
  '(a) A candidate shall file the certification within 5 days after becoming a candidate.',
  HB_207_FROM,
);
const FILE_WHERE = cite(
  'MCA 13-14-112(4)',
  `${MCA}/title_0130/chapter_0140/part_0010/section_0120/0130-0140-0010-0120.html`,
  '(a) in the office of the secretary of state or the appropriate election administrator as provided in 13-10-201; and',
  HB_207_FROM,
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The seven generic steps in the generic order with their generic `when`, anchor and form kinds. */
function steps(notes: StepNotes): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note: notes[id] ?? null,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // MCA 13-37-201 counts from the day the person becomes a candidate, which the data does not hold.
    step('register_committee', 'always', null, ['finance_registration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

function template(notes: StepNotes): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: HB_207_FROM,
    steps: steps(notes),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A judicial candidate: the declaration for nomination with its fee, filed in the filing period. */
const DECLARATION_PLAN = template({
  check_eligibility: note(QUALIFICATIONS),
  prepare_declaration: note(NONPARTISAN_DECLARATION),
  register_committee: note(COMMITTEE),
  pay_filing_fee: note(FEE_OTHER),
  file_paperwork: note(FILE_WHERE),
});
/** A write-in candidate: the declaration of intent with its fee, by the 90th day before the election. */
const WRITE_IN_PLAN = template({
  check_eligibility: note(QUALIFICATIONS),
  prepare_declaration: note(WRITE_IN),
  register_committee: note(COMMITTEE),
  pay_filing_fee: note(WRITE_IN_FEE),
  file_paperwork: note(WRITE_IN_WHERE),
});

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!MT_COURT_OFFICE_TYPES.includes(officeTypeId) || on < HB_207_FROM) {
    return null;
  }
  if (kind === 'nonpartisan' || kind === null) {
    return DECLARATION_PLAN;
  }
  if (kind === 'write_in') {
    return WRITE_IN_PLAN;
  }
  return null;
}

/** Fourteen days after the election, moved past a holiday or Saturday (MCA 13-15-401(1), 1-1-307). */
function certificationDate(contestRef: ContestRef, holidays: StateHolidays): Computed<IsoDate> {
  const due = addDays(contestRef.date, 14);
  return computed(roll(due, 'next_business_day', calendarAround(due, holidays)), CANVASS);
}

export const mtCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [MT_COURT_SUPREME, MT_COURT_DISTRICT, MT_COURT_JP],
  trackSets: [MT_COURT_JUDICIAL],
  runPlanOfficeTypes: MT_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) =>
    filingTracks(office, contestRef, holidays),
  certificationDate: ({ contest: contestRef }, holidays) => certificationDate(contestRef, holidays),
  runPlan,
};
