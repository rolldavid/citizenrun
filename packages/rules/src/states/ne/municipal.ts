// Nebraska's municipal family part (D-950): the elections of city, village and township officers.
// Cities of the first and second class nominate on the statewide primary and elect at the
// statewide general (Neb. Rev. Stat. 32-533, 32-534); village trustees and township officers file
// for the general election only (32-606(2), 32-811(2)); the City of Omaha elects in the year after
// a presidential election (14-201); the City of Lincoln's elections and every home rule charter
// city's filing deadlines come from its charter (32-556, 32-606(3)), which this part does not read.
// A deadline on a Saturday, Sunday or legal holiday moves to the next business day, and a filing is
// due by 5 p.m. (32-206(3)).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  weekdayOf,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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

const STATUTES = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';
/** LB287 (2024), the slip law, which prints Section 32-617 as it read before LB521 (2025). */
const LB287 = 'https://nebraskalegislature.gov/FloorDocs/108/PDF/Slip/LB287.pdf';

/** First- and second-class cities and cities under a manager or commission plan (32-533, 32-534). */
export const NE_MUNI_CITY = 'ne_muni_city';
/** Village boards of trustees, elected at each statewide general election (32-532, 17-202). */
export const NE_MUNI_VILLAGE = 'ne_muni_village';
/** Township officers, elected at the statewide general election in 1994 and every four years (32-530). */
export const NE_MUNI_TOWNSHIP = 'ne_muni_township';
/** The City of Omaha, a city of the metropolitan class (14-201). */
export const NE_MUNI_OMAHA = 'ne_muni_omaha';
/** The City of Lincoln, a city of the primary class under a home rule charter (15-301, 32-556). */
export const NE_MUNI_LINCOLN = 'ne_muni_lincoln';
/** A city office nominated at the statewide primary: candidate filing forms, petitions, write-ins. */
export const NE_MUNI_CITY_FILING = 'ne_muni_city_filing';
/** A village or township office filed for the general election only (32-606(2)). */
export const NE_MUNI_GENERAL_FILING = 'ne_muni_general_filing';
/** A home rule charter city's mayor and council, whose filing deadlines the charter sets (32-606(3)). */
export const NE_MUNI_HOME_RULE = 'ne_muni_home_rule';

function statute(section: string): string {
  return `${STATUTES}${section}`;
}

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

/**
 * The day from which a quoted sentence is cited when the session law that last changed it was not
 * read: the first day of 2022, the first year whose official calendar the fixtures reproduce, which
 * applies the same rule.
 */
const IN_FORCE_2022 = '2022-01-01';
/** LB285 (2021), with an emergency clause, approved 26 May 2021: Section 32-606 as it reads. */
const LB285_IN_FORCE = '2021-05-26';
/** LB843 (2022), Section 32-615(1) as it reads: three calendar months after the 2022 session. */
const LB843_IN_FORCE = '2022-07-21';
/** LB287 (2024), with an emergency clause, approved 16 April 2024: Section 33 (32-617). */
const LB287_IN_FORCE = '2024-04-16';
/** LB521 (2025): Sections 1 (14-201) and 42 (32-617), three calendar months after the 2025 session. */
const LB521_IN_FORCE = '2025-09-03';

// ---------------------------------------------------------------------------------------------
// Contests.

const PRIMARY_DAY = cite(
  'Neb. Rev. Stat. 32-401',
  statute('32-401'),
  'The statewide primary election shall be held on the first Tuesday after the second Monday in May in even-numbered years.',
  IN_FORCE_2022,
);
const GENERAL_DAY = cite(
  'Neb. Rev. Stat. 32-403',
  statute('32-403'),
  'The statewide general election shall be held on the first Tuesday following the first Monday in November in each even-numbered year.',
  IN_FORCE_2022,
);
const VILLAGE_ELECTION = cite(
  'Neb. Rev. Stat. 32-532',
  statute('32-532'),
  'The members of a village board of trustees shall be elected at the statewide general election as provided in section 17-202 and each four years thereafter.',
  IN_FORCE_2022,
);
const TOWNSHIP_ELECTION = cite(
  'Neb. Rev. Stat. 32-530',
  statute('32-530'),
  'the officers of the township board shall be elected in counties under township government at the statewide general election in 1994 and every four years thereafter.',
  IN_FORCE_2022,
);
const OMAHA_ELECTIONS = cite(
  'Neb. Rev. Stat. 14-201(1)',
  statute('14-201'),
  '(1) Except as provided in subsection (2) of this section, the primary election for the nomination of elective officers of cities of the metropolitan class shall be held on the first Tuesday of April preceding the date of the general election, and the general election for the election of elective officers of cities of the metropolitan class shall be held on the first Tuesday after the second Monday in May 1993 and every four years thereafter.',
  LB521_IN_FORCE,
);

