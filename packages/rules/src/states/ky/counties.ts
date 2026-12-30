// Kentucky's counties family part (D-950, D-951): the contests, filing tracks, certification dates
// and run plans of the county officers the fragment writes, the circuit court clerks and the
// Commonwealth's attorneys. Every county officer is nominated at the May primary of the party and
// elected at the November general election of an even year; which even years an office is elected in
// follows from its template's stagger groups (PIPE-expand step 8): the four-year cycle of Ky. Const.
// sec. 99 for the county officers and the six-year cycle of sec. 97 for circuit court clerks and
// Commonwealth's attorneys. A placeholder seat, with no stagger group, takes the four-year cycle from
// its schedule. Party candidates file nomination papers from the first Wednesday after the first
// Monday in November of the year before to the first Friday after the first Monday in January; no
// section moves either day, and neither can meet a weekend. Independent candidates file a statement of
// candidacy by April 1, moved to the next business day when the office is closed, and a petition of
// nomination by the first Tuesday after the first Monday in June, moved past a legal holiday by KRS
// 446.030(1)(a). Every last day ends at 4 p.m. local time, as each section states. Four county officers are paid from the statutory schedule the
// Department for Local Government fixes each year by population group and step (KRS 64.535,
// 64.5275); an office reference carries neither, so countyPay gives no amount (D-317).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  WEDNESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  StateRules,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** Every county office, circuit court clerk and Commonwealth's attorney: party and independent filers. */
export const KY_COUNTY_PARTISAN = 'ky_county_partisan';
/**
 * A county office elected for four years with no stagger group (a placeholder fiscal court, the
 * commissioners elected by district): elected in the years of the four-year cycle that began at the
 * 1998 regular election (Ky. Const. sec. 99), on the partisan county dates.
 */
export const KY_COUNTY_QUADRENNIAL = 'ky_county_quadrennial';
/** The first regular election of the county officers' four-year cycle (Ky. Const. sec. 99). */
const FIRST_FOUR_YEAR_ELECTION = 1998;
const FOUR_YEAR_CYCLE = 4;

const STATE = 'KY';

const KRS = 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=';
const KRS_64_012 = `${KRS}57720`;
const KRS_118_025 = `${KRS}51687`;
const KRS_118_165 = `${KRS}57002`;
const KRS_118_255 = `${KRS}43797`;
const KRS_118_365 = `${KRS}52140`;
const KRS_118_367 = `${KRS}57004`;
const KRS_118_425 = `${KRS}56461`;
const KRS_446_030 = `${KRS}19391`;
const ACT_2022_CH_1 = 'https://apps.legislature.ky.gov/law/acts/22RS/documents/0001.pdf';
const CALENDAR_2026 =
  'https://elect.ky.gov/Resources/Documents/2026%20Election%20Calendar%20Final%20Version%2010_6_2025.pdf';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';
/** 2022 Ky. Acts ch. 1 set the filing deadline of the 2022 primary only. */
const SPECIAL_DEADLINE_YEAR = 2022;
const SPECIAL_DEADLINE: IsoDate = '2022-01-25';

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

const PRIMARY = cite(
  'KRS 118.025(3)',
  KRS_118_025,
  'A primary for the nomination of candidates to be voted for at the next regular election shall be held on the first Tuesday after the third Monday in May of each year.',
  SERVED_FROM,
);
const GENERAL = cite(
  'KRS 118.025(4)',
  KRS_118_025,
  'The election of all officers of all governmental units shall be held on the first Tuesday after the first Monday in November.',
  SERVED_FROM,
);

