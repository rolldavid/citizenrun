// Missouri's school and education boards (D-950): school directors, special school district board
// members and community college trustees, elected on the general municipal election day in April
// (RSMo 115.121.3), each filing a declaration of candidacy in the window RSMo 115.127.5 gives when
// no other law or charter sets one. The window moved twice: H.B. 271 (2021) made it the seventeenth
// to the fourteenth Tuesday before the election, and H.B. 1871 and H.B. 1940 (2026) the sixteenth to
// the thirteenth, with a closing day on a state or federal holiday moving to the next day that is
// not one. A district lying mostly in a county of 400,000 to 500,000 inhabitants elects in November
// of even-numbered years from 2028 (RSMo 162.082, S.B. 1002, 2026). A body whose election years no
// cited text gives is elected only in the years its result-derived cycle names (D-923, D-942).
import { localDeclarationPlan, LOCAL_FILING_FROM, localWriteInPlan } from './local-filing.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  federalHolidays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  weekdayOf,
} from '../../dates.ts';
import { MO_WRITE_IN_NO_FEE } from './statewide.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { moLocalCertification } from '../statutory-certification.ts';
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
import { cycleOf, inCycle } from '../../cycles.ts';

const STATE = 'MO';
const REVISOR = 'https://revisor.mo.gov/main/OneSection.aspx?section=';

/** The general municipal election in April of every year (seven-director and special districts). */
export const MO_SCHOOL_APRIL = 'mo_school_april';
/** The general municipal election in April, in the years the office's cycle names (D-923). */
export const MO_SCHOOL_APRIL_CYCLE = 'mo_school_april_cycle';
/** RSMo 162.082: the April election through 2026, then November of even-numbered years from 2028. */
export const MO_SCHOOL_ST_CHARLES = 'mo_school_st_charles';
/** RSMo 162.492.2: the local election date of the city's charter, which is not read: no contest. */
export const MO_SCHOOL_CHARTER_DATE = 'mo_school_charter_date';
/** A declaration of candidacy in the RSMo 115.127.5 window, and a write-in declaration. */
export const MO_SCHOOL_DECLARATION = 'mo_school_declaration';
/** RSMo 162.603: a nomination petition with a $100 fee, filed with the city's election board. */
export const MO_SCHOOL_ST_LOUIS_PETITION = 'mo_school_st_louis_petition';
/** RSMo 162.492.3: a declaration with voters' signatures, at least sixty days before the election. */
export const MO_SCHOOL_KANSAS_CITY = 'mo_school_kansas_city';

/** The first day a window of the 2021 text opens: H.B. 271 took effect on 28 August 2021. */
export const MO_SCHOOL_TEXT_FROM: IsoDate = '2021-08-28';
/** H.B. 1871 and H.B. 1940 (2026), and S.B. 1002 (2026), took effect on 28 August 2026. */
export const MO_SCHOOL_2026_FROM: IsoDate = '2026-08-28';
/** The first election year whose window the part reads: April 2022, the first under H.B. 271. */
export const MO_SCHOOL_FIRST_YEAR = 2022;

