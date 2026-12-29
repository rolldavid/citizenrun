// Illinois's deadline rules (PIPE-rules-api, PIPE-rules-helpers; D-330). The even-year general
// primary and general election and the odd-year consolidated primary and consolidated election of
// 10 ILCS 5/2A-1.1; the petition windows of 10 ILCS 5/7-12 and 10-6, each moved 28 days earlier by
// the 2024 acts (P.A. 103-586 and P.A. 103-600) and versioned on them; the one-time 2022 dates of
// 10 ILCS 5/2A-1.1b; the township caucus certificate of 60 ILCS 1/45-20 (D-667 case 1); write-in
// declarations; the State holidays of 10 ILCS 5/1-6; the Senate's three groups of 10 ILCS 5/29C-10;
// and the canvass days of Article 22. A judge's retention question is a `retention` contest at the
// general election, with the declaration of candidacy to succeed himself that Ill. Const. art. VI,
// sec. 12(d) requires as its `incumbent` track. Petition filing periods close at 5:00 p.m. on the
// last day under 10 ILCS 5/1-4(a).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import {
  MONDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  daysBefore,
  easterSunday,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import { IL_MUNI_FIRST_YEAR, IL_VERIFIED_ELECTED_CLERK_TREASURER } from './cycle-data.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  StateRules,
  TrackOut,
} from '../../types.ts';
import { withBallotNameRule } from '../../ballot-name.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import { selectRunPlan } from '../run-plan-table.ts';
import type { RunPlanTable } from '../run-plan-table.ts';

const STATE = 'IL';

const ILCS = 'https://ilga.gov/Documents/legislation/ilcs/documents/';
const ELECTION_CODE = '00100005';
const TOWNSHIP_CODE = '00600001';
/** P.A. 102-15, the text of Sections 7-12 and 10-6 before the 2024 acts, and Section 2A-1.1b. */
const PA_102_15 = 'https://ilga.gov/Documents/legislation/publicacts/102/102-0015.htm';

function ilcsUrl(act: string, section: string): string {
  return `${ILCS}${act}0K${section}.htm`;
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

function code(section: string, quote: string, validFrom: IsoDate, validTo: IsoDate | null = null) {
  return cite(`10 ILCS 5/${section}`, ilcsUrl(ELECTION_CODE, section), quote, validFrom, validTo);
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Schedules and track sets (the rules interface).

const GENERAL = 'il_general';
const GENERAL_PRIMARY = 'il_general_primary';
const CONSOLIDATED_PRIMARY = 'il_consolidated_primary';
const CONSOLIDATED = 'il_consolidated';
const SENATE = 'il_senate';
const JUDICIAL_RETENTION = 'il_judicial_retention';
const TOWNSHIP = 'il_township';
const PENSION_BOARD = 'il_pension_board';

const ESTABLISHED_PARTY = 'il_established_party';
const CONSOLIDATED_PARTISAN = 'il_consolidated_partisan';
const CONSOLIDATED_NONPARTISAN = 'il_consolidated_nonpartisan';
const TOWNSHIP_CAUCUS = 'il_township_caucus';
const PRECINCT_COMMITTEE = 'il_precinct_committee';
const JUDICIAL = 'il_judicial';
const NO_FILING = 'il_no_filing';
/** A judge's retention question: the declaration of Ill. Const. art. VI, sec. 12(d). */
const COURT_RETENTION = 'il_court_retention';

/** The first year the module serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no rules for ${String(year)}`);
  }
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// ---------------------------------------------------------------------------------------------
// Election dates (10 ILCS 5/2A-1.1; P.A. 102-15 for 2022).

/** The text of 2A-1.1 as P.A. 102-15 and 102-687 left it (effective 17 December 2021). */
const SCHEDULE_FROM = '2021-12-17';

const EVEN_YEAR_DATES = code(
  '2A-1.1',
  '(a) Except as otherwise provided in this Code, in even-numbered years, the general election shall be held on the first Tuesday after the first Monday of November; and an election to be known as the general primary election shall be held on the third Tuesday in March.',
  SCHEDULE_FROM,
);
const ODD_YEAR_DATES = code(
  '2A-1.1',
  '(b) In odd-numbered years, an election to be known as the consolidated election shall be held on the first Tuesday in April except as provided in Section 2A-1.1a of this Code; and an election to be known as the consolidated primary election shall be held on the last Tuesday in February.',
  SCHEDULE_FROM,
);
const PRIMARY_2022 = cite(
  '10 ILCS 5/2A-1.1b(k)',
  PA_102_15,
  '(k) The general primary election shall be held on June 28, 2022.',
  '2022-01-01',
  '2022-12-31',
);

/**
 * The established political parties whose primaries the State holds: the two whose candidates for
 * Governor each polled more than 5% at the last election (10 ILCS 5/10-2). Both appear on every
 * Illinois county clerk's primary notice the fixtures quote.
 */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function generalPrimaryDate(year: number): { date: IsoDate; citation: Citation } {
  if (year === 2022) {
    return { date: '2022-06-28', citation: PRIMARY_2022 };
  }
  return { date: nthWeekdayOfMonth(year, 3, TUESDAY, 3), citation: EVEN_YEAR_DATES };
}

function consolidatedPrimaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 2, TUESDAY, -1);
}

function consolidatedDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 4, TUESDAY, 1);
}

// These three existing elected seats have statutory years, independent of how a
// party nominates. A township assessor may serve several townships, and a highway
// commissioner has a separate district cycle under 605 ILCS 5/6-116.
const TOWNSHIP_YEARS = code(
  '2A-33',
  'In each town where such officials are elected, supervisors, township trustees, township collectors, township clerks multi-township assessors and township assessors shall be elected at the consolidated election in 1981 and at the consolidated election every 4 years thereafter.',
  '2022-01-01',
);
const TOWNSHIP_POSTPONEMENT = code(
  '2A-1.1a',
  'Whenever the date designated in paragraph (b) of Section 2A-1.1 for the consolidated election conflicts with the celebration of Passover, that election shall be postponed to the first Tuesday following the last day of Passover.',
  '2022-01-01',
);

function hasTownshipYears(office: OfficeRef): boolean {
  return (
    office.state === STATE &&
    office.jurisdictionKind === 'township' &&
    office.schedule === TOWNSHIP &&
    office.termYears === 4 &&
    ((office.officeTypeId === 'township-board' &&
      (office.templateKey === 'township-supervisor' ||
        office.templateKey === 'township-trustees')) ||
      (office.officeTypeId === 'township-officer' && office.templateKey === 'township-clerk') ||
      (office.officeTypeId === 'county-assessor' &&
        office.templateKey === 'township-assessor-small'))
  );
}

// The county clerk lists Apr 3 in 2029 and the postponement in 2037. Recheck
// before extending past the published calendar rather than guessing a conflict.
// https://sangamonil.gov/departments/a-c/county-clerk/elections/election-information/future-election-dates-election-calendars
function townshipGeneral(year: number): ContestOut | null {
  if (year < FIRST_SERVED_YEAR || year > 2041 || (year - 1981) % 4 !== 0) return null;
  return year === 2037
    ? general('2037-04-14', TOWNSHIP_POSTPONEMENT)
    : general(consolidatedDate(year), TOWNSHIP_YEARS);
}

function primaries(date: IsoDate, citation: Citation): ContestOut[] {
  return PRIMARY_PARTIES.map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: citation,
    electsOutright: false,
  }));
}