// The party filing period (KRS 118.165): with the county clerk for an office of one county, with the
// Secretary of State for a Commonwealth's attorney; 4 p.m. on the last day.
const PARTY_WINDOW = cite(
  'KRS 118.165(1)',
  KRS_118_165,
  "candidates for offices to be voted for by the electors of one (1) county or of a district less than one (1) county, except candidates for members of Congress, members of the General Assembly, and Commonwealth's attorneys, shall file their nomination papers with the county clerk of the county not earlier than the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot and not later than the first Friday following the first Monday in January preceding the day fixed by law for holding the primary.",
  SERVED_FROM,
);
const PARTY_WINDOW_SECRETARY = cite(
  'KRS 118.165(2)',
  KRS_118_165,
  "Candidates for offices to be voted for by the electors of more than one (1) county, including candidates for members of Congress, members of the General Assembly, and Commonwealth's attorneys, shall file their nomination papers with the Secretary of State not earlier than the first Wednesday after the first Monday in November of the year preceding the year the office will appear on the ballot and not later than the first Friday following the first Monday in January preceding the day fixed by law for holding the primary.",
  SERVED_FROM,
);
const PARTY_HOUR = cite(
  'KRS 118.165(1), (2)',
  KRS_118_165,
  'All nomination papers shall be filed no later than 4 p.m. local time at the place of filing when filed on the last date on which the papers may be filed.',
  SERVED_FROM,
);
const PARTY_DEADLINE_2022 = cite(
  '2022 Ky. Acts ch. 1 (HB 172), sec. 1(1)',
  ACT_2022_CH_1,
  'Notwithstanding any other provision of law, effective for the 2022 primary and for no other election, the filing deadline for candidates under KRS 83A.045, 118.125, 118.165, and 118A.060 shall be January 25, 2022. All nomination papers shall be filed no later than 4 p.m. local time on the last date on which the papers may be filed.',
  SERVED_FROM,
  '2022-12-31',
);
const FEE_COUNTY_CLERK = cite(
  'KRS 64.012(1)(v)',
  KRS_64_012,
  'Filing notification and declaration and petition of candidates for other office ... $50.00',
  SERVED_FROM,
);
const FEE_COMMONWEALTHS_ATTORNEY = cite(
  'KRS 118.255(1)',
  KRS_118_255,
  "The Secretary of State shall receive a fee of five hundred dollars ($500) for a candidate for statewide elected state office or the Congress, two hundred dollars ($200) for a candidate for Commonwealth's attorney",
  SERVED_FROM,
);
const COUNTY_CLERK_FEE_CENTS = 5000;
const COMMONWEALTHS_ATTORNEY_FEE_CENTS = 20000;

// The independent candidate (KRS 118.367(1), 118.365(5) and (8)).
const STATEMENT_WINDOW = cite(
  'KRS 118.367(1)',
  KRS_118_367,
  'The statement-of-candidacy form shall be filed not earlier than the first Wednesday after the first Monday in November of the year preceding the year in which the office will appear on the ballot and not later than April 1 preceding the day fixed by law for holding of regular elections for the offices sought. If the office in which the statement-of-candidacy form is to be filed is closed on April 1, the form may be filed on the next business day.',
  SERVED_FROM,
);
const STATEMENT_HOUR = cite(
  'KRS 118.367(1)',
  KRS_118_367,
  'The statement-of-candidacy form shall be filed no later than 4 p.m. local time when filed on the last day on which papers are permitted to be filed.',
  SERVED_FROM,
);
const STATEMENT_WHERE = cite(
  'KRS 118.367(1)',
  KRS_118_367,
  'An independent, or political organization, or political group candidate required to file nomination papers pursuant to KRS 118.365(5) shall be required to file a statement-of-candidacy form with the same office at which nomination papers are filed.',
  SERVED_FROM,
);
const PETITION_WINDOW = cite(
  'KRS 118.365(5)',
  KRS_118_365,
  'petitions of nomination shall be filed as required with the Secretary of State or county clerk not earlier than the first Wednesday after the first Monday in November of the year preceding the year in which the offices will appear on the ballot and not later than the first Tuesday after the first Monday in June preceding the day fixed by law for the holding of regular elections for the offices sought.',
  SERVED_FROM,
);
const LAST_DAY_MOVES = cite(
  'KRS 446.030(1)(a)',
  KRS_446_030,
  'The last day of the period so computed is to be included, unless it is a Saturday, a Sunday, a legal holiday, or a day on which the public office in which a document is required to be filed is actually and legally closed, in which event the period runs until the end of the next day which is not one (1) of the days just mentioned.',
  SERVED_FROM,
);
/** April 1 of the election year (KRS 118.367(1)). */
const STATEMENT_MONTH_DAY = '-04-01';