function cite(
  citation: string,
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl: `${REVISOR}${section}`, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const APRIL_DATE = cite(
  'RSMo 115.121.3',
  '115.121',
  'The election day for the election of political subdivision and special district officers shall be the first Tuesday after the first Monday in April each year, and shall be known as the general municipal election day.',
  '2014-08-28',
);
const NOVEMBER_DATE = cite(
  'RSMo 162.082.1',
  '162.082',
  'Elections for all directors of any school district in which a majority of the district is located in a county with more than four hundred thousand but fewer than five hundred thousand inhabitants shall be held on the first Tuesday after the first Monday in November of even-numbered years',
  MO_SCHOOL_2026_FROM,
);

/** The window of RSMo 115.127.5 as H.B. 271 (2021) left it: no roll of the closing day. */
export const MO_SCHOOL_WINDOW_2021 = cite(
  'RSMo 115.127.5 (H.B. 271, 2021)',
  '115.127&bid=50036',
  'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the seventeenth Tuesday prior to the election. If the closing date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the closing filing date shall be 5:00 p.m., the fourteenth Tuesday prior to the election.',
  MO_SCHOOL_TEXT_FROM,
  '2026-08-27',
);
/** The window of RSMo 115.127.5 as H.B. 1871 and H.B. 1940 (2026) left it. */
export const MO_SCHOOL_WINDOW_2026 = cite(
  'RSMo 115.127.5',
  '115.127',
  'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the sixteenth Tuesday prior to the election. If the closing date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the closing filing date shall be 5:00 p.m., the thirteenth Tuesday prior to the election, or if the thirteenth Tuesday prior to the election is a state or federal holiday, the closing filing date shall be 5:00 p.m. on the next day that is not a state or federal holiday.',
  MO_SCHOOL_2026_FROM,
);
const WRITE_IN = cite(
  'RSMo 115.453(4)',
  '115.453',
  'Write-in votes shall be counted only for candidates for election to office who have filed a declaration of intent to be a write-in candidate for election to office with the proper election authority, who shall then notify the proper filing officer of the write-in candidate prior to 5:00 p.m. on the second Friday immediately preceding the election day;',
  '2018-11-07',
);
const WITHDRAWAL = cite(
  'RSMo 115.127.6',
  '115.127',
  'a candidate who has filed for an office or who has been duly nominated for an office may, at any time after the certification of the notice of election required in subsection 1 of section 115.125 but no later than 5:00 p.m. on the eighth Tuesday before the election, withdraw as a candidate pursuant to a court order',
  MO_SCHOOL_TEXT_FROM,
);
/** The eighth Tuesday before a Tuesday election: 56 days. */
const WITHDRAWAL_DAYS_BEFORE = 56;
const TRUSTEE_FILING = cite(
  'RSMo 178.840.2',
  '178.840',
  'All candidates for the office of trustee shall file their declarations of candidacy with the secretary of the board of trustees.',
  '1978-08-28',
);
const SPECIAL_FILING = cite(
  'RSMo 162.910',
  '162.910',
  'Candidates shall file their declarations of candidacy for office of board member with the secretary of the board of education of the special school district.',
  '1996-05-24',
);
const ST_LOUIS_PETITION = cite(
  'RSMo 162.603',
  '162.603',
  'A separate nomination petition shall be filed for each candidate for the office of member of the board and shall be accompanied by a filing fee of one hundred dollars and shall be filed in the office of the board of election commissioners of the city of St. Louis.',
  '1995-08-28',
);
const KANSAS_CITY_DECLARATION = cite(
  'RSMo 162.492.3',
  '162.492',
  'The name of no candidate for nomination shall be printed on the ballot unless the candidate has at least sixty days prior to the election filed a declaration of candidacy with the secretary of the board of directors containing the signatures of at least two hundred fifty registered voters who are residents of the subdistrict within which the candidate for nomination to a subdistrict office resides, and in case of at-large candidates the signatures of at least five hundred registered voters.',
  '2024-08-28',
);

type Window = {
  readonly from: IsoDate;
  readonly opensWeeks: number;
  readonly closesWeeks: number;
  readonly rollsOverHoliday: boolean;
  readonly citation: Citation;
};

/** Newest first: the text in force on the day a window opens governs it. */
const WINDOWS: readonly Window[] = [
  {
    from: MO_SCHOOL_2026_FROM,
    opensWeeks: 16,
    closesWeeks: 13,
    rollsOverHoliday: true,
    citation: MO_SCHOOL_WINDOW_2026,
  },
  {
    from: MO_SCHOOL_TEXT_FROM,
    opensWeeks: 17,
    closesWeeks: 14,
    rollsOverHoliday: false,
    citation: MO_SCHOOL_WINDOW_2021,
  },
];

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function assertServed(year: number): void {
  if (year < MO_SCHOOL_FIRST_YEAR) {
    throw new RangeError(
      `mo schools: no filing text is read for an election before ${String(MO_SCHOOL_FIRST_YEAR)}: ${String(year)}`,
    );
  }
}

/** RSMo 115.121.3: the first Tuesday after the first Monday in April. */
export function aprilElectionDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 4, MONDAY, 1), TUESDAY);
}

function april(year: number): ContestOut {
  return {
    date: aprilElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: APRIL_DATE,
    electsOutright: false,
  };
}