function general(date: IsoDate, citation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation: citation, electsOutright: false };
}

const isEven = (year: number): boolean => year % 2 === 0;

/**
 * The schedules give the day and the parity of the year, never which of those years an office is
 * elected in: that follows from its term and its template's stagger groups (PIPE-expand step 8). An
 * office with no stated term has no year any source gives: it is elected only in its derived
 * cycle's years (D-942), and with none it gets no contest (D-923).
 */
function electedOnCycle(office: OfficeRef, year: number): boolean {
  if (office.termYears !== null) {
    return true;
  }
  const cycle = cycleOf(office, undefined);
  return cycle !== undefined && inCycle(cycle, year);
}

function evenYearContests(year: number, withPrimary: boolean): readonly ContestOut[] {
  const primary = generalPrimaryDate(year);
  return [
    ...(withPrimary ? primaries(primary.date, primary.citation) : []),
    general(novemberElectionDay(year), EVEN_YEAR_DATES),
  ];
}

// The Senate's groups (Ill. Const. art. IV, sec. 2(a); 10 ILCS 5/29C-10). The template's groups A,
// B and C are the "First group", "Second group" and "Third group" of the drawing of 10 ILCS
// 5/29C-15 for the districts of 2021 (P.A. 102-10).
const SENATE_TERMS = code(
  '29C-10',
  'Senators shall be elected from districts in each group of legislative districts on the dates and for terms as follows: First group - 2022 and 2026 for 4 years each, and in 2030 for 2 years; Second group - 2022 for 4 years, 2026 for 2 years, and in 2028 for 4 years; and Third group - 2022 for 2 years, and in 2024 and 2028 for 4 years each.',
  '2021-06-04',
);
const SENATE_YEARS: Readonly<Record<string, readonly number[]>> = {
  A: [2022, 2026, 2030],
  B: [2022, 2026, 2028],
  C: [2022, 2024, 2028],
};

function senateContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const years = office.staggerGroup === null ? undefined : SENATE_YEARS[office.staggerGroup];
  if (years === undefined || !years.includes(year)) {
    // The groups of the next decade are drawn after the 2030 census (10 ILCS 5/29C-15): not known yet.
    return [];
  }
  const primary = generalPrimaryDate(year);
  return [
    ...primaries(primary.date, primary.citation),
    general(novemberElectionDay(year), SENATE_TERMS),
  ];
}

// Judicial retention (Ill. Const. art. VI, sec. 12(d)): the question is put at the general election
// (10 ILCS 5/2A-1.1(a)), separately and without party designation (D-942 O-E).
function retentionContests(year: number): readonly ContestOut[] {
  return [
    {
      date: novemberElectionDay(year),
      kind: 'retention',
      party: null,
      dateCitation: EVEN_YEAR_DATES,
      electsOutright: false,
    },
  ];
}

// 65 ILCS 5/3.1-15-5 (P.A. 102-15, effective June 17, 2021). At or below
// 10,000 residents a city can provide for appointment by ordinance. The office
// reference carries no local selection proof. An old contest or current holder
// cannot establish that the next term is elective. Keep the office itself.
function needsTreasurerReview(office: OfficeRef, year: number): boolean {
  return (
    year >= 2022 &&
    office.templateKey === 'city-treasurer' &&
    office.jurisdictionKind === 'city' &&
    !(office.population !== null && office.population > 10_000)
  );
}