// The certificates of election (KRS 118.425): the county board's by the second Monday after the
// election, in a county containing a city of the first class by December 30; the State Board's,
// for a Commonwealth's attorney, by the third Monday after it.
const COUNTY_CERTIFICATES = cite(
  'KRS 118.425(2)',
  KRS_118_425,
  'not later than the second Monday after the election, the county board of elections shall issue certificates of election where the successful candidate was voted for by the electors of one (1) county, or of a district less than one (1) county, except members of Congress, members of the General Assembly, and designated officers filing with the Secretary of State.',
  SERVED_FROM,
);
const FIRST_CLASS_CERTIFICATES = cite(
  'KRS 118.425(3)',
  KRS_118_425,
  'In counties containing cities of the first class, not later than the thirtieth day of December after the election, the county board of elections shall issue certificates of election where the successful candidate was voted for by the electors of the county, except members of Congress, members of the General Assembly, and designated officers filing with the Secretary of State.',
  SERVED_FROM,
);
const STATE_BOARD_CERTIFICATES = cite(
  'KRS 118.425(5)',
  CALENDAR_2026,
  'Last day for State Board of Elections to meet to tabulate votes and make out certificates of election (not later than third Monday after election).',
  SERVED_FROM,
);
/** Jefferson County, the county containing a city of the first class (KRS 118.425(3)). */
const FIRST_CLASS_COUNTY = '21111';
const DECEMBER_30 = '-12-30';
const SECOND = 2;
const THIRD = 3;
const DAYS_IN_WEEK = 7;

/** The political parties whose primaries the published calendars hold (KRS 118.025(3)). */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ky counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  const known = id === KY_COUNTY_PARTISAN || (kind === 'schedule' && id === KY_COUNTY_QUADRENNIAL);
  if (!known) {
    throw new RangeError(`ky counties: unknown ${kind} ${id}`);
  }
}

/** A Commonwealth's attorney: a statewide entry on a circuit's county union, filing with the Secretary of State. */
function isCommonwealthsAttorney(office: OfficeRef): boolean {
  return office.officeTypeId === 'district-attorney' && office.jurisdictionKind === 'state';
}

function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 3), TUESDAY);
}

/** Jefferson County commissioners are staggered across 4-year cycles: A on 2026, B & C on 2024/2028. */
const JEFFERSON_COMMISSIONER_FIRST_YEAR: Readonly<Record<string, number>> = {
  'jefferson-county-commissioner-a': 2026,
  'jefferson-county-commissioner-b': 2024,
  'jefferson-county-commissioner-c': 2024,
};

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertKnown(office.schedule, 'schedule');
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const jeffersonFirst = JEFFERSON_COMMISSIONER_FIRST_YEAR[office.templateKey];
  if (jeffersonFirst !== undefined && (year - jeffersonFirst) % FOUR_YEAR_CYCLE !== 0) {
    return [];
  }
  if (
    office.schedule === KY_COUNTY_QUADRENNIAL &&
    (year - FIRST_FOUR_YEAR_ELECTION) % FOUR_YEAR_CYCLE !== 0
  ) {
    return [];
  }
  const primary = primaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL,
      electsOutright: false,
    },
  ];
}

/** The first Wednesday after the first Monday in November of the year before the ballot year. */
function windowOpens(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year - 1, 11, MONDAY, 1), WEDNESDAY);
}