function contestsFor(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case MO_SCHOOL_APRIL:
      return [april(year)];
    case MO_SCHOOL_APRIL_CYCLE: {
      // No cited text gives the years: only a result-derived cycle does (D-923).
      const cycle = cycleOf(office, undefined);
      return cycle !== undefined && inCycle(cycle, year) ? [april(year)] : [];
    }
    case MO_SCHOOL_ST_CHARLES:
      // Through April 2026 the annual April election; S.B. 1002 (2026) holds over every term to
      // the November general election of 2028 and of each even-numbered year after it.
      if (year <= 2026) {
        return [april(year)];
      }
      if (year < 2028 || year % 2 !== 0) {
        return [];
      }
      return [
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: NOVEMBER_DATE,
          electsOutright: false,
        },
      ];
    case MO_SCHOOL_CHARTER_DATE:
      // The city's charter sets the day and the statute gives no default: no contest (D-330).
      return [];
    default:
      throw new RangeError(`mo schools: unknown schedule ${office.schedule}`);
  }
}

/** A calendar holding every state and federal holiday of the year before, the year and the year after. */
function holidayDates(year: number, holidays: StateHolidays): ReadonlySet<IsoDate> {
  const dates = new Set<IsoDate>();
  for (const y of [year - 1, year, year + 1]) {
    for (const holiday of holidays(y).holidays) {
      dates.add(holiday.date);
    }
    for (const holiday of federalHolidays(y)) {
      dates.add(holiday.date);
    }
  }
  return dates;
}

/** The window in force on the day it opens, with its dates for the election of `date`. */
function windowFor(
  date: IsoDate,
  holidays: StateHolidays,
): { opens: IsoDate; closes: IsoDate; closesCitation: Citation; citation: Citation } {
  for (const window of WINDOWS) {
    const opens = addDays(date, -7 * window.opensWeeks);
    if (opens < window.from) {
      continue;
    }
    const unrolled = addDays(date, -7 * window.closesWeeks);
    let closes = unrolled;
    if (window.rollsOverHoliday) {
      const closed = holidayDates(yearOf(unrolled), holidays);
      while (closed.has(closes)) {
        closes = addDays(closes, 1);
      }
    }
    return { opens, closes, closesCitation: window.citation, citation: window.citation };
  }
  throw new RangeError(`mo schools: no filing window is read for an election on ${date}`);
}

/** RSMo 115.453(4): 5:00 p.m. on the second Friday immediately preceding election day. */
function writeInTrack(date: IsoDate): TrackOut {
  let friday = addDays(date, -1);
  while (weekdayOf(friday) !== FRIDAY) {
    friday = addDays(friday, -1);
  }
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(addDays(friday, -7), WRITE_IN),
    closesTime: computed('17:00', WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, MO_WRITE_IN_NO_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    whereToFile: computed('the election authority', WRITE_IN),
    withdrawalDeadline: null,
  };
}

/** Where the declaration is filed, where a section read names the office for the body. */
function whereToFile(office: OfficeRef): Computed<string> | null {
  if (office.officeTypeId === 'community-college-board') {
    return computed('the secretary of the board of trustees', TRUSTEE_FILING);
  }
  if (office.templateKey === 'special-board-of-education') {
    return computed(
      'the secretary of the board of education of the special school district',
      SPECIAL_FILING,
    );
  }
  // A seven-director district names its own place of filing in its notice (RSMo 115.127.5).
  return null;
}

function declarationTrack(office: OfficeRef, date: IsoDate, holidays: StateHolidays): TrackOut {
  const window = windowFor(date, holidays);
  return {
    track: 'nonpartisan',
    opensOn: computed(window.opens, window.citation),
    closesOn: computed(window.closes, window.closesCitation),
    closesTime: computed('17:00', window.citation),
    petitionOpens: null,
    petitionDue: null,
    // RSMo 115.127.5 / 162.291 declarations require no filing fee and no petition signatures.
    fee: computed({ kind: 'none' }, window.citation),
    signatures: computed({ kind: 'none' }, window.citation),
    alternatives: [],
    whereToFile:
      whereToFile(office) ??
      computed('the school district conducting the election', window.citation),
    withdrawalDeadline: computed(addDays(date, -WITHDRAWAL_DAYS_BEFORE), WITHDRAWAL),
  };
}

function stLouisTrack(date: IsoDate, holidays: StateHolidays): TrackOut {
  // RSMo 162.603 sets no dates, so the RSMo 115.127.5 window governs the petition.
  const window = windowFor(date, holidays);
  return {
    track: 'nonpartisan',
    opensOn: computed(window.opens, window.citation),
    closesOn: computed(window.closes, window.closesCitation),
    closesTime: computed('17:00', window.citation),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: 10_000 }, ST_LOUIS_PETITION),
    // The petition's signature count is not stated in the section read.
    signatures: null,
    alternatives: [],
    whereToFile: computed(
      'the board of election commissioners of the city of St. Louis',
      ST_LOUIS_PETITION,
    ),
    withdrawalDeadline: computed(addDays(date, -WITHDRAWAL_DAYS_BEFORE), WITHDRAWAL),
  };
}