// 10 ILCS 5/2A-27 and 2A-30: in cities (other than Chicago) and villages that elect a clerk or
// treasurer on a regular 4-year cycle, those officers are elected at the same consolidated election
// as the mayor or village president. Town of Cicero (census:162237) votes on the February primary
// day and is excluded.
const CITY_OFFICER_YEARS = code(
  '2A-27',
  'A mayor, a city clerk, and a city treasurer shall be elected in each city that elects those officers (except the City of Chicago) at the consolidated election in 1979 or 1981 (in whichever of those years the terms of those officers expire) and at the consolidated election every 4 years thereafter.',
  '2022-01-01',
);
const VILLAGE_OFFICER_YEARS = code(
  '2A-30',
  'In villages and incorporated towns with a population of less than 50,000, a president shall be elected at the consolidated election in 1979 or 1981 (in whichever of those years the term of the president expires) and every 4 years thereafter, and a clerk shall be elected at the same consolidated election.',
  '2022-01-01',
);
const IL_MAYOR_CYCLE_HEAD: Readonly<Record<string, string>> = {
  'city-clerk': 'mayor',
  'city-treasurer': 'mayor',
  'village-clerk': 'village-president',
  'town-clerk': 'town-president',
};
const IL_FEBRUARY_PRIMARY_UNITS: ReadonlySet<string> = new Set(['census:162237']);

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (needsTreasurerReview(office, year)) return [];
  // Statutory staggered odd-year ward alderpersons (10 ILCS 5/2A-28): pair A on 2025/2029, pair B on 2027/2031.
  if (office.schedule === CONSOLIDATED || office.schedule === CONSOLIDATED_PRIMARY) {
    if (office.templateKey.startsWith('city-alderpersons-') && office.templateKey.endsWith('-a')) {
      if (isEven(year) || (year - 2025) % 4 !== 0) return [];
      return office.schedule === CONSOLIDATED_PRIMARY
        ? [
            ...primaries(consolidatedPrimaryDate(year), ODD_YEAR_DATES),
            general(consolidatedDate(year), ODD_YEAR_DATES),
          ]
        : [general(consolidatedDate(year), ODD_YEAR_DATES)];
    }
    if (office.templateKey.startsWith('city-alderpersons-') && office.templateKey.endsWith('-b')) {
      if (isEven(year) || (year - 2027) % 4 !== 0) return [];
      return office.schedule === CONSOLIDATED_PRIMARY
        ? [
            ...primaries(consolidatedPrimaryDate(year), ODD_YEAR_DATES),
            general(consolidatedDate(year), ODD_YEAR_DATES),
          ]
        : [general(consolidatedDate(year), ODD_YEAR_DATES)];
    }
    if (office.jurisdictionKey != null) {
      const mapKey = `${office.jurisdictionKey}|${office.templateKey}`;
      let first = IL_MUNI_FIRST_YEAR.get(mapKey);
      let yearCitation = ODD_YEAR_DATES;
      if (
        first === undefined &&
        !IL_FEBRUARY_PRIMARY_UNITS.has(office.jurisdictionKey) &&
        IL_VERIFIED_ELECTED_CLERK_TREASURER.has(mapKey)
      ) {
        const headKey = IL_MAYOR_CYCLE_HEAD[office.templateKey];
        if (headKey !== undefined) {
          first = IL_MUNI_FIRST_YEAR.get(`${office.jurisdictionKey}|${headKey}`);
          if (first !== undefined) {
            yearCitation = headKey === 'mayor' ? CITY_OFFICER_YEARS : VILLAGE_OFFICER_YEARS;
          }
        }
      }
      if (first !== undefined) {
        if (isEven(year) || (year - first) % 4 !== 0) return [];
        return office.schedule === CONSOLIDATED_PRIMARY
          ? [
              ...primaries(consolidatedPrimaryDate(year), ODD_YEAR_DATES),
              general(consolidatedDate(year), yearCitation),
            ]
          : [general(consolidatedDate(year), yearCitation)];
      }
    }
  }
  switch (office.schedule) {
    case GENERAL:
      return isEven(year) && electedOnCycle(office, year) ? evenYearContests(year, true) : [];
    case JUDICIAL_RETENTION:
      return isEven(year) && electedOnCycle(office, year) ? retentionContests(year) : [];
    case GENERAL_PRIMARY: {
      if (!isEven(year) || !electedOnCycle(office, year)) {
        return [];
      }
      const primary = generalPrimaryDate(year);
      // The general primary alone elects the party offices on this schedule (D-329): "The one
      // having the highest number of votes shall be such precinct committeeperson of such party for
      // such precinct" (10 ILCS 5/7-8(b)).
      return primaries(primary.date, primary.citation).map((contest) => ({
        ...contest,
        electsOutright: true,
      }));
    }
    case CONSOLIDATED_PRIMARY:
      return isEven(year) || !electedOnCycle(office, year)
        ? []
        : [
            ...primaries(consolidatedPrimaryDate(year), ODD_YEAR_DATES),
            general(consolidatedDate(year), ODD_YEAR_DATES),
          ];
    case CONSOLIDATED:
    case TOWNSHIP:
      if (hasTownshipYears(office)) {
        const election = townshipGeneral(year);
        return election ? [election] : [];
      }
      return isEven(year) || !electedOnCycle(office, year)
        ? []
        : [general(consolidatedDate(year), ODD_YEAR_DATES)];
    case SENATE:
      return senateContests(office, year);
    // The Pension Code leaves each system's trustee elections to the system's board (D-415 row 10).
    case PENSION_BOARD:
      return [];
    default:
      throw new RangeError(`il: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Holidays (10 ILCS 5/1-6(b)).

const HOLIDAYS_RULE = code(
  '1-6',
  "(b) For the purposes of this Section, \"State holiday\" means New Year's Day, Dr. Martin Luther King, Jr.'s Birthday, Lincoln's Birthday, President's Day, Casimir Pulaski's Birthday, Good Friday, Memorial Day, Juneteenth National Freedom Day, Independence Day, Labor Day, Columbus Day, Veterans' Day, Thanksgiving Day, Christmas Day, and any other day from time to time declared by the President of the United States or the Governor of Illinois to be a day during which the agencies of the State of Illinois that are ordinarily open to do business with the public shall be closed for business.",
  '2022-01-01',
);

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** The State holidays of 1-6(b) on the days they fall; a day declared by proclamation is not known ahead. */
function holidays(year: number): HolidayCalendar {
  // A roll near New Year reads the calendar of the year before and after the served years.
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR - 1 || year > LAST_SERVED_YEAR + 1) {
    throw new RangeError(`${STATE}: no holidays for ${String(year)}`);
  }
  const list: Holiday[] = [
    { date: dateIn(year, 1, 1), name: "New Year's Day" },
    { date: nthWeekdayOfMonth(year, 1, MONDAY, 3), name: "Dr. Martin Luther King, Jr.'s Birthday" },
    { date: dateIn(year, 2, 12), name: "Lincoln's Birthday" },
    { date: nthWeekdayOfMonth(year, 2, MONDAY, 3), name: "President's Day" },
    { date: nthWeekdayOfMonth(year, 3, MONDAY, 1), name: "Casimir Pulaski's Birthday" },
    { date: daysBefore(easterSunday(year), 2), name: 'Good Friday' },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Memorial Day' },
    { date: dateIn(year, 6, 19), name: 'Juneteenth National Freedom Day' },
    { date: dateIn(year, 7, 4), name: 'Independence Day' },
    { date: nthWeekdayOfMonth(year, 9, MONDAY, 1), name: 'Labor Day' },
    { date: nthWeekdayOfMonth(year, 10, MONDAY, 2), name: 'Columbus Day' },
    { date: dateIn(year, 11, 11), name: "Veterans' Day" },
    { date: nthWeekdayOfMonth(year, 11, THURSDAY, 4), name: 'Thanksgiving Day' },
    { date: dateIn(year, 12, 25), name: 'Christmas Day' },
  ]
    .map((holiday) => ({ ...holiday, citation: HOLIDAYS_RULE }))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays: list };
}

/** The calendar of `year` with the holidays of the year after it, for a roll across New Year. */
function rollCalendar(year: number): HolidayCalendar {
  const next = holidays(year + 1).holidays;
  return { state: STATE, year, holidays: [...holidays(year).holidays, ...next] };
}

/**
 * 10 ILCS 5/1-6(a): "If the first or last day fixed by law to do any act required or allowed by this
 * Code falls on a State holiday or a Saturday or a Sunday, the period shall extend through the first
 * business day next following the day otherwise fixed as the first or last day".
 */
function businessDay(d: IsoDate): IsoDate {
  return roll(d, 'next_business_day', rollCalendar(yearOf(d)));
}

// ---------------------------------------------------------------------------------------------
// Petition windows.

/** A window `from` to `to` days before the election, or the fixed dates of a one-time act. */
type Window =
  | {
      readonly kind: 'days';
      readonly from: number;
      readonly to: number;
      readonly citation: Citation;
    }
  | {
      readonly kind: 'fixed';
      readonly opens: IsoDate;
      readonly closes: IsoDate;
      readonly citation: Citation;
    };

/** The 2024 acts: P.A. 103-586 (Section 7-12) took effect 3 May 2024. */
const PA_103_586_FROM = '2024-05-03';
/** P.A. 103-600 (Section 10-6) took effect 1 July 2024. */
const PA_103_600_FROM = '2024-07-01';
/**
 * P.A. 103-600 took effect after the 2024 general election's independent filing period had closed
 * (24 June 2024), so the next general election is the first whose general-election window it sets.
 */
const PA_103_600_GENERAL_FROM = '2024-11-06';

// 7-12(1), (2) and (5): the general primary, before and after P.A. 103-586, and the 2022 dates.
const STATE_PETITIONS_2022 = cite(
  '10 ILCS 5/2A-1.1b(c)',
  PA_102_15,
  '(c) Petitions for nomination for congressional, or judicial office, or for any office a nomination for which is made for a territorial division or district which comprises more than one county or is partly in one county and partly in another county or counties (including the Fox Metro Water Reclamation District) for the general primary election may be filed in the principal office of the State Board of Elections beginning on March 7, 2022 but no later than March 14, 2022;',
  '2022-01-01',
  '2022-12-31',
);
const STATE_PETITIONS_OLD = cite(
  '10 ILCS 5/7-12(1)',
  PA_102_15,
  'such petition for nomination shall be filed in the principal office of the State Board of Elections not more than 113 and not less than 106 days prior to the date of the primary',
  '2023-01-01',
  '2024-05-02',
);
const STATE_PETITIONS = code(
  '7-12',
  'such petition for nomination shall be filed in the principal office of the State Board of Elections not more than 141 and not less than 134 days prior to the date of the primary',
  PA_103_586_FROM,
);
const COUNTY_PETITIONS_OLD = cite(
  '10 ILCS 5/7-12(2)',
  PA_102_15,
  '(2) Where the nomination is to be made for a county office or trustee of a sanitary district then such petition shall be filed in the office of the county clerk not more than 113 nor less than 106 days prior to the date of the primary.',
  '2022-01-01',
  '2024-05-02',
);
const COUNTY_PETITIONS = code(
  '7-12',
  '(2) Where the nomination is to be made for a county office or trustee of a sanitary district then such petition shall be filed in the office of the county clerk not more than 141 nor less than 134 days prior to the date of the primary.',
  PA_103_586_FROM,
);
const COMMITTEE_PETITIONS_OLD = cite(
  '10 ILCS 5/7-12(5)',
  PA_102_15,
  '(5) Petitions of candidates for precinct, township or ward committeepersons shall be filed in the office of the county clerk not more than 113 nor less than 106 days prior to the date of the primary.',
  '2022-01-01',
  '2024-05-02',
);
const COMMITTEE_PETITIONS = code(
  '7-12',
  '(5) Petitions of candidates for precinct, township or ward committeepersons shall be filed in the office of the county clerk not more than 141 nor less than 134 days prior to the date of the primary.',
  PA_103_586_FROM,
);
const MUNICIPAL_PETITIONS_OLD = cite(
  '10 ILCS 5/7-12(3)',
  PA_102_15,
  '(3) Where the nomination is to be made for a municipal or township office, such petitions for nomination shall be filed in the office of the local election official, not more than 99 nor less than 92 days prior to the date of the primary;',
  '2022-01-01',
  '2024-05-02',
);
const MUNICIPAL_PETITIONS = code(
  '7-12',
  '(3) Where the nomination is to be made for a municipal or township office, such petitions for nomination shall be filed in the office of the local election official, not more than 127 nor less than 120 days prior to the date of the primary;',
  PA_103_586_FROM,
);

/** 2022's fixed days were March 7 to 14 for every general primary filer (P.A. 102-15). */
const FIXED_2022: Window = {
  kind: 'fixed',
  opens: '2022-03-07',
  closes: '2022-03-14',
  citation: STATE_PETITIONS_2022,
};

function primaryWindows(oldRule: Citation, newRule: Citation): readonly Versioned<Window>[] {
  return [
    { validFrom: '2022-01-01', validTo: '2022-12-31', rule: FIXED_2022 },
    {
      validFrom: '2023-01-01',
      validTo: '2024-05-02',
      rule: { kind: 'days', from: 113, to: 106, citation: oldRule },
    },
    {
      validFrom: PA_103_586_FROM,
      validTo: null,
      rule: { kind: 'days', from: 141, to: 134, citation: newRule },
    },
  ];
}

const STATE_PRIMARY_WINDOWS = primaryWindows(STATE_PETITIONS_OLD, STATE_PETITIONS);
const COUNTY_PRIMARY_WINDOWS = primaryWindows(COUNTY_PETITIONS_OLD, COUNTY_PETITIONS);
const COMMITTEE_PRIMARY_WINDOWS = primaryWindows(COMMITTEE_PETITIONS_OLD, COMMITTEE_PETITIONS);
const MUNICIPAL_PRIMARY_WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: '2022-01-01',
    validTo: '2024-05-02',
    rule: { kind: 'days', from: 99, to: 92, citation: MUNICIPAL_PETITIONS_OLD },
  },
  {
    validFrom: PA_103_586_FROM,
    validTo: null,
    rule: { kind: 'days', from: 127, to: 120, citation: MUNICIPAL_PETITIONS },
  },
];

// 10-6: the general election (independents and new parties), before and after P.A. 103-600.
const GENERAL_PAPERS_2022 = cite(
  '10 ILCS 5/2A-1.1b(m)',
  PA_102_15,
  '(m) Certificates of nomination and nomination papers for the nomination of new political parties and independent candidates for offices to be filled by electors of the entire State, or any district not entirely within a county, or for congressional, State legislative or judicial offices shall be presented to the principal office of the State Board of Elections beginning July 5, 2022 but no later than July 11, 2022.',
  '2022-01-01',
  '2022-12-31',
);
const GENERAL_PAPERS_OLD = cite(
  '10 ILCS 5/10-6',
  PA_102_15,
  'shall be presented to the principal office of the State Board of Elections not more than 141 nor less than 134 days previous to the day of election for which the candidates are nominated.',
  '2023-01-01',
  '2024-11-05',
);
const GENERAL_PAPERS = code(
  '10-6',
  'shall be presented to the principal office of the State Board of Elections not more than 169 nor less than 162 days previous to the day of election for which the candidates are nominated.',
  PA_103_600_GENERAL_FROM,
);
const GENERAL_COUNTY_PAPERS_OLD = cite(
  '10 ILCS 5/10-6',
  PA_102_15,
  'all other certificates for the nomination of candidates shall be filed with the county clerk of the respective counties not more than 141 but at least 134 days previous to the day of such election.',
  '2023-01-01',
  '2024-11-05',
);
const GENERAL_COUNTY_PAPERS = code(
  '10-6',
  'Except as otherwise provided in this Code, all other certificates for the nomination of candidates shall be filed with the county clerk of the respective counties not more than 169 but at least 162 days previous to the day of such election.',
  PA_103_600_GENERAL_FROM,
);

function generalWindows(oldRule: Citation, newRule: Citation): readonly Versioned<Window>[] {
  return [
    {
      validFrom: '2022-01-01',
      validTo: '2022-12-31',
      rule: {
        kind: 'fixed',
        opens: '2022-07-05',
        closes: '2022-07-11',
        citation: GENERAL_PAPERS_2022,
      },
    },
    {
      validFrom: '2023-01-01',
      validTo: '2024-11-05',
      rule: { kind: 'days', from: 141, to: 134, citation: oldRule },
    },
    {
      validFrom: PA_103_600_GENERAL_FROM,
      validTo: null,
      rule: { kind: 'days', from: 169, to: 162, citation: newRule },
    },
  ];
}

const STATE_GENERAL_WINDOWS = generalWindows(GENERAL_PAPERS_OLD, GENERAL_PAPERS);
const COUNTY_GENERAL_WINDOWS = generalWindows(GENERAL_COUNTY_PAPERS_OLD, GENERAL_COUNTY_PAPERS);

// 10-6(2): the consolidated election (nonpartisan, independent and new-party candidates of
// political subdivisions), and the school district sentence, before and after P.A. 103-600.
const LOCAL_PAPERS_OLD = cite(
  '10 ILCS 5/10-6(2)',
  PA_102_15,
  '(2) not more than 113 nor less than 106 days prior to the consolidated election; or',
  '2022-01-01',
  '2024-06-30',
);
const LOCAL_PAPERS = code(
  '10-6',
  '(2) not more than 141 nor less than 134 days prior to the consolidated election; or',
  PA_103_600_FROM,
);
const SCHOOL_PAPERS_OLD = cite(
  '10 ILCS 5/10-6',
  PA_102_15,
  'Certificates of nomination and nomination papers for the nomination of candidates for school district offices to be filled at consolidated elections shall be filed with the county clerk or county board of election commissioners of the county in which the principal office of the school district is located not more than 113 nor less than 106 days before the consolidated election.',
  '2022-01-01',
  '2024-06-30',
);
const SCHOOL_PAPERS = code(
  '10-6',
  'Certificates of nomination and nomination papers for the nomination of candidates for school district offices to be filled at consolidated elections shall be filed with the county clerk or county board of election commissioners of the county in which the principal office of the school district is located not more than 141 nor less than 134 days before the consolidated election.',
  PA_103_600_FROM,
);

function consolidatedWindows(oldRule: Citation, newRule: Citation): readonly Versioned<Window>[] {
  return [
    {
      validFrom: '2022-01-01',
      validTo: '2024-06-30',
      rule: { kind: 'days', from: 113, to: 106, citation: oldRule },
    },
    {
      validFrom: PA_103_600_FROM,
      validTo: null,
      rule: { kind: 'days', from: 141, to: 134, citation: newRule },
    },
  ];
}

const LOCAL_WINDOWS = consolidatedWindows(LOCAL_PAPERS_OLD, LOCAL_PAPERS);
const SCHOOL_WINDOWS = consolidatedWindows(SCHOOL_PAPERS_OLD, SCHOOL_PAPERS);

// 60 ILCS 1/45-20(b): the township caucus certificate, not moved by the 2024 acts (D-667 case 1).
const CAUCUS_CERTIFICATE = cite(
  '60 ILCS 1/45-20(b)',
  ilcsUrl(TOWNSHIP_CODE, '45-20'),
  '(b) The chairman of the township central committee shall, not more than 113 nor less than 106 days before the township election, file nomination papers as provided in this Section. The nomination papers shall consist of (i) a certification by the chairman of the names of all candidates for office in the township nominated at the caucus and (ii) a statement of candidacy by each candidate in the form prescribed in the general election law.',
  '2016-06-30',
);
const CAUCUS_WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: '2022-01-01',
    validTo: null,
    rule: { kind: 'days', from: 113, to: 106, citation: CAUCUS_CERTIFICATE },
  },
];

type Dates = { readonly opensOn: Computed<IsoDate>; readonly closesOn: Computed<IsoDate> };

function windowDates(versions: readonly Versioned<Window>[], contestDate: IsoDate): Dates {
  const window = selectVersion(versions, contestDate);
  if (window.kind === 'fixed') {
    // The one-time act fixes both days "notwithstanding any other law" (2A-1.1b(a)).
    return {
      opensOn: computed(window.opens, window.citation),
      closesOn: computed(window.closes, window.citation),
    };
  }
  return {
    opensOn: computed(businessDay(daysBefore(contestDate, window.from)), window.citation),
    closesOn: computed(businessDay(daysBefore(contestDate, window.to)), window.citation),
  };
}

// ---------------------------------------------------------------------------------------------
// Write-in declarations (10 ILCS 5/7-59(b), 17-16.1; 2A-1.1b(h) for 2022).

const WRITE_IN_PRIMARY_2022 = cite(
  '10 ILCS 5/2A-1.1b(h)',
  PA_102_15,
  '(h) A notarized declaration of intent to be a write-in candidate for the general primary election shall be filed with the proper election authority or authorities no later than April 28, 2022.',
  '2022-01-01',
  '2022-12-31',
);
const WRITE_IN_PRIMARY = code(
  '7-59',
  '(b) Except as otherwise provided in this Code, write-in votes shall be counted only for persons who have filed notarized declarations of intent to be write-in candidates with the proper election authority or authorities not later than 61 days prior to the primary.',
  '2023-01-01',
);
const WRITE_IN_ELECTION = code(
  '17-16.1',
  'Except as otherwise provided in this Code, write-in votes shall be counted only for persons who have filed notarized declarations of intent to be write-in candidates with the proper election authority or authorities not later than 61 days prior to the election.',
  '2021-06-17',
);
const WRITE_IN_WHERE = code(
  '17-16.1',
  'with the proper election authority or authorities',
  '2021-06-17',
);

function writeInTrack(contest: ContestRef): TrackOut {
  let closesOn: Computed<IsoDate>;
  if (contest.kind === 'primary' && yearOf(contest.date) === 2022) {
    closesOn = computed('2022-04-28', WRITE_IN_PRIMARY_2022);
  } else {
    const rule = contest.kind === 'primary' ? WRITE_IN_PRIMARY : WRITE_IN_ELECTION;
    closesOn = computed(businessDay(daysBefore(contest.date, 61)), rule);
  }
  return {
    track: 'write_in',
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, closesOn.citation),
    signatures: computed({ kind: 'none' }, closesOn.citation),
    alternatives: [],
    // The primary's own section (and 2022's special act) also names the
    // recipient. Do not borrow the general-election proof for that field.
    whereToFile:
      contest.kind === 'primary'
        ? computed('the proper election authority or authorities', {
            ...closesOn.citation,
            quote: 'with the proper election authority or authorities',
          })
        : computed('the election authority', WRITE_IN_WHERE),
    withdrawalDeadline: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Where papers are filed.

/** Office types 7-12(1) and 10-6 send to the State Board of Elections. */
const STATE_BOARD_FILERS: ReadonlySet<string> = new Set([
  'us-senate',
  'us-house',
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
  'state-appellate-judge',
  'trial-judge',
]);

const FILE_WITH_STATE_BOARD = code(
  '7-12',
  'filed in the principal office of the State Board of Elections',
  '2021-06-17',
);
const FILE_WITH_COUNTY_CLERK = code(
  '7-12',
  'shall be filed in the office of the county clerk',
  '2021-06-17',
);
const FILE_WITH_LOCAL_OFFICIAL = code(
  '7-12',
  'such petitions for nomination shall be filed in the office of the local election official',
  '2021-06-17',
);
const PAPERS_WITH_STATE_BOARD = code(
  '10-6',
  'shall be presented to the principal office of the State Board of Elections',
  '2021-06-17',
);
const PAPERS_WITH_COUNTY_CLERK = code(
  '10-6',
  'all other certificates for the nomination of candidates shall be filed with the county clerk of the respective counties',
  '2021-06-17',
);
const PAPERS_WITH_LOCAL_OFFICIAL = code(
  '10-6',
  'shall be filed with the local election official of such subdivision:',
  '2021-06-17',
);
const PAPERS_SCHOOL = code(
  '10-6',
  'shall be filed with the county clerk or county board of election commissioners of the county in which the principal office of the school district is located',
  '2021-06-17',
);
const CAUCUS_NO_PETITION = cite(
  '60 ILCS 1/45-20(b)',
  ilcsUrl(TOWNSHIP_CODE, '45-20'),
  'The nomination papers shall consist of (i) a certification by the chairman of the names of all candidates for office in the township nominated at the caucus and (ii) a statement of candidacy by each candidate in the form prescribed in the general election law.',
  '2016-06-30',
);
const CAUCUS_WITH_TOWNSHIP_CLERK = cite(
  '60 ILCS 1/45-20(b)',
  ilcsUrl(TOWNSHIP_CODE, '45-20'),
  'The nomination papers shall be filed in the office of the township clerk, except that if the township is entirely within the corporate limits of a city, village, or incorporated town under the jurisdiction of a board of election commissioners, the nomination papers shall be filed in the office of the board of election commissioners instead of the township clerk.',
  '2016-06-30',
);

function stateBoardFiler(office: OfficeRef): boolean {
  return STATE_BOARD_FILERS.has(office.officeTypeId);
}

const PETITION_CLOSING_HOUR = cite(
  '10 ILCS 5/1-4(a)',
  ilcsUrl(ELECTION_CODE, '1-4'),
  'In any case in which this Act prescribes a period of time within which petitions for nomination must be filed, the office in which petitions must be filed shall remain open for the receipt of such petitions until 5:00 P.M. on the last day of the filing period.',
  '2021-06-17',
);

function track(kind: TrackOut['track'], dates: Dates, whereToFile: Computed<string>): TrackOut {
  return {
    track: kind,
    opensOn: dates.opensOn,
    closesOn: dates.closesOn,
    closesTime: computed('17:00', PETITION_CLOSING_HOUR),
    petitionOpens: null,
    petitionDue: null,
    // Petition-only filing; the Illinois Election Code charges no filing fee.
    fee: computed({ kind: 'none' }, dates.closesOn.citation),
    signatures: null,
    alternatives: [],
    whereToFile,
    withdrawalDeadline: null,
  };
}

// Statutory primary signature ranges (10 ILCS 5/7-10(a), (c)) and Article 10 circulation
// window (10 ILCS 5/10-4), applied from 2023/2024 (the 2022 general election cycle had its
// own one-time circulation and filing provisions under 10 ILCS 5/2A-1.1b).
const STATEWIDE_PRIMARY_SIGNATURES = cite(
  '10 ILCS 5/7-10(a)',
  ilcsUrl(ELECTION_CODE, '7-10'),
  '(a) If for a State office, or for delegate or alternate delegate to be elected from the State at large to a National nominating convention, by not less than 5,000 nor more than 10,000 primary electors of his party.',
  '2022-01-07',
);
const STATE_SENATE_SIGNATURES = cite(
  '10 ILCS 5/7-10(c)',
  ilcsUrl(ELECTION_CODE, '7-10'),
  "all petitions for nomination for the office of State Senator shall be signed by at least 1,000 but not more than 3,000 of the qualified primary electors of the candidate's party in his legislative district.",
  '2022-01-07',
);
const STATE_HOUSE_SIGNATURES = cite(
  '10 ILCS 5/7-10(c)',
  ilcsUrl(ELECTION_CODE, '7-10'),
  "Except as otherwise provided in this Code, all petitions for nomination for the office of Representative in the General Assembly shall be signed by at least 500 but not more than 1,500 of the qualified primary electors of the candidate's party in his or her representative district.",
  '2022-01-07',
);
const ARTICLE_10_CIRCULATION = code(
  '10-4',
  'Except as otherwise provided in this Code, no petition sheet shall be circulated more than 90 days preceding the last day provided in Section 10-6 for the filing of such petition.',
  '2022-01-07',
);
const STATEWIDE_PRIMARY_TYPES: ReadonlySet<string> = new Set([
  'us-senate',
  'governor',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'statewide-executive-other',
]);

function primarySignatures(office: OfficeRef): Computed<SignatureRule> | null {
  if (office.jurisdictionKind !== 'state') return null;
  if (STATEWIDE_PRIMARY_TYPES.has(office.officeTypeId)) {
    return computed({ kind: 'range', min: 5000, max: 10000 }, STATEWIDE_PRIMARY_SIGNATURES);
  }
  if (office.officeTypeId === 'state-senate') {
    return computed({ kind: 'range', min: 1000, max: 3000 }, STATE_SENATE_SIGNATURES);
  }
  if (office.officeTypeId === 'state-house') {
    return computed({ kind: 'range', min: 500, max: 1500 }, STATE_HOUSE_SIGNATURES);
  }
  return null;
}

function withPetitionWindow(
  base: TrackOut,
  circulation: Citation,
  apply: boolean,
  signatures: Computed<SignatureRule> | null = null,
): TrackOut {
  if (!apply) return base;
  return {
    ...base,
    petitionOpens: computed(daysBefore(base.closesOn.value, 90), circulation),
    petitionDue: base.closesOn,
    signatures: base.signatures ?? signatures,
  };
}

function establishedPartyTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  const onStateBoard = stateBoardFiler(office);
  const regularPost2022 = yearOf(contest.date) >= 2024;
  if (contest.kind === 'primary') {
    const windows = onStateBoard ? STATE_PRIMARY_WINDOWS : COUNTY_PRIMARY_WINDOWS;
    const where = onStateBoard
      ? computed('the State Board of Elections', FILE_WITH_STATE_BOARD)
      : computed('the county clerk', FILE_WITH_COUNTY_CLERK);
    const primary = withPetitionWindow(
      track('party_primary', windowDates(windows, contest.date), where),
      PRECINCT_CIRCULATION,
      regularPost2022,
      primarySignatures(office),
    );
    return [primary, writeInTrack(contest)];
  }
  if (contest.kind === 'general') {
    const windows = onStateBoard ? STATE_GENERAL_WINDOWS : COUNTY_GENERAL_WINDOWS;
    const where = onStateBoard
      ? computed('the State Board of Elections', PAPERS_WITH_STATE_BOARD)
      : computed('the county clerk', PAPERS_WITH_COUNTY_CLERK);
    const independent = withPetitionWindow(
      track('independent', windowDates(windows, contest.date), where),
      ARTICLE_10_CIRCULATION,
      regularPost2022,
    );
    return [independent, writeInTrack(contest)];
  }
  return [];
}

// P.A. 102-692. The 2022 general primary had its own circulation window
// (§ 2A-1.1b). Use this rule only for subsequent regular general primaries.
const PRECINCT_MINIMUM = cite(
  '10 ILCS 5/7-10(i)',
  ilcsUrl(ELECTION_CODE, '7-10'),
  "Except as otherwise provided in this Code, if a candidate seeks to run for precinct committeeperson, then the candidate's petition for nomination must contain at least 10 signatures of the primary electors of his or her party for the precinct.",
  '2022-01-07',
);
const PRECINCT_CIRCULATION = code(
  '7-10',
  'Except as otherwise provided in this Code, no petition sheet shall be circulated more than 90 days preceding the last day provided in Section 7-12 for the filing of such petition.',
  '2022-01-07',
);

function precinctCommitteeTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (contest.kind !== 'primary') return [];
  const dates = windowDates(COMMITTEE_PRIMARY_WINDOWS, contest.date);
  const primary = track(
    'party_primary',
    dates,
    computed('the county clerk', FILE_WITH_COUNTY_CLERK),
  );
  const year = yearOf(contest.date);
  const county = office.countyGeoid;
  // The Cook ward/township offices also use this track set. § 7-10(i) sets
  // different thresholds for those offices. § 7-8(b) excludes Cook precincts.
  const precinct =
    office.state === STATE &&
    office.jurisdictionKind === 'party' &&
    office.officeTypeId === 'party-precinct-committee' &&
    office.templateKey === 'precinct-committeeperson' &&
    office.schedule === GENERAL_PRIMARY &&
    office.partisan === true &&
    county !== null &&
    /^17\d{2}[13579]$/.test(county) &&
    county <= '17203' &&
    county !== '17031' &&
    PRIMARY_PARTIES.some((party) => party === contest.party) &&
    year >= 2024 &&
    isEven(year) &&
    contest.date === generalPrimaryDate(year).date;
  return [
    precinct
      ? {
          ...primary,
          petitionOpens: computed(daysBefore(dates.closesOn.value, 90), PRECINCT_CIRCULATION),
          petitionDue: dates.closesOn,
          signatures: computed({ kind: 'fixed' as const, count: 10 }, PRECINCT_MINIMUM),
        }
      : primary,
    writeInTrack(contest),
  ];
}

function consolidatedPartisanTracks(contest: ContestRef): readonly TrackOut[] {
  const regularPost2022 = yearOf(contest.date) >= 2023;
  if (contest.kind === 'primary') {
    return [
      withPetitionWindow(
        track(
          'party_primary',
          windowDates(MUNICIPAL_PRIMARY_WINDOWS, contest.date),
          computed('the local election official', FILE_WITH_LOCAL_OFFICIAL),
        ),
        PRECINCT_CIRCULATION,
        regularPost2022,
      ),
      writeInTrack(contest),
    ];
  }
  if (contest.kind === 'general') {
    return [
      withPetitionWindow(
        track(
          'independent',
          windowDates(LOCAL_WINDOWS, contest.date),
          computed('the local election official', PAPERS_WITH_LOCAL_OFFICIAL),
        ),
        ARTICLE_10_CIRCULATION,
        regularPost2022,
      ),
      writeInTrack(contest),
    ];
  }
  return [];
}

function consolidatedNonpartisanTracks(
  office: OfficeRef,
  contest: ContestRef,
): readonly TrackOut[] {
  if (contest.kind !== 'general') {
    return [];
  }
  const school = office.jurisdictionKind === 'school_district';
  return [
    withPetitionWindow(
      track(
        'nonpartisan',
        windowDates(school ? SCHOOL_WINDOWS : LOCAL_WINDOWS, contest.date),
        school
          ? computed('the county clerk', PAPERS_SCHOOL)
          : computed('the local election official', PAPERS_WITH_LOCAL_OFFICIAL),
      ),
      ARTICLE_10_CIRCULATION,
      yearOf(contest.date) >= 2023,
    ),
    writeInTrack(contest),
  ];
}

// Include the ordinary filing office with the deadline. The separate where-to-file
// proof below gives the municipal election board exception on the same page.
const TOWNSHIP_INDEPENDENT_WINDOWS = consolidatedWindows(
  LOCAL_PAPERS_OLD,
  code(
    '10-6',
    'Except as otherwise provided in this Code, certificates of nomination and nomination papers for the nomination of candidates for the other offices of political subdivisions to be filled at regular elections other than the general election shall be filed with the local election official of such subdivision: (1) (blank); (2) not more than 141 nor less than 134 days prior to the consolidated election; or',
    PA_103_600_FROM,
  ),
);
const INDEPENDENT_TOWNSHIP_BOARD_EXCEPTION = code(
  '10-6',
  "However, where a political subdivision's boundaries are co-extensive with or are entirely within the jurisdiction of a municipal board of election commissioners, the certificates of nomination and nomination papers for candidates for such political subdivision offices shall be filed in the office of such Board.",
  '2021-06-17',
);

// 60 ILCS 1/45-5 excludes certain townships above 5,000. Section 45-55 permits
// party-specific primaries above 15,000 or in counties over 3 million (Cook).
// Without coverage or party determinations, show only the unambiguous subset.
function townshipCaucusApplies(office: OfficeRef): boolean {
  const county = office.countyGeoid;
  return (
    office.state === STATE &&
    office.jurisdictionKind === 'township' &&
    office.schedule === TOWNSHIP &&
    office.partisan === true &&
    county !== null &&
    /^17[0-9]{2}[13579]$/u.test(county) &&
    county <= '17203' &&
    county !== '17031' &&
    office.population !== null &&
    Number.isInteger(office.population) &&
    office.population > 0 &&
    office.population <= 5000
  );
}

/** The caucus certificate is the party_primary track of the consolidated contest (D-667 case 1). */
function townshipCaucusTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (contest.kind !== 'general' || contest.party !== null) return [];
  if (hasTownshipYears(office) && townshipGeneral(yearOf(contest.date))?.date !== contest.date) {
    return [];
  }
  const tracks: TrackOut[] = [];
  if (townshipCaucusApplies(office)) {
    tracks.push({
      ...track(
        'party_primary',
        windowDates(CAUCUS_WINDOWS, contest.date),
        computed(
          'For caucus nominations, the committee chair files with the township clerk. If the township is entirely within a city, village or incorporated town under a board of election commissioners, file with that board.',
          CAUCUS_WITH_TOWNSHIP_CLERK,
        ),
      ),
      // Caucus nominations file a certificate under 60 ILCS 1/45-20 rather than a nominating petition.
      closesTime: null,
      signatures: computed({ kind: 'none' }, CAUCUS_NO_PETITION),
    });
  }
  tracks.push(
    track(
      'independent',
      windowDates(TOWNSHIP_INDEPENDENT_WINDOWS, contest.date),
      computed(
        'File with the local election official. If a municipal board of election commissioners has jurisdiction over the entire township, file with that board.',
        INDEPENDENT_TOWNSHIP_BOARD_EXCEPTION,
      ),
    ),
    writeInTrack(contest),
  );
  return tracks;
}

// The declaration of candidacy to succeed himself (Ill. Const. art. VI, sec. 12(d)): due six months
// before the general election, which is always the Sunday 184 days before it. The calendars give it
// on that Sunday, unmoved, and no opening day is stated.
const CONSTITUTION_1970 = 'https://ilga.gov/commission/lrb/con6.htm';
const RETENTION_DECLARATION = cite(
  'Ill. Const. art. VI, sec. 12(d)',
  CONSTITUTION_1970,
  '(d) Not less than six months before the general election preceding the expiration of his term of office, a Supreme, Appellate or Circuit Judge who has been elected to that office may file in the office of the Secretary of State a declaration of candidacy to succeed himself.',
  '1971-07-01',
);
/** Six months before a general election in early November: the same day of May, 184 days earlier. */
const RETENTION_DECLARATION_DAYS = 184;

function retentionDeclarationTracks(contest: ContestRef): readonly TrackOut[] {
  if (contest.kind !== 'retention') {
    return [];
  }
  return [
    {
      track: 'incumbent',
      opensOn: null,
      closesOn: computed(
        daysBefore(contest.date, RETENTION_DECLARATION_DAYS),
        RETENTION_DECLARATION,
      ),
      closesTime: null,
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, RETENTION_DECLARATION),
      signatures: computed({ kind: 'none' }, RETENTION_DECLARATION),
      alternatives: [],
      whereToFile: computed('the Secretary of State', RETENTION_DECLARATION),
      withdrawalDeadline: null,
    },
  ];
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertServed(yearOf(contest.date));
  if (needsTreasurerReview(office, yearOf(contest.date))) return [];
  switch (office.trackSet) {
    case ESTABLISHED_PARTY:
    case JUDICIAL:
      return establishedPartyTracks(office, contest);
    case PRECINCT_COMMITTEE:
      return precinctCommitteeTracks(office, contest);
    case CONSOLIDATED_PARTISAN:
      return consolidatedPartisanTracks(contest);
    case CONSOLIDATED_NONPARTISAN:
      return consolidatedNonpartisanTracks(office, contest);
    case TOWNSHIP_CAUCUS:
      return townshipCaucusTracks(office, contest);
    case NO_FILING:
      return [];
    case COURT_RETENTION:
      return retentionDeclarationTracks(contest);
    default:
      throw new RangeError(`il: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): Article 22's canvass days. A primary's canvass has no day the code fixes
// (10 ILCS 5/7-56), so it gives none.

const STATE_BOARD_CANVASS = code(
  '22-7',
  'The State Board of Elections, shall proceed within 31 days after the election, and sooner if all the returns are received, to canvass the votes given for United States Senators and Representatives to Congress, State executive officers, judges of the Supreme Court, judges of the Appellate Court, judges of the Circuit Court, Senators, Representatives to the General Assembly,',
  '2007-08-21',
);
const COUNTY_CANVASS = code(
  '22-1',
  'Within 21 days after the close of the election at which candidates for offices hereinafter named in this Section are voted upon, the election authorities of the respective counties shall open the returns and make abstracts of the votes',
  '2019-01-01',
);
const CONSOLIDATED_CANVASS = code(
  '22-17',
  '(a) Except as provided in subsection (b), the canvass of votes cast at the consolidated election shall be conducted by the election authority within 21 days after the close of such elections.',
  '2016-06-30',
);

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  // A retention question is on the general election ballot and canvassed with it.
  if (contest.kind !== 'general' && contest.kind !== 'retention') {
    return null;
  }
  const month = Number(contest.date.slice(5, 7));
  if (
    month === 4 ||
    office.schedule === CONSOLIDATED ||
    office.schedule === CONSOLIDATED_PRIMARY ||
    office.schedule === TOWNSHIP
  ) {
    return computed(addDays(contest.date, 21), CONSOLIDATED_CANVASS);
  }
  return stateBoardFiler(office)
    ? computed(addDays(contest.date, 31), STATE_BOARD_CANVASS)
    : computed(addDays(contest.date, 21), COUNTY_CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479). Nomination papers are a petition and a statement of
// candidacy filed together, so signatures are due when the papers close.

/** The newest text the notes quote: 10 ILCS 5/9-3 as P.A. 103-467 left it (effective 4 August 2023). */
const RUN_PLAN_FROM: IsoDate = '2023-08-04';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, quote: string, act = ELECTION_CODE, prefix = '10 ILCS 5'): Note {
  return { quote, sourceUrl: ilcsUrl(act, section), ruleCitation: `${prefix}/${section}` };
}

