// Maryland's school and education boards (D-950): the elected county boards of education. Each
// board's members are nominated at the statewide primary on a nonpartisan ballot that every
// registered voter of the county may vote in, and elected at the general election, in the years
// its own subtitle of Title 3 of the Education Article gives. The State Board of Education, the
// State Superintendent, the county superintendents, the community college trustees and the
// university regents are appointed, so this part has no schedule for them.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import {
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  TUESDAY,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import { mdLocalCertification } from '../statutory-certification.ts';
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

const STATE = 'MD';

/** Every elected county board of education: the primary that nominates and the general that elects. */
export const MD_SCHOOL_BOARD = 'md_school_board';
/** The certificate of candidacy with the local board, and the write-in certificate. */
export const MD_SCHOOL_NONPARTISAN = 'md_school_nonpartisan';

/** The earliest contest this part's rules are fixtured for (the 2022 gubernatorial calendar). */
const FROM: IsoDate = '2022-01-01';
const FIRST_YEAR = 2022;

function statute(article: 'gel' | 'ged', section: string): string {
  return `https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=${article}&section=${section}&enactments=false`;
}

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The State Board of Elections' 2022 calendar, which publishes the dates the Court of Appeals set. */
const CALENDAR_2022 =
  'https://elections.maryland.gov/elections/archive/2022/2022%20Election%20Calendar.pdf';
const CHAPTER_152_OF_2023 = 'https://mgaleg.maryland.gov/2023RS/Chapters_noln/CH_152_sb0379e.pdf';

/** Md. Code, Elec. Law § 8-201(a)(2): the primary in a gubernatorial and a presidential year. */
export const GUBERNATORIAL_PRIMARY = cite(
  'Md. Code, Elec. Law § 8-201(a)(2)(i)',
  statute('gel', '8-201'),
  'in the year in which the Governor is elected, on the fourth Tuesday in June; and',
  '2026-01-01',
);
export const PRESIDENTIAL_PRIMARY = cite(
  'Md. Code, Elec. Law § 8-201(a)(2)(ii)',
  statute('gel', '8-201'),
  'in the year in which the President of the United States is elected, on the fourth Tuesday in April.',
  '2026-01-01',
);
/** The 2022 primary, moved by the Court of Appeals for redistricting (one-time, D-330). */
export const PRIMARY_2022 = cite(
  'Order of the Court of Appeals of Maryland (2022 legislative districting cases), as published in the State Board of Elections 2022 Gubernatorial Election Calendar',
  CALENDAR_2022,
  'Gubernatorial Primary Election Day. Order by Court of Appeals',
  '2022-01-01',
  '2022-12-31',
);
/** The 2024 primary, moved by Chapter 152 of the Acts of 2023 (one-time, D-330). */
export const PRIMARY_2024 = cite(
  'Chapter 152 of the Acts of 2023 (Senate Bill 379), § 2',
  CHAPTER_152_OF_2023,
  'That, notwithstanding § 8–201 of the Election Law Article, in 2024, the statewide primary election and the primary election for municipal offices in Baltimore City shall be held on the second Tuesday in May.',
  '2024-01-01',
  '2024-12-31',
);
/** Md. Code, Elec. Law § 8-301(a)(2): the general election. */
export const GENERAL_DAY = cite(
  'Md. Code, Elec. Law § 8-301(a)(2)',
  statute('gel', '8-301'),
  'A statewide general election shall be held on the Tuesday following the first Monday in November.',
);
/** Md. Code, Elec. Law § 8-804(a): board candidates are nominated at the primary. */
export const NOMINATED_AT_PRIMARY = cite(
  'Md. Code, Elec. Law § 8-804(a)',
  statute('gel', '8-804'),
  'In each year that one or more members of a board of education are to be elected, candidates shall be nominated at the primary election.',
);
const WRITE_IN_NO_FEE = cite(
  'Md. Code, Election Law § 5-401(a)(1)',
  statute('gel', '5-401'),
  '(a) (1) This section does not apply to a write–in candidate.',
);