function kansasCityTrack(office: OfficeRef, date: IsoDate): TrackOut {
  const atLarge = office.templateKey === 'board-of-education-kansas-city-at-large';
  return {
    track: 'nonpartisan',
    // The charter's opening day is not read.
    opensOn: null,
    closesOn: computed(addDays(date, -60), KANSAS_CITY_DECLARATION),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, KANSAS_CITY_DECLARATION),
    signatures: computed({ kind: 'fixed', count: atLarge ? 500 : 250 }, KANSAS_CITY_DECLARATION),
    alternatives: [],
    whereToFile: computed('the secretary of the board of directors', KANSAS_CITY_DECLARATION),
    withdrawalDeadline: computed(addDays(date, -WITHDRAWAL_DAYS_BEFORE), WITHDRAWAL),
  };
}

function tracksFor(
  office: OfficeRef,
  { date, kind }: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertServed(yearOf(date));
  if (kind !== 'general') {
    return [];
  }
  switch (office.trackSet) {
    case MO_SCHOOL_DECLARATION:
      return [declarationTrack(office, date, holidays), writeInTrack(date)];
    case MO_SCHOOL_ST_LOUIS_PETITION:
      return [stLouisTrack(date, holidays), writeInTrack(date)];
    case MO_SCHOOL_KANSAS_CITY:
      return [kansasCityTrack(office, date), writeInTrack(date)];
    default:
      throw new RangeError(`mo schools: unknown track set ${office.trackSet}`);
  }
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const DIRECTOR_ELIGIBILITY: Note = {
  quote:
    'Except as provided in section 162.563, the voters of each seven-director district other than urban districts shall, at municipal elections, elect two directors who are citizens of the United States and resident taxpayers of the district, who have resided in the district for one year next preceding their election or appointment, and who are at least twenty-four years of age.',
  sourceUrl: `${REVISOR}162.291`,
  ruleCitation: 'RSMo 162.291',
};
const TRUSTEE_ELIGIBILITY: Note = {
  quote:
    'Candidates for the office of trustee shall be citizens of the United States, at least twenty-one years of age, who have been voters of the district for at least one whole year preceding the election,',
  sourceUrl: `${REVISOR}178.820`,
  ruleCitation: 'RSMo 178.820.5',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The generic steps in the generic order with their generic `when` and form kinds (D-614). */
function plan(eligibility: Note, filing: Note | null): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: MO_SCHOOL_TEXT_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], eligibility),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], filing),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read requires a notarized declaration or a paid notice of the candidate.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SCHOOL_BOARD_PLAN = plan(DIRECTOR_ELIGIBILITY, null);
const TRUSTEE_PLAN = plan(TRUSTEE_ELIGIBILITY, note(TRUSTEE_FILING));

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    track === 'write_in' &&
    on >= LOCAL_FILING_FROM &&
    (officeTypeId === 'school-board' || officeTypeId === 'community-college-board')
  )
    return localWriteInPlan(WRITE_IN);
  if (track !== 'nonpartisan' || on < MO_SCHOOL_TEXT_FROM) {
    return null;
  }
  if (officeTypeId === 'school-board') {
    return localDeclarationPlan(SCHOOL_BOARD_PLAN, on);
  }
  if (officeTypeId === 'community-college-board') {
    return localDeclarationPlan(TRUSTEE_PLAN, on);
  }
  return null;
}

export const moSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [MO_SCHOOL_APRIL, MO_SCHOOL_APRIL_CYCLE, MO_SCHOOL_ST_CHARLES, MO_SCHOOL_CHARTER_DATE],
  trackSets: [MO_SCHOOL_DECLARATION, MO_SCHOOL_ST_LOUIS_PETITION, MO_SCHOOL_KANSAS_CITY],
  runPlanOfficeTypes: ['school-board', 'community-college-board'],
  contests: ({ office, year }) => contestsFor(office, year),
  filingTracks: ({ office, contest }, holidays) => tracksFor(office, contest, holidays),
  certificationDate: ({ contest }) => moLocalCertification(contest),
  runPlan: runPlanFor,
};