const PARTY_SIGNERS = cite(
  'KRS 118.125(2)',
  `${KRS}57000`,
  'It shall be signed by the candidate and by not less than two (2) registered voters who, at the time of signing, are of the same party as the candidate and from the district or jurisdiction from which the candidate seeks nomination.',
  '2022-01-01',
);
const INDEPENDENT_SIGNERS = cite(
  'KRS 118.315(2)',
  `${KRS}57003`,
  "for a county officer, member of the General Assembly, or Commonwealth's attorney, one hundred (100) petitioners; for a soil and water conservation district supervisor, twenty-five (25) petitioners; for a city officer or board of education member, two (2) petitioners; and for an officer of a division less than a county, except as provided in this subsection, twenty (20) petitioners.",
  '2022-01-01',
);
const DIVISION_KEYS: ReadonlySet<string> = new Set([
  'magistrates',
  'pike-county-magistrates',
  'county-justice-of-the-peace',
  'jefferson-justice-of-the-peace',
  'fayette-justice-of-the-peace',
  'constables',
]);

function isDivisionOfficeKey(templateKey: string): boolean {
  return (
    DIVISION_KEYS.has(templateKey) ||
    templateKey.startsWith('magistrates-') ||
    templateKey.endsWith('-magistrates') ||
    templateKey.startsWith('constables-') ||
    templateKey.endsWith('-constables')
  );
}

const NO_TRACK_FIELDS = {
  alternatives: [],
  withdrawalDeadline: null,
} as const;

/** The party candidate's nomination papers (KRS 118.165), with the fee of the office filed with. */
function partyPrimaryTrack(office: OfficeRef, year: number): TrackOut {
  const secretary = isCommonwealthsAttorney(office);
  const window = secretary ? PARTY_WINDOW_SECRETARY : PARTY_WINDOW;
  const special = year === SPECIAL_DEADLINE_YEAR;
  const closesOn = special
    ? computed(SPECIAL_DEADLINE, PARTY_DEADLINE_2022)
    : computed(firstWeekdayAfter(nthWeekdayOfMonth(year, 1, MONDAY, 1), FRIDAY), window);
  return {
    ...NO_TRACK_FIELDS,
    track: 'party_primary',
    opensOn: computed(windowOpens(year), window),
    closesOn,
    closesTime: computed('16:00', special ? PARTY_DEADLINE_2022 : PARTY_HOUR),
    petitionOpens: null,
    petitionDue: null,
    fee: secretary
      ? computed(
          { kind: 'fixed', cents: COMMONWEALTHS_ATTORNEY_FEE_CENTS },
          FEE_COMMONWEALTHS_ATTORNEY,
        )
      : computed({ kind: 'fixed', cents: COUNTY_CLERK_FEE_CENTS }, FEE_COUNTY_CLERK),
    signatures: computed({ kind: 'fixed', count: 2 }, PARTY_SIGNERS),
    whereToFile: secretary
      ? computed('The Secretary of State', PARTY_WINDOW_SECRETARY)
      : computed('The county clerk of the county', PARTY_WINDOW),
  };
}

/**
 * The independent candidate's statement of candidacy by April 1, or the next business day when the
 * office is closed on it (KRS 118.367(1)), and petition of nomination by the first Tuesday after the
 * first Monday in June (KRS 118.365(5)), both from the first Wednesday after the first Monday in
 * November of the year before. The petition's signature count and its filing fee are not given: no
 * section read states them for these offices.
 */
/**
 * The first Tuesday after the first Monday in June (KRS 118.365(5)); when that day is a legal
 * holiday, the next day the office is open (KRS 446.030(1)(a)). No day of the federal list falls
 * from June 2 to 8; the state's own list may.
 */
function petitionDue(year: number, holidays: StateHolidays): Computed<IsoDate> {
  const due = firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
  const moved = roll(due, 'next_business_day', holidays(year));
  return moved === due ? computed(due, PETITION_WINDOW) : computed(moved, LAST_DAY_MOVES);
}

function independentTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const opens = windowOpens(year);
  return {
    ...NO_TRACK_FIELDS,
    track: 'independent',
    opensOn: computed(opens, STATEMENT_WINDOW),
    closesOn: computed(
      roll(`${String(year)}${STATEMENT_MONTH_DAY}`, 'next_business_day', holidays(year)),
      STATEMENT_WINDOW,
    ),
    closesTime: computed('16:00', STATEMENT_HOUR),
    petitionOpens: computed(opens, PETITION_WINDOW),
    petitionDue: petitionDue(year, holidays),
    fee: isCommonwealthsAttorney(office)
      ? computed(
          { kind: 'fixed', cents: COMMONWEALTHS_ATTORNEY_FEE_CENTS },
          FEE_COMMONWEALTHS_ATTORNEY,
        )
      : computed({ kind: 'fixed', cents: COUNTY_CLERK_FEE_CENTS }, FEE_COUNTY_CLERK),
    signatures: computed(
      { kind: 'fixed', count: isDivisionOfficeKey(office.templateKey) ? 20 : 100 },
      INDEPENDENT_SIGNERS,
    ),
    whereToFile: isCommonwealthsAttorney(office)
      ? computed('The Secretary of State', PETITION_WINDOW)
      : computed('The county clerk of the county', STATEMENT_WHERE),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertKnown(office.trackSet, 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(office, year)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(office, year, holidays)];
  }
  return [];
}

/** The day by which the certificates of election of a general election are issued (KRS 118.425). */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertKnown(office.schedule, 'schedule');
  assertServed(Number(contest.date.slice(0, 4)));
  if (contest.kind !== 'general') {
    return null;
  }
  const mondayAfter = firstWeekdayAfter(contest.date, MONDAY);
  if (isCommonwealthsAttorney(office)) {
    return computed(addDays(mondayAfter, (THIRD - 1) * DAYS_IN_WEEK), STATE_BOARD_CERTIFICATES);
  }
  if (office.countyGeoid === FIRST_CLASS_COUNTY) {
    return computed(`${contest.date.slice(0, 4)}${DECEMBER_30}`, FIRST_CLASS_CERTIFICATES);
  }
  return computed(addDays(mondayAfter, (SECOND - 1) * DAYS_IN_WEEK), COUNTY_CERTIFICATES);
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchors and
// form kinds. No section read gives the campaign-finance registration a deadline, so the plan has
// no register_committee step.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function runPlanFor(filer: 'party_primary' | 'independent'): RunPlanTemplate {
  const party = filer === 'party_primary';
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        party ? null : note(PETITION_WINDOW),
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        party ? null : note(STATEMENT_WINDOW),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], party ? note(FEE_COUNTY_CLERK) : null),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        party ? note(PARTY_HOUR) : note(STATEMENT_HOUR),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types the fragment writes, all elected on the party ballot: party and independent filers. */
export const KY_COUNTY_PARTISAN_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-assessor',
  'county-row-other',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < SERVED_FROM) {
    return null;
  }
  if (
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(KY_COUNTY_PARTISAN_TYPES as readonly string[]).includes(officeTypeId)
  ) {
    return null;
  }
  return runPlanFor(filer);
}

/**
 * The schedule of KRS 64.5275 fixes the most a county judge/executive, county clerk, jailer of a full
 * service jail or sheriff is paid, by the county's population group and the officer's step, from a
 * schedule the Department for Local Government adjusts each year (KRS 64.535). An office reference
 * carries neither the group nor the step, so no amount is computed.
 */
function countyPay(
  input: Parameters<StateRules['countyPay']>[0],
): ReturnType<StateRules['countyPay']> {
  assertServed(input.year);
  return null;
}

export const kyCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [KY_COUNTY_PARTISAN, KY_COUNTY_QUADRENNIAL],
  trackSets: [KY_COUNTY_PARTISAN],
  runPlanOfficeTypes: KY_COUNTY_PARTISAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
  countyPay,
};