/** Md. Code, Elec. Law § 5-303(a)(1): the certificate of candidacy in a gubernatorial year. */
export const FILING_GUBERNATORIAL = cite(
  'Md. Code, Elec. Law § 5-303(a)(1)',
  statute('gel', '5-303'),
  'in the year in which the Governor is elected, a certificate of candidacy shall be filed not later than 9 p.m. on the last Tuesday in February in the year in which the primary election will be held; and',
);
/** Md. Code, Elec. Law § 5-303(a)(2): the certificate of candidacy in any other regular year. */
export const FILING_OTHER = cite(
  'Md. Code, Elec. Law § 5-303(a)(2)',
  statute('gel', '5-303'),
  'for any other regularly scheduled election, a certificate of candidacy shall be filed not later than 9 p.m. on the 95th day before the day on which the primary election will be held.',
);
/** The 2022 filing deadline the Court of Appeals set (one-time). */
export const FILING_2022 = cite(
  'Order of the Court of Appeals of Maryland (2022 legislative districting cases), as published in the State Board of Elections 2022 Gubernatorial Election Calendar',
  CALENDAR_2022,
  'Friday, April 15, 2022 9 pm Candidate Filing Deadline Deadline to file a Certificate of Candidacy . Order by Court of Appeals',
  '2022-01-01',
  '2022-12-31',
);
/** Md. Code, Elec. Law § 5-502(a): withdrawal within 10 days after the filing date. */
export const WITHDRAWAL = cite(
  'Md. Code, Elec. Law § 5-502(a)',
  statute('gel', '5-502'),
  'Subject to § 5–402 of this title, an individual who has filed a certificate of candidacy may withdraw the candidacy by filing a certificate of withdrawal on the form prescribed by the State Board within 10 days after the filing date established under § 5–303 of this title.',
);
const WITHDRAWAL_DAYS = 10;
/** The 2022 withdrawal deadline the Court of Appeals set (one-time). */
export const WITHDRAWAL_2022 = cite(
  'Order of the Court of Appeals of Maryland (2022 legislative districting cases), as published in the State Board of Elections 2022 Gubernatorial Election Calendar',
  CALENDAR_2022,
  'Monday, April 18, 2022 COB Withdrawal of Candidacy Deadline to withdraw candidacy. Order by Court of Appeals',
  '2022-01-01',
  '2022-12-31',
);
/** Md. Code, Elec. Law § 1-301(b): a deadline on a weekend or legal holiday moves to the next business day. */
export const NEXT_BUSINESS_DAY = cite(
  'Md. Code, Elec. Law § 1-301(b)',
  statute('gel', '1-301'),
  'If a computation of time would require an act to be performed on a Saturday, Sunday, or legal holiday, the act shall be performed on the next regular business day following that Saturday, Sunday, or legal holiday.',
);
/** Md. Code, Elec. Law § 5-401(b)(12): the filing fee of a board of education candidate. */
export const FILING_FEE = cite(
  'Md. Code, Elec. Law § 5-401(b)(12)',
  statute('gel', '5-401'),
  'any other public office $25',
);
const FEE_CENTS = 2500;
/** Md. Code, Elec. Law § 5-302(c)(1): a county office's certificate is filed with the local board. */
export const WHERE_TO_FILE = cite(
  'Md. Code, Elec. Law § 5-302(c)(1)',
  statute('gel', '5-302'),
  'If the candidacy is for an office other than an office described in subsection (b) of this section, the certificate of candidacy shall be filed with the local board of the applicable county.',
);
/** Md. Code, Elec. Law § 5-303(c): the write-in certificate. */
export const WRITE_IN = cite(
  'Md. Code, Elec. Law § 5-303(c)',
  statute('gel', '5-303'),
  'Except as provided in subsection (d) of this section, the certificate of candidacy for the election of a write–in candidate shall be filed by the earlier of: (1) 7 days after a total expenditure of at least $51 is made to promote the candidacy by a campaign finance entity of the candidate; or (2) 5 p.m. on the 7th day preceding the start of early voting for which the certificate is filed.',
);
/**
 * Early voting begins the second Thursday before the election (Md. Code, Elec. Law § 10-301.1(c)(1)),
 * 12 days before a Tuesday election; the write-in certificate is due 7 days before that.
 */