const PRIMARY_PETITION_WITH_STATEMENT = note(
  '7-10',
  'Each petition must include as a part thereof, a statement of candidacy for each of the candidates filing, or in whose behalf the petition is filed.',
);
const PAPERS_WITH_STATEMENT = note(
  '10-5',
  'Such certificate of nomination or nomination papers in addition shall include as a part thereof, the oath required by Section 7-10.1 of this Act and must include a statement of candidacy for each of the candidates named therein,',
);
const CAUCUS_PAPERS = note(
  '45-20',
  'The nomination papers shall consist of (i) a certification by the chairman of the names of all candidates for office in the township nominated at the caucus and (ii) a statement of candidacy by each candidate in the form prescribed in the general election law.',
  TOWNSHIP_CODE,
  '60 ILCS 1',
);
const COMMITTEE_REGISTRATION = note(
  '9-3',
  'Every political committee shall file with the State Board of Elections a statement of organization within 10 business days of the creation of such committee,',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

function runPlanTemplate(notes: StepNotes, signaturesWithPapers: boolean): RunPlanTemplate {
  const steps: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    const changed =
      signaturesWithPapers && step.id === 'collect_signatures'
        ? { anchor: 'closes_on' as const }
        : {};
    steps.push({
      ...step,
      ...changed,
      formKinds: [...step.formKinds],
      note: notes[step.id] ?? null,
    });
    if (step.id === 'prepare_declaration') {
      // 9-3 counts from the committee's creation, a date the data does not hold: no anchor.
      steps.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: COMMITTEE_REGISTRATION,
      });
    }
  }
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps,
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function only(t: RunPlanTemplate): RunPlanTable[number]['versions'] {
  return [{ validFrom: t.validFrom, validTo: null, rule: t }];
}