/** The first Tuesday after the second Monday in May (32-401). */
export function statewidePrimaryDate(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, 5, MONDAY, 2), 1);
}

const isEven = (year: number): boolean => Number.isInteger(year) && year % 2 === 0;

function primaryAndGeneral(year: number): readonly ContestOut[] {
  return [
    {
      date: statewidePrimaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    },
    general(year, GENERAL_DAY),
  ];
}

function general(year: number, citation: Citation): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: citation,
    electsOutright: false,
  };
}

/** 1993 and every fourth year after it; the text cited is in force from 2026 on (LB521). */
function omahaContests(year: number): readonly ContestOut[] {
  if (!Number.isInteger(year) || year < 2026 || (year - 1993) % 4 !== 0) {
    return [];
  }
  const secondMonday = nthWeekdayOfMonth(year, 5, MONDAY, 2);
  return [
    {
      date: nthWeekdayOfMonth(year, 4, TUESDAY, 1),
      kind: 'primary',
      party: null,
      dateCitation: OMAHA_ELECTIONS,
      electsOutright: false,
    },
    {
      date: addDays(secondMonday, 1),
      kind: 'general',
      party: null,
      dateCitation: OMAHA_ELECTIONS,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case NE_MUNI_CITY:
      return isEven(year) ? primaryAndGeneral(year) : [];
    case NE_MUNI_VILLAGE:
      return isEven(year) ? [general(year, VILLAGE_ELECTION)] : [];
    case NE_MUNI_TOWNSHIP:
      return isEven(year) && (year - 1994) % 4 === 0 ? [general(year, TOWNSHIP_ELECTION)] : [];
    case NE_MUNI_OMAHA:
      return omahaContests(year);
    // The days and the years of the City of Lincoln's offices are its charter's (15-301, 32-556),
    // not read here: no contest is given (D-923).
    case NE_MUNI_LINCOLN:
      return [];
    default:
      throw new RangeError(`ne municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (32-606, 32-607, 32-608, 32-615, 32-617, 32-206(3)).

const PRIMARY_INCUMBENT = cite(
  'Neb. Rev. Stat. 32-606(1)',
  statute('32-606'),
  'if a candidate for an elective office is an incumbent of any elective office, the filing period for filing the candidate filing form shall be between January 5 and February 15 prior to the date of the primary election.',
  LB285_IN_FORCE,
);
const PRIMARY_OTHERS = cite(
  'Neb. Rev. Stat. 32-606(1)',
  statute('32-606'),
  'All other candidates shall file for office between January 5 and March 1 prior to the date of the primary election.',
  LB285_IN_FORCE,
);
const GENERAL_INCUMBENT = cite(
  'Neb. Rev. Stat. 32-606(2)',
  statute('32-606'),
  'if a candidate for an elective office is an incumbent of any elective office, the filing period for filing the candidate filing form shall be between January 5 and July 15 prior to the date of the general election.',
  LB285_IN_FORCE,
);
const GENERAL_OTHERS = cite(
  'Neb. Rev. Stat. 32-606(2)',
  statute('32-606'),
  'All other candidates shall file for office between January 5 and August 1 prior to the date of the general election.',
  LB285_IN_FORCE,
);
const WRITE_IN = cite(
  'Neb. Rev. Stat. 32-615(1)',
  statute('32-615'),
  'any candidate engaged in or pursuing a write-in campaign shall file a notarized affidavit of his or her intent together with the receipt for any filing fee with the filing officer as provided in section 32-608 no earlier than January 5 and no later than the second Friday prior to the election.',
  LB843_IN_FORCE,
);
const PETITION_BEFORE_LB521 = cite(
  'Neb. Rev. Stat. 32-617(1)',
  LB287,
  'Such petitions shall be filed by September 1 in the year of the general election, and all signed petitions not filed with the Secretary of State by such date shall become invalid.',
  LB287_IN_FORCE,
  '2025-09-02',
);
const PETITION = cite(
  'Neb. Rev. Stat. 32-617(1)',
  statute('32-617'),
  'such petitions shall be filed by August 1 in the year of the general election for partisan offices and September 1 in the year of the general election for nonpartisan offices, and all signed petitions not filed with the filing officer by such date shall become invalid.',
  LB521_IN_FORCE,
);
const FIVE_PM = cite(
  'Neb. Rev. Stat. 32-206(3)',
  statute('32-206'),
  'any filing or other act required to be performed by a specified day shall be performed by 5 p.m. of such day, except that if such day falls upon a Saturday, Sunday, or legal holiday, performance shall be required on the next business day.',
  IN_FORCE_2022,
);
const DECLINE_PRIMARY = cite(
  'Neb. Rev. Stat. 32-622(1)',
  statute('32-622'),
  'If any person who has filed for elective office pursuant to subsection (1) of section 32-606 notifies the filing officer in writing duly acknowledged by March 1 before the primary election that he or she declines to be a candidate, the name shall not be printed on the primary election ballot, but no declination shall be effective after such date.',
  IN_FORCE_2022,
);
const DECLINE_GENERAL = cite(
  'Neb. Rev. Stat. 32-622(2)',
  statute('32-622'),
  '(2) If any person who has filed for elective office pursuant to subsection (2) of section 32-606 notifies the filing officer in writing duly acknowledged by August 1 before the general election that he or she declines to be a candidate, the name shall not be printed on the general election ballot, but no declination shall be effective after such date.',
  IN_FORCE_2022,
);
const CITY_FILING_OFFICER = cite(
  'Neb. Rev. Stat. 32-607(2)(d)',
  statute('32-607'),
  '(d) For city or village officers, in the office of the election commissioner or county clerk.',
  IN_FORCE_2022,
);
const COUNTY_FILING_OFFICER = cite(
  'Neb. Rev. Stat. 32-607(2)(b)',
  statute('32-607'),
  '(b) For officers elected within a county, in the office of the election commissioner or county clerk;',
  IN_FORCE_2022,
);
const ONE_PERCENT = cite(
  'Neb. Rev. Stat. 32-608(2)(a)',
  statute('32-608'),
  'county officers, and city or village officers, except the mayor or council members of cities having a home rule charter, a sum equal to one percent of the annual salary as of November 30 of the year preceding the election for the office for which he or she files as a candidate;',
  IN_FORCE_2022,
);
const NO_FEE_PER_DIEM = cite(
  'Neb. Rev. Stat. 32-608(4)',
  statute('32-608'),
  '(4) No filing fee shall be required for any candidate filing for an office in which a per diem is paid rather than a salary or for which there is a salary of less than five hundred dollars per year.',
  IN_FORCE_2022,
);

const FIRST_FILING_DAY = { month: 1, day: 5 } as const;

function dateOf(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The calendar of `year` with the holidays of the year after it, for a roll across New Year. */
function rollCalendar(holidays: StateHolidays, year: number): HolidayCalendar {
  const now = holidays(year);
  return { ...now, holidays: [...now.holidays, ...holidays(year + 1).holidays] };
}

/** 32-206(3): a deadline on a Saturday, Sunday or legal holiday is due on the next business day. */
function businessDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', rollCalendar(holidays, yearOf(d)));
}

/** The second Friday before `election` (32-615(1)). */
export function secondFridayBefore(election: IsoDate): IsoDate {
  const back = (weekdayOf(election) - FRIDAY + 7) % 7 || 7;
  return addDays(election, -(back + 7));
}

/** The office pays a per diem rather than a salary: a township officer (23-260). */
function paysPerDiem(office: OfficeRef): boolean {
  return office.officeTypeId === 'township-board';
}

function fee(office: OfficeRef): Computed<FeeRule> {
  return paysPerDiem(office)
    ? computed({ kind: 'none' }, NO_FEE_PER_DIEM)
    : computed({ kind: 'percent_of_annual_pay', percent: 1 }, ONE_PERCENT);
}

function whereToFile(office: OfficeRef): Computed<string> {
  return office.jurisdictionKind === 'township'
    ? computed('the election commissioner or county clerk', COUNTY_FILING_OFFICER)
    : computed('the election commissioner or county clerk', CITY_FILING_OFFICER);
}

function track(
  office: OfficeRef,
  kind: TrackKind,
  opens: IsoDate | null,
  closes: Computed<IsoDate>,
  withdrawalDeadline: Computed<IsoDate> | null = null,
): TrackOut {
  return {
    track: kind,
    opensOn: opens === null ? null : computed(opens, closes.citation),
    closesOn: closes,
    closesTime: computed('17:00', FIVE_PM),
    petitionOpens: null,
    petitionDue: null,
    fee: fee(office),
    signatures: null,
    alternatives: [],
    whereToFile: whereToFile(office),
    withdrawalDeadline,
  };
}

/** The candidate filing form's window: January 5 to the statute's day, rolled by 32-206(3). */
function formTrack(
  office: OfficeRef,
  kind: TrackKind,
  year: number,
  close: { readonly month: number; readonly day: number },
  citation: Citation,
  holidays: StateHolidays,
  withdrawalDeadline: Computed<IsoDate> | null = null,
): TrackOut {
  return {
    ...track(
      office,
      kind,
      dateOf(year, FIRST_FILING_DAY.month, FIRST_FILING_DAY.day),
      computed(businessDay(dateOf(year, close.month, close.day), holidays), citation),
      withdrawalDeadline,
    ),
    signatures: computed({ kind: 'none' }, citation),
  };
}

/** The write-in affidavit: January 5 to the second Friday before the election (32-615(1)). */
function writeInTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut | null {
  if (contest.date < WRITE_IN.validFrom) {
    return null;
  }
  return {
    ...track(
      office,
      'write_in',
      dateOf(yearOf(contest.date), FIRST_FILING_DAY.month, FIRST_FILING_DAY.day),
      computed(businessDay(secondFridayBefore(contest.date), holidays), WRITE_IN),
    ),
    signatures: computed({ kind: 'none' }, WRITE_IN),
  };
}

/** The petition for a nonpartisan office on the general election ballot, due September 1 (32-617(1)). */
function petitionTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut | null {
  const citation = [PETITION_BEFORE_LB521, PETITION].find(
    (c) => c.validFrom <= contest.date && (c.validTo === null || contest.date <= c.validTo),
  );
  if (citation === undefined) {
    return null;
  }
  const due = computed(businessDay(dateOf(yearOf(contest.date), 9, 1), holidays), citation);
  return { ...track(office, 'nonpartisan', null, due), petitionDue: due };
}

function present(tracks: readonly (TrackOut | null)[]): readonly TrackOut[] {
  return tracks.filter((t): t is TrackOut => t !== null);
}

function cityTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (contest.kind === 'primary') {
    const decline = computed(businessDay(dateOf(year, 3, 1), holidays), DECLINE_PRIMARY);
    return present([
      formTrack(
        office,
        'incumbent',
        year,
        { month: 2, day: 15 },
        PRIMARY_INCUMBENT,
        holidays,
        decline,
      ),
      formTrack(
        office,
        'nonpartisan',
        year,
        { month: 3, day: 1 },
        PRIMARY_OTHERS,
        holidays,
        decline,
      ),
      writeInTrack(office, contest, holidays),
    ]);
  }
  if (contest.kind === 'general') {
    return present([
      petitionTrack(office, contest, holidays),
      writeInTrack(office, contest, holidays),
    ]);
  }
  return [];
}

function generalOnlyTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (contest.kind !== 'general') {
    return [];
  }
  const year = yearOf(contest.date);
  const decline = computed(businessDay(dateOf(year, 8, 1), holidays), DECLINE_GENERAL);
  return present([
    formTrack(
      office,
      'incumbent',
      year,
      { month: 7, day: 15 },
      GENERAL_INCUMBENT,
      holidays,
      decline,
    ),
    formTrack(office, 'nonpartisan', year, { month: 8, day: 1 }, GENERAL_OTHERS, holidays, decline),
    writeInTrack(office, contest, holidays),
  ]);
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case NE_MUNI_CITY_FILING:
      return cityTracks(input.office, input.contest, holidays);
    case NE_MUNI_GENERAL_FILING:
      return generalOnlyTracks(input.office, input.contest, holidays);
    // A home rule charter city may set its own filing deadlines, petition and fee (32-606(3),
    // 32-537(2)); the charters are not read here, so no track is given.
    case NE_MUNI_HOME_RULE:
      return [];
    default:
      throw new RangeError(`ne municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with the filing fee's payee.

const RUN_PLAN_FROM: IsoDate = LB285_IN_FORCE;

const FEE_TO_TREASURER: NonNullable<RunPlanTemplateStep['note']> = {
  quote:
    'For candidates for any city or village office, the filing fee shall be paid to the city or village treasurer of the city or village in which the candidate resides.',
  sourceUrl: statute('32-608'),
  ruleCitation: 'Neb. Rev. Stat. 32-608(1)',
};

/** The office types whose run plan this part answers. */
export const NE_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council', 'township-board'] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['incumbent', 'nonpartisan', 'write_in'];

function runPlanTemplate(officeTypeId: string): RunPlanTemplate {
  const cityOffice = officeTypeId !== 'township-board';
  return {
    state: 'NE',
    validFrom: RUN_PLAN_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: cityOffice && step.id === 'pay_filing_fee' ? FEE_TO_TREASURER : null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(NE_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < RUN_PLAN_FROM
  ) {
    return null;
  }
  return runPlanTemplate(officeTypeId);
}

/** Nebraska's municipal family: city, village, township, Omaha and Lincoln elections and filings. */
export const neMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [NE_MUNI_CITY, NE_MUNI_VILLAGE, NE_MUNI_TOWNSHIP, NE_MUNI_OMAHA, NE_MUNI_LINCOLN],
  trackSets: [NE_MUNI_CITY_FILING, NE_MUNI_GENERAL_FILING, NE_MUNI_HOME_RULE],
  runPlanOfficeTypes: [...NE_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // The county canvassing board meets on no day the code fixes (32-1031): no date is given (D-322).
  certificationDate: () => null,
  runPlan,
};