export const EARLY_VOTING = cite(
  'Md. Code, Elec. Law § 10-301.1(c)(1)',
  statute('gel', '10-301.1'),
  'beginning the second Thursday before a primary or general election through the Thursday before the election; and',
);
const WRITE_IN_DAYS = 19;

/** A board each of whose members a subtitle elects in one cycle of years, every 4 years. */
type KeyCycle = { readonly first: number; readonly every: number; readonly citation: Citation };

/**
 * The entries whose subtitle elects every seat of the entry in the same years. An entry not listed
 * is asked about every even year: its stagger groups or `elected_in_part` say which are its own,
 * and an entry with neither has years not known yet (D-923).
 */
export const KEYED_CYCLES: Readonly<Record<string, KeyCycle>> = {
  'baltimore-city-board-of-school-commissioners': {
    first: 2022,
    every: 4,
    citation: cite(
      'Md. Code, Educ. § 3-108.1(i)(7)(i)',
      statute('ged', '3-108.1'),
      'At the general election in November 2022 and every 4 years thereafter; and',
    ),
  },
  'baltimore-county-board-of-education': {
    first: 2022,
    every: 4,
    citation: cite(
      'Md. Code, Educ. § 3-2B-01(b)(2)(i)',
      statute('ged', '3-2B-01'),
      'The seven elected members shall be elected at a general election in gubernatorial election years in accordance with § 3–2B–02 of this subtitle.',
    ),
  },
  'howard-board-of-education-districts': {
    first: 2024,
    every: 4,
    citation: cite(
      'Md. Code, Educ. § 3-701(d)(2)(i)1',
      statute('ged', '3-701'),
      'The term of office of each member elected from a councilmanic district, beginning at the 2020 election, is 4 years.',
    ),
  },
  'howard-board-of-education-at-large': {
    first: 2022,
    every: 4,
    citation: cite(
      'Md. Code, Educ. § 3-701(d)(2)(i)2',
      statute('ged', '3-701'),
      'The term of office of each member elected at large, beginning at the 2022 election, is 4 years.',
    ),
  },
  'wicomico-board-of-education': {
    first: 2022,
    every: 4,
    citation: cite(
      'Md. Code, Educ. § 3-13A-02(a)(1)',
      statute('ged', '3-13A-02'),
      'At the general election in 2018 and at the general election every 4 years thereafter; and',
    ),
  },
};

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function isGubernatorial(year: number): boolean {
  return year % 4 === 2;
}

/** The statewide primary of an even `year`, with the text that sets it. */
export function primaryDay(year: number): Computed<IsoDate> {
  if (year === 2022) {
    return computed('2022-07-19', PRIMARY_2022);
  }
  if (year === 2024) {
    return computed(nthWeekdayOfMonth(2024, 5, TUESDAY, 2), PRIMARY_2024);
  }
  return isGubernatorial(year)
    ? computed(nthWeekdayOfMonth(year, 6, TUESDAY, 4), GUBERNATORIAL_PRIMARY)
    : computed(nthWeekdayOfMonth(year, 4, TUESDAY, 4), PRESIDENTIAL_PRIMARY);
}

/** Whether the office's own subtitle elects it in `year` (every even year when it names no cycle). */
function electedIn(office: OfficeRef, year: number): boolean {
  if (year < FIRST_YEAR || year % 2 !== 0) {
    return false;
  }
  const cycle = KEYED_CYCLES[office.templateKey];
  return cycle === undefined || (year - cycle.first) % cycle.every === 0;
}