// A write-in declaration is separate from nomination papers. Neither the
// ordinary petition nor a campaign committee follows from choosing this route.
function writeInPlan(notes: StepNotes): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: '2026-12-20',
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: notes[step.id] ?? null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

// Precinct committeepersons are elected at the primary. Section 7-59(b)
// specifies the form and filing authority. Do not carry a local-cycle form
// number into the next general primary or treat a declaration as an election.
const PRECINCT_WRITE_IN = writeInPlan({
  prepare_declaration: note(
    '7-59',
    'Forms for the declaration of intent to be a write-in candidate shall be supplied by the election authorities. Such declaration shall specify the office for which the person seeks nomination or election as a write-in candidate.',
  ),
  file_paperwork: note(
    '7-59',
    'notarized declarations of intent to be write-in candidates with the proper election authority or authorities',
  ),
});

// The state guide covers both consolidated dates. It identifies the form,
// not an entitlement to run or a fillable asset. Deadlines stay on the track.
const MUNICIPAL_WRITE_IN_2027 = writeInPlan({
  prepare_declaration: {
    sourceUrl:
      'https://www.elections.il.gov/agencyforms/1%20CANDIDATES%20GUIDE/2027%20Candidates%20Guide.pdf',
    ruleCitation:
      'Illinois State Board of Elections, 2027 Candidates Guide, Write-In Candidates (10 ILCS 5/7-59(b), 17-16.1, 18-9.1)',
    quote:
      'A write-in candidate must file a notarized Declaration of Intent to be a Write-In Candidate (SBE Form P-1F)',
  },
});
const MUNICIPAL_WRITE_IN_TYPES = new Set(['mayor', 'city-officer', 'city-council']);