function boardContests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!electedIn(office, year)) {
    return [];
  }
  const primary = primaryDay(year);
  return [
    {
      date: primary.value,
      kind: 'primary',
      party: null,
      dateCitation: primary.citation,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

/** The certificate of candidacy's last day for the primary of `year`, before any roll. */
function certificateDue(year: number, primary: IsoDate): Computed<IsoDate> {
  if (year === 2022) {
    return computed('2022-04-15', FILING_2022);
  }
  return isGubernatorial(year)
    ? computed(nthWeekdayOfMonth(year, 2, TUESDAY, -1), FILING_GUBERNATORIAL)
    : computed(daysBefore(primary, 95), FILING_OTHER);
}

function rolled(date: Computed<IsoDate>, cal: HolidayCalendar): Computed<IsoDate> {
  return computed(roll(date.value, 'next_business_day', cal), date.citation);
}

function primaryTracks(
  year: number,
  contest: ContestRef,
  cal: HolidayCalendar,
): readonly TrackOut[] {
  const closes = rolled(certificateDue(year, contest.date), cal);
  const withdrawal =
    year === 2022
      ? computed('2022-04-18', WITHDRAWAL_2022)
      : computed(
          roll(addDays(closes.value, WITHDRAWAL_DAYS), 'next_business_day', cal),
          WITHDRAWAL,
        );
  return [
    {
      track: 'nonpartisan',
      // The State Board opens filing by its own policy, not by statute: not given.
      opensOn: null,
      closesOn: closes,
      closesTime: computed('21:00', closes.citation),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'fixed', cents: FEE_CENTS }, FILING_FEE),
      signatures: computed({ kind: 'none' } as const, closes.citation),
      // The waiver for inability to pay (§ 5-401(c)) is not a petition in lieu of the fee.
      alternatives: [],
      whereToFile: computed('the local board of elections of the county', WHERE_TO_FILE),
      withdrawalDeadline: withdrawal,
    },
  ];
}

function generalTracks(contest: ContestRef, cal: HolidayCalendar): readonly TrackOut[] {
  return [
    {
      track: 'write_in',
      opensOn: null,
      closesOn: computed(
        roll(daysBefore(contest.date, WRITE_IN_DAYS), 'next_business_day', cal),
        WRITE_IN,
      ),
      closesTime: computed('17:00', WRITE_IN),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' } as const, WRITE_IN_NO_FEE),
      signatures: computed({ kind: 'none' } as const, WRITE_IN),
      alternatives: [],
      whereToFile: computed('the local board of elections of the county', WHERE_TO_FILE),
      withdrawalDeadline: null,
    },
  ];
}

function boardTracks(contest: ContestRef, cal: HolidayCalendar): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (year < FIRST_YEAR || year % 2 !== 0 || contest.party !== null) {
    return [];
  }
  if (contest.kind === 'primary' && contest.date === primaryDay(year).value) {
    return primaryTracks(year, contest, cal);
  }
  // The State Board's calendars publish a write-in deadline for the general election only.
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    return generalTracks(contest, cal);
  }
  return [];
}

/** The generic steps in the generic order, each with its generic anchor (03b section 4.14). */
function boardTemplate(): RunPlanTemplate {
  const steps: RunPlanTemplateStep[] = GENERIC_RUN_PLAN_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
  }));
  return {
    state: STATE,
    validFrom: FROM,
    steps,
    // No section read sets a notary fee, a required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SCHOOL_BOARD = 'school-board';
const BOARD_TEMPLATE = boardTemplate();

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== SCHOOL_BOARD || on < FROM) {
    return null;
  }
  return track === 'nonpartisan' || track === 'write_in' ? BOARD_TEMPLATE : null;
}

export const mdSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [MD_SCHOOL_BOARD],
  trackSets: [MD_SCHOOL_NONPARTISAN],
  runPlanOfficeTypes: [SCHOOL_BOARD],
  contests: ({ office, year }) => {
    if (office.schedule !== MD_SCHOOL_BOARD) {
      throw new RangeError(`md schools: unknown schedule ${office.schedule}`);
    }
    return boardContests(office, year);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet !== MD_SCHOOL_NONPARTISAN) {
      throw new RangeError(`md schools: unknown track set ${office.trackSet}`);
    }
    return boardTracks(contest, holidays(yearOf(contest.date)));
  },
  certificationDate: ({ contest }) => mdLocalCertification(contest),
  runPlan: schoolRunPlan,
};