const IL_RUN_PLANS: RunPlanTable = [
  {
    officeTypes: ['party-precinct-committee'],
    tracks: ['write_in'],
    versions: only(PRECINCT_WRITE_IN),
  },
  // The township caucus nominee: the caucus certificate is its party_primary track (contract gap 2).
  {
    officeTypes: ['township-board', 'township-officer'],
    tracks: ['party_primary'],
    versions: only(runPlanTemplate({ choose_ballot_line: CAUCUS_PAPERS }, false)),
  },
  {
    officeTypes: 'all',
    tracks: ['party_primary'],
    versions: only(
      runPlanTemplate(
        {
          collect_signatures: PRIMARY_PETITION_WITH_STATEMENT,
          prepare_declaration: PRIMARY_PETITION_WITH_STATEMENT,
        },
        true,
      ),
    ),
  },
  {
    officeTypes: 'all',
    tracks: ['independent', 'nonpartisan'],
    versions: only(
      runPlanTemplate(
        { collect_signatures: PAPERS_WITH_STATEMENT, prepare_declaration: PAPERS_WITH_STATEMENT },
        true,
      ),
    ),
  },
];

// ---------------------------------------------------------------------------------------------
// County pay (D-317): no county officer's pay is computed here (countyPay answers null). The
// State's Attorney's salary of 55 ILCS 5/4-2001(a) is the statute's amount "or as set by the
// Compensation Review Board, whichever is greater", and no official source states the Board's figure.

export const ilBaseRules: StateRules = {
  state: STATE,
  schedules: [
    GENERAL,
    GENERAL_PRIMARY,
    CONSOLIDATED_PRIMARY,
    CONSOLIDATED,
    SENATE,
    JUDICIAL_RETENTION,
    TOWNSHIP,
    PENSION_BOARD,
  ],
  trackSets: [
    ESTABLISHED_PARTY,
    CONSOLIDATED_PARTISAN,
    CONSOLIDATED_NONPARTISAN,
    TOWNSHIP_CAUCUS,
    PRECINCT_COMMITTEE,
    JUDICIAL,
    NO_FILING,
    COURT_RETENTION,
  ],
  holidays,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  countyPay: () => null,
  runPlan: (officeTypeId, track, on) => {
    if (track === 'write_in' && MUNICIPAL_WRITE_IN_TYPES.has(officeTypeId)) {
      return on >= MUNICIPAL_WRITE_IN_2027.validFrom && on <= '2027-04-06'
        ? MUNICIPAL_WRITE_IN_2027
        : null;
    }
    return withBallotNameRule(
      selectRunPlan(IL_RUN_PLANS, officeTypeId, track, on),
      STATE,
      officeTypeId,
      track,
      on,
    );
  },
};
