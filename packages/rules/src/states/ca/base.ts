// California's deadline rules. The voter-nominated (top-two) primary with its declaration window
// from the 113th to the 88th day before 2027 and from the 120th to the 95th day from 1 January
// 2027 (SB 715, Stats. 2026, ch. 978), the county central committees at the presidential primary
// from the 158th day (165th from 2027), write-in statements from the 57th to the 14th day, the
// nonpartisan county and judicial offices whose primary elects a majority winner, the odd-year
// district and school elections, city nomination windows (Elections Code §§ 10220, 10407), the
// retention declarations of the appellate courts, and the superior court candidates' declaration
// of intention (Elections Code section 8023) from the 127th to the 118th day (134th to 125th from
// 2027). The extension of Elections Code section 8022, when an incumbent does not file, is not a
// track: it is known only after the close of the regular period and reaches the data as a county
// notice. Nor, for the same reason, is the extension of section 8023(b) when an incumbent judge
// files no declaration of intention.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import {
  MONDAY,
  SATURDAY,
  SUNDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { Holiday, HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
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

const STATE = 'CA';

const CODE_PAGE = 'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml';
const SOS_FILES = 'https://elections.cdn.sos.ca.gov/statewide-elections';

function sectionUrl(lawCode: string, section: string): string {
  return `${CODE_PAGE}?lawCode=${lawCode}&sectionNum=${section}`;
}

function constitutionUrl(article: string, section: string): string {
  return `${CODE_PAGE}?lawCode=CONS&sectionNum=SEC.%20${section}.&article=${article}`;
}

/** A section of a code, cited with its subdivision; the page is the section's own. */
function statute(
  lawCode: 'ELEC' | 'GOV',
  section: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  const name = lawCode === 'ELEC' ? 'Elections Code' : 'Government Code';
  return {
    citation: `Cal. ${name} § ${section}`,
    sourceUrl: sectionUrl(lawCode, section.replace(/\(.*$/, '')),
    quote,
    validFrom,
    validTo,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Schedules and track sets (the rules interface).

const STATEWIDE_PRIMARY = 'ca_statewide_primary';
const STATEWIDE_GENERAL = 'ca_statewide_general';
const PRESIDENTIAL_PRIMARY_COMMITTEE = 'ca_presidential_primary_committee';
const NONPARTISAN_PRIMARY = 'ca_nonpartisan_primary';
const COUNTY_PRIMARY = 'ca_county_primary';
const COUNTY_PRESIDENTIAL = 'ca_county_presidential';
const SUPERVISOR = 'ca_supervisor';
const LOCAL_GENERAL = 'ca_local_general';
const UDEL_ODD = 'ca_udel_odd';
export const CA_UDEL_EVEN_SCHEDULE = 'ca_udel_even';
const UDEL_EVEN = CA_UDEL_EVEN_SCHEDULE;
const JUDICIAL = 'ca_judicial';
const PENSION_BOARD = 'ca_pension_board';

const VOTER_NOMINATED = 'ca_voter_nominated';
const LOCAL_NONPARTISAN = 'ca_local_nonpartisan';
const PARTY_COMMITTEE = 'ca_party_committee';
const JUDICIAL_TRACKS = 'ca_judicial';
const SUPERIOR_COURT = 'ca_superior_court';
const NO_FILING = 'ca_no_filing';

/** The first and last years the module serves: its earliest fixture, and the helpers' end. */
const FIRST_SERVED_YEAR = 2016;
const LAST_SERVED_YEAR = 2100;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no rules for ${String(year)}`);
  }
}

const yearOf = (d: IsoDate): number => Number(d.slice(0, 4));
const isPresidentialYear = (year: number): boolean => year % 4 === 0;
const isGubernatorialYear = (year: number): boolean => year % 4 === 2;

/** The parties qualified to take part in the primary, from the Secretary of State's 2026 guide. */
export const CA_PARTIES = [
  'democratic',
  'republican',
  'american_independent',
  'green',
  'libertarian',
  'peace_and_freedom',
] as const;

// ---------------------------------------------------------------------------------------------
// Election dates (Elections Code sections 1000 and 1001, as SB 970 left them in 2021).

/** The text in force from 2021: the presidential primary in March, the gubernatorial one in June. */
const ESTABLISHED_DATES_FROM: IsoDate = '2021-01-01';

const PRESIDENTIAL_PRIMARY_DAY = statute(
  'ELEC',
  '1000(a)',
  'The established election dates are as follows: (a)The first Tuesday after the first Monday in March of each even-numbered year that is evenly divisible by four.',
  ESTABLISHED_DATES_FROM,
);
const GUBERNATORIAL_PRIMARY_DAY = statute(
  'ELEC',
  '1000(d)',
  '(d)The first Tuesday after the first Monday in June in each even-numbered year that is not evenly divisible by four.',
  ESTABLISHED_DATES_FROM,
);
const NOVEMBER_DAY = statute(
  'ELEC',
  '1000(e)',
  '(e)The first Tuesday after the first Monday in November of each year.',
  ESTABLISHED_DATES_FROM,
);

/** An election day the Secretary of State's calendar of that election states, before 2021. */
type CalendarDay = { readonly date: IsoDate; readonly citation: Citation };

function calendarDay(
  date: IsoDate,
  url: string,
  quote: string,
  section: string,
  validFrom: IsoDate,
): CalendarDay {
  return {
    date,
    citation: {
      citation: `Cal. Elections Code § ${section}`,
      sourceUrl: url,
      quote,
      validFrom,
      validTo: date,
    },
  };
}

const CALENDAR_2016 = `${SOS_FILES}/2016-primary/section-5-primary-election-calendar.pdf`;
const CALENDAR_2020 = `${SOS_FILES}/2020-primary/section-5-primary-calendar.pdf`;
const CALENDAR_2018 =
  'https://www.sos.ca.gov/elections/prior-elections/statewide-election-results/statewide-direct-primary-june-5-2018/primary-election-calendar';

/** Primaries before the 2021 text: the presidential primary of 2016 was in June, that of 2020 in March. */
const EARLIER_PRIMARIES: ReadonlyMap<number, CalendarDay> = new Map([
  [
    2016,
    calendarDay(
      '2016-06-07',
      CALENDAR_2016,
      '6/7/16 129. PRESIDENTIAL PRIMARY ELECTION DAY (E) On this date, the polls shall be open throughout the state from 7:00 a.m. to 8:00 p.m. §§ 1000(c), 14212',
      '1000(c)',
      '2016-01-01',
    ),
  ],
  [
    2018,
    calendarDay(
      '2018-06-05',
      CALENDAR_2018,
      'Primary Election Day (#108) Jun 5 … Primary Election Day On this date, the polls shall be open throughout the state from 7:00 a.m. to 8:00 p.m. … Sections 1000(c), 14212,',
      '1000(c)',
      '2018-01-01',
    ),
  ],
  [
    2020,
    calendarDay(
      '2020-03-03',
      CALENDAR_2020,
      '3/3/20 129. PRESIDENTIAL PRIMARY ELECTION DAY (E) On this date, the polls shall be open throughout the state from 7:00 a.m. to 8:00 p.m. §§ 1000(d), 14212',
      '1000(d)',
      '2019-01-01',
    ),
  ],
]);

/** The statewide primary of an even year, with its citation; null in an odd year. */
function statewidePrimary(year: number): CalendarDay | null {
  if (year % 2 !== 0) {
    return null;
  }
  const earlier = EARLIER_PRIMARIES.get(year);
  if (earlier !== undefined) {
    return earlier;
  }
  if (year < 2021) {
    throw new RangeError(`${STATE}: no primary date is cited for ${String(year)}`);
  }
  return isPresidentialYear(year)
    ? { date: firstTuesdayAfterFirstMonday(year, 3), citation: PRESIDENTIAL_PRIMARY_DAY }
    : { date: firstTuesdayAfterFirstMonday(year, 6), citation: GUBERNATORIAL_PRIMARY_DAY };
}

/** The Tuesday after the first Monday of a month. */
function firstTuesdayAfterFirstMonday(year: number, month: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, month, MONDAY, 1), TUESDAY - MONDAY);
}

const GENERAL_2016_TO_2020: Citation = {
  citation: 'Cal. Const. art. IV, § 2(b)',
  sourceUrl: constitutionUrl('IV', '2'),
  quote:
    '(b)Election of members of the Assembly shall be on the first Tuesday after the first Monday in November of even-numbered years unless otherwise prescribed by the Legislature.',
  validFrom: '2016-01-01',
  validTo: null,
};

function generalCitation(year: number): Citation {
  return year >= 2021 ? NOVEMBER_DAY : GENERAL_2016_TO_2020;
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
  electsOutright: boolean,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright };
}

/** The top-two primary and the general (party null, the primary never elects; D-329). */
function topTwo(year: number): readonly ContestOut[] {
  const primary = statewidePrimary(year);
  if (primary === null) {
    return [];
  }
  return [
    contest(primary.date, 'primary', null, primary.citation, false),
    contest(novemberElectionDay(year), 'general', null, generalCitation(year), false),
  ];
}

/** A nonpartisan primary that elects a majority winner, and the general that decides the rest (§ 8140). */
function nonpartisan(year: number): readonly ContestOut[] {
  const primary = statewidePrimary(year);
  if (primary === null) {
    return [];
  }
  return [
    contest(primary.date, 'primary', null, primary.citation, true),
    contest(novemberElectionDay(year), 'general', null, generalCitation(year), false),
  ];
}

const COUNTY_OFFICERS_DAY = statute(
  'ELEC',
  '1300(b)',
  '(b)(1)Except as provided in paragraph (2) and as otherwise provided in the Government Code, an election to select county officers other than district attorney and sheriff shall be held with the statewide primary at which candidates for Governor are nominated.',
  '2023-01-01',
);
const SHERIFF_AND_DA_DAY = statute(
  'ELEC',
  '1300(a)',
  '(a)(1)An election to select a district attorney and sheriff shall be held with the presidential primary.',
  '2023-01-01',
);
const LA_SHERIFF_CHARTER_DAY: Citation = {
  citation: 'Los Angeles County Charter art. IV, § 13',
  sourceUrl: 'https://lacounty.gov/wp-content/uploads/2022/03/Charter2008_with_links_rev2016.pdf',
  quote:
    'At each general election at which the Governor is to be elected, and every four years thereafter, a Sheriff and Assessor shall be elected, whose terms shall be four years, beginning at noon on the first Monday in December following their election, and ending at noon on the first Monday in December four years thereafter.',
  validFrom: '1984-06-05',
  validTo: null,
};
const SAN_BERNARDINO_CHARTER_DAY: Citation = {
  citation: 'San Bernardino County Charter art. III, § 303',
  sourceUrl:
    'https://wp.sbcounty.gov/wp-content/uploads/sites/44/2020/07/ATT-ORD-071420-Revised-Charter-v7.pdf',
  quote:
    'The term of office of each elective County officer is four years. All elective County officers shall be elected at the general election at which the Governor is elected, and shall take office at noon on the first Monday after the first day of January next succeeding their election and shall hold office until their successors are elected or appointed and qualified, unless sooner removed as provided by this Charter.',
  validFrom: '2020-11-03',
  validTo: null,
};
/** The first gubernatorial primary under § 1300 as AB 759 (Stats. 2022, ch. 743) left it. */
const COUNTY_OFFICERS_DAY_FIRST_YEAR = 2026;
/** § 1300(d): the district attorneys and sheriffs elected in 2022 serve six years; next elected in 2028. */
const SHERIFF_AND_DA_FIRST_YEAR = 2028;

/**
 * Charter-county sheriff and district attorney offices whose charters expressly fixed gubernatorial
 * elections before 1 January 2021 and are therefore outside Cal. Elections Code § 1300(a)'s
 * presidential-year mandate: Los Angeles County Sheriff (Charter art. IV, § 13; the District
 * Attorney is presidential under the same section) and San Bernardino County Sheriff and District
 * Attorney (Charter art. III, §§ 301, 303).
 */
function charterGubernatorialCitation(office: OfficeRef): Citation | null {
  if (office.countyGeoid === '06037' && office.officeTypeId === 'sheriff') {
    return LA_SHERIFF_CHARTER_DAY;
  }
  if (
    office.countyGeoid === '06071' &&
    (office.officeTypeId === 'sheriff' || office.officeTypeId === 'district-attorney')
  ) {
    return SAN_BERNARDINO_CHARTER_DAY;
  }
  return null;
}
const SCHOOL_BOARD_DAY = statute(
  'ELEC',
  '1302(a)',
  '(a)Except as provided in subdivision (b), the regular election to select governing board members in any school district, community college district, or county board of education shall be held on the first Tuesday after the first Monday in November of each odd-numbered year.',
  '1996-09-30',
);
const SCHOOL_BOARD_EVEN_DAY = statute(
  'ELEC',
  '1302(b)',
  '(b)Notwithstanding any other law, a governing body of a school district, community college district, or county board of education may, by resolution, move its election to the same day as the statewide general election, subject to approval by the county board of supervisors.',
  '1996-09-30',
);
const DISTRICT_DAY = statute(
  'ELEC',
  '1303(a)',
  '(a)Unless the principal act of a district provides that an election shall be held on one of the other dates specified in Chapter 1 (commencing with Section 1000) of Division 1, or except as provided in Section 1500, or except as provided in subdivision (b), a general district election to elect members of the governing board shall be held in each special district subject to Division 10 (commencing with Section 10000) on the first Tuesday following the first Monday in November of each odd-numbered year.',
  '2004-01-01',
);
const DISTRICT_EVEN_DAY = statute(
  'ELEC',
  '1303(b)',
  '(b)Notwithstanding any other law, a governing body of a district may, by resolution, move its general district election to the same day as the statewide general election, subject to approval by the county board of supervisors.',
  '2004-01-01',
);

/**
 * Evidence-backed county board of supervisors consolidation order moving a California school
 * board, community college board, county board of education, or special district onto the
 * even-year November statewide general election (`ca_udel_even`). Scoped strictly by county
 * order (`countyGeoid`), body (`templateKey` or `officeTypeId`), stagger class, and effective date.
 */
export type CaUdelEvenOrder = {
  readonly countyGeoid: string;
  readonly body: string;
  readonly staggerClass: string | null;
  readonly effectiveDate: IsoDate;
  readonly citation: Citation;
};

/**
 * True only when a county consolidation order applies to `office` for an election on `electionDate`:
 * requires matching county FIPS, matching governing body, matching stagger class (when verified),
 * and an election date on or after `effectiveDate`. Fails closed on missing/mismatched scope.
 */
export function isCaUdelEvenOrderApplicable(
  order: CaUdelEvenOrder,
  office: OfficeRef,
  electionDate: IsoDate,
): boolean {
  if (office.countyGeoid === null || office.countyGeoid !== order.countyGeoid) return false;
  if (office.templateKey !== order.body && office.officeTypeId !== order.body) return false;
  if (electionDate < order.effectiveDate) return false;
  if (order.staggerClass !== null) {
    return office.staggerGroup === order.staggerClass;
  }
  return office.staggerGroup === null;
}
const APPELLATE_RETENTION_DAY: Citation = {
  citation: 'Cal. Const. art. VI, § 16(a)',
  sourceUrl: constitutionUrl('VI', '16'),
  quote:
    '(a)Judges of the Supreme Court shall be elected at large and judges of courts of appeal shall be elected in their districts at general elections at the same time and places as the Governor.',
  validFrom: '2002-11-05',
  validTo: null,
};

/** A primary that elects a majority winner on the county officers' day, and the general after it. */
function countyOfficers(year: number, citation: Citation): readonly ContestOut[] {
  const primary = statewidePrimary(year);
  if (primary === null) {
    return [];
  }
  return [
    contest(primary.date, 'primary', null, citation, true),
    contest(novemberElectionDay(year), 'general', null, generalCitation(year), false),
  ];
}

/**
 * The general election schedules give the day of an election and the parity of its year, never
 * which of those years an office is elected in: that follows from the office's term and its
 * template's stagger groups (PIPE-expand step 8). An office with no stated term is elected only in
 * its derived cycle's years (D-942); with none it gets no contest and its next election reads "not
 * known yet" (D-923).
 */
function electedOnCycle(office: OfficeRef, year: number): boolean {
  if (office.termYears !== null) {
    return true;
  }
  const cycle = cycleOf(office, undefined);
  return cycle !== undefined && inCycle(cycle, year);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case STATEWIDE_PRIMARY:
      return electedOnCycle(office, year) ? topTwo(year) : [];
    case NONPARTISAN_PRIMARY:
      return electedOnCycle(office, year) ? nonpartisan(year) : [];
    case STATEWIDE_GENERAL:
      // The appellate courts' yes-or-no question (art. VI, § 16(d)(1)), at the gubernatorial
      // general only (§ 16(a)); D-942 (O-E).
      return isGubernatorialYear(year)
        ? [contest(novemberElectionDay(year), 'retention', null, APPELLATE_RETENTION_DAY, false)]
        : [];
    case PRESIDENTIAL_PRIMARY_COMMITTEE: {
      const primary = statewidePrimary(year);
      if (primary === null || !isPresidentialYear(year)) {
        return [];
      }
      return CA_PARTIES.map((party) =>
        contest(primary.date, 'primary', party, COMMITTEE_DAY(primary.citation), true),
      );
    }
    case COUNTY_PRIMARY:
      // § 1300 names the years: the gubernatorial primary (from 2026) and the general after it.
      return isGubernatorialYear(year) && year >= COUNTY_OFFICERS_DAY_FIRST_YEAR
        ? countyOfficers(year, COUNTY_OFFICERS_DAY)
        : [];
    case COUNTY_PRESIDENTIAL: {
      const charterDay = charterGubernatorialCitation(office);
      if (charterDay !== null) {
        return isGubernatorialYear(year) && year >= COUNTY_OFFICERS_DAY_FIRST_YEAR
          ? countyOfficers(year, charterDay)
          : [];
      }
      return isPresidentialYear(year) && year >= SHERIFF_AND_DA_FIRST_YEAR
        ? countyOfficers(year, SHERIFF_AND_DA_DAY)
        : [];
    }
    case SUPERVISOR:
    case JUDICIAL:
      return electedOnCycle(office, year) ? nonpartisan(year) : [];
    case UDEL_ODD:
      if (year % 2 === 0 || !electedOnCycle(office, year)) {
        return [];
      }
      return [
        contest(
          novemberElectionDay(year),
          'general',
          null,
          office.jurisdictionKind === 'school_district' ||
            office.officeTypeId === 'school-board' ||
            office.officeTypeId === 'community-college-board'
            ? SCHOOL_BOARD_DAY
            : DISTRICT_DAY,
          false,
        ),
      ];
    case UDEL_EVEN:
      if (year % 2 !== 0 || !electedOnCycle(office, year)) {
        return [];
      }
      return [
        contest(
          novemberElectionDay(year),
          'general',
          null,
          office.jurisdictionKind === 'school_district' ||
            office.officeTypeId === 'school-board' ||
            office.officeTypeId === 'community-college-board'
            ? SCHOOL_BOARD_EVEN_DAY
            : DISTRICT_EVEN_DAY,
          false,
        ),
      ];
    // Elections Code § 1301 lets each city choose its own established election date, and the
    // retirement systems' boards set their own elections: no state default (D-330).
    case LOCAL_GENERAL:
    case PENSION_BOARD:
      return [];
    default:
      throw new RangeError(`ca: unknown schedule ${office.schedule}`);
  }
}

const COMMITTEE_DAY = (primaryDay: Citation): Citation =>
  primaryDay.validFrom >= ESTABLISHED_DATES_FROM ? COMMITTEE_ELECTED : primaryDay;

const COMMITTEE_ELECTED = statute(
  'ELEC',
  '7225',
  'At every presidential primary election, a county central committee may be elected in each county.',
  '2013-01-01',
);

// ---------------------------------------------------------------------------------------------
// Nomination windows (Elections Code § 8020(b)), write-ins (§ 8601), district declarations (§ 10510).

/** § 8020 as AB 910 (Stats. 2023, ch. 669) left it, effective 1 January 2024 through 2026. */
const NOMINATION_TEXT_FROM: IsoDate = '2024-01-01';
/** SB 715 (Stats. 2026, ch. 978), SB 1431 (ch. 161), SB 1394 (ch. 708), and AB 2294 (ch. 596). */
const LAW_2027_FROM: IsoDate = '2027-01-01';
const LAW_2026_TO: IsoDate = '2026-12-31';

const NOMINATION_WINDOW = statute(
  'ELEC',
  '8020(b)',
  '(b)The forms shall first be available on the 113th day prior to the direct primary election, or on the 158th day prior to the primary election for a candidate for membership on a county central committee, and shall be delivered to the county for which the nomination documents were circulated not later than 5 p.m. on the 88th day prior to the primary election. The forms may be delivered to the county elections official by a person other than the candidate.',
  NOMINATION_TEXT_FROM,
  LAW_2026_TO,
);

const NOMINATION_WINDOW_2027 = statute(
  'ELEC',
  '8020(b)',
  '(b)The forms shall first be available on the 120th day prior to the direct primary election, or on the 165th day prior to the primary election for a candidate for membership on a county central committee, and shall be delivered to the county for which the nomination documents were circulated not later than 5 p.m. on the 95th day prior to the primary election.',
  LAW_2027_FROM,
);

/** Before 2024, each cycle's nomination window as the Secretary of State's calendar of it states § 8020. */
type CycleText = {
  readonly url: string;
  readonly voterNominated: string;
  readonly committee: string | null;
  readonly validFrom: IsoDate;
  readonly validTo: IsoDate;
};

const CYCLE_TEXTS: ReadonlyMap<number, CycleText> = new Map<number, CycleText>([
  [
    2016,
    {
      url: CALENDAR_2016,
      voterNominated:
        '2/15/16* 34. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — ALL VOTER-NOMINATED, NON-PRESIDENTIAL CANDIDATES … 3/11/16 … (E-113 to E-88) … 3/11/16 55. DECLARATION OF CANDIDACY AND NOMINATION PAPERS (E-88) FILING DEADLINE — ALL VOTER-NOMINATED, NON- [5:00 p.m.] PRESIDENTIAL CANDIDATES No later than 5:00 p.m. on this day, candidates for United States Senator, United States Representative in Congress, State Senator, Member of the State Assembly, and Member of the County Central Committee must deliver to the county elections official for filing their declarations of candidacy, nomination … §§ 333, 8020, 8040,',
      committee:
        '1/1/16* 4. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — to MEMBER OF COUNTY CENTRAL COMMITTEE 3/11/16 Period in which all candidates for Member of the County Central Committee … (E-158 to E-88) must file their declarations of candidacy for office and their ballot designation … §§ 333, 8020, 8040,',
      validFrom: '2016-01-01',
      validTo: '2016-06-07',
    },
  ],
  [
    2018,
    {
      url: CALENDAR_2018,
      voterNominated:
        'Declaration of Candidacy and Nomination Papers (#23, #46) Feb 12 [State Holiday]-Mar 9 … Declaration of Candidacy and Nomination Papers - Filing Deadline No later than 5:00 p.m. on this day, candidates for statewide constitutional office, United States Senator, United States Representative in Congress, State Senator, and Member of the State Assembly must deliver their declarations of candidacy, nomination papers, if any, and ballot designation worksheets to the county elections official for filing. Sections 333, 8020, 8040, 8041, 8061-8064, 8100, 8105, 8106',
      committee: null,
      validFrom: '2018-01-01',
      validTo: '2018-06-05',
    },
  ],
  [
    2020,
    {
      url: CALENDAR_2020,
      voterNominated:
        '11/11/19 30. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — [State Holiday] ALL VOTER-NOMINATED, NON-PRESIDENTIAL CANDIDATES to … 12/6/19 … (E-113 to E-88) … 12/6/19 51. DECLARATION OF CANDIDACY AND NOMINATION PAPERS (E-88) FILING DEADLINE — ALL VOTER-NOMINATED, NON- [5:00 p.m.] PRESIDENTIAL CANDIDATES No later than 5:00 p.m. on this day, candidates for United States Representative … in Congress, State Senator, Member of the State Assembly, and Member of the … County Central Committee must deliver to the county elections official for filing',
      committee:
        '9/27/19 8. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — to MEMBER OF COUNTY CENTRAL COMMITTEE 12/6/19 Period in which all candidates for Member of the County Central Committee … (E-158 to E-88) must file their declarations of candidacy for office and their ballot designation … No later than 5:00 p.m. on this day',
      validFrom: '2019-09-27',
      validTo: '2020-03-03',
    },
  ],
  [
    2022,
    {
      url: `${SOS_FILES}/2022-primary/primary-election-calendar.pdf`,
      voterNominated:
        '2/14/22 24. DECLARATION OF CANDIDACY AND NOMINATION PAPERS to … 3/11/22 … (E-113 to E-88) … 3/11/22 47. DECLARATION OF CANDIDACY AND NOMINATION PAPERS — (E-88) FILING DEADLINE [5:00 p.m.] No later than 5:00 p.m. on this d ay, candidates for statewide constitutional … office, United States Senator, United States Representative in Congress, State … Senator, and Member of the State Assembly must deliver to the county elections … official for filing their declarations of candidacy, nomination papers, if an y, and … ballot designation worksheets.',
      committee: null,
      validFrom: '2022-01-01',
      validTo: '2022-06-07',
    },
  ],
]);

function cycleCitation(year: number, committee: boolean): Citation {
  const cycle = CYCLE_TEXTS.get(year);
  const quote = committee ? cycle?.committee : cycle?.voterNominated;
  if (cycle === undefined || quote === undefined || quote === null) {
    throw new RangeError(`${STATE}: no nomination text is cited for ${String(year)}`);
  }
  return {
    citation: 'Cal. Elections Code § 8020',
    sourceUrl: cycle.url,
    quote,
    validFrom: cycle.validFrom,
    validTo: cycle.validTo,
  };
}

/** The citation of the nomination window for a primary on `date`. */
function nominationCitation(date: IsoDate, committee: boolean): Citation {
  if (date >= LAW_2027_FROM) {
    return NOMINATION_WINDOW_2027;
  }
  return date >= NOMINATION_TEXT_FROM ? NOMINATION_WINDOW : cycleCitation(yearOf(date), committee);
}

const WRITE_IN_WINDOW = statute(
  'ELEC',
  '8601',
  'The statement and nomination papers shall be available on the 57th day prior to the election for which the candidate is filing as a write-in candidate, and shall be delivered to the elections official responsible for the conduct of the election no later than the 14th day prior to the election.',
  '1995-01-01',
);

const DISTRICT_DECLARATION = statute(
  'ELEC',
  '10510(a)',
  '(a)Forms for declarations of candidacy for all district offices shall be obtained from the office of the county elections official. The county elections official may, for convenience or necessity, authorize the district secretary to issue declarations of candidacy. The forms shall first be available on the 113th day prior to the general district election and shall be filed not later than 5 p.m. on the 88th day prior to the general district election in the office of the county elections official',
  '2005-07-19',
  LAW_2026_TO,
);
const DISTRICT_DECLARATION_2027 = statute(
  'ELEC',
  '10510(a)',
  '(a)Forms for declarations of candidacy for all district offices shall be obtained from the office of the county elections official. The county elections official may, for convenience or necessity, authorize the district secretary to issue declarations of candidacy. The forms shall first be available on the 120th day prior to the general district election and shall be filed not later than 5 p.m. on the 95th day prior to the general district election in the office of the county elections official',
  LAW_2027_FROM,
);
const DISTRICT_WITHDRAWAL = statute(
  'ELEC',
  '10510(a)',
  'No candidate shall withdraw his or her declaration of candidacy after 5 p.m. on the 88th day prior to the general district election.',
  '2005-07-19',
  LAW_2026_TO,
);
const DISTRICT_WITHDRAWAL_2027 = statute(
  'ELEC',
  '10510(a)',
  'No candidate shall withdraw their declaration of candidacy after 5 p.m. on the 95th day prior to the general district election.',
  LAW_2027_FROM,
);
const SCHOOL_DECLARATION = statute(
  'ELEC',
  '10603(a)',
  'not more than 113 days nor less than 88 days prior to the election',
  '1995-01-01',
  LAW_2026_TO,
);
const SCHOOL_DECLARATION_2027 = statute(
  'ELEC',
  '10603(a)',
  'not more than 120 days nor less than 95 days prior to the election',
  LAW_2027_FROM,
);
const CITY_NOMINATION = statute(
  'ELEC',
  '10220',
  'Not earlier than the 113th day nor later than the 88th day before a municipal election',
  '1995-01-01',
  LAW_2026_TO,
);
const CITY_NOMINATION_2027 = statute(
  'ELEC',
  '10220',
  'Not earlier than the 120th day nor later than the 95th day before a municipal election',
  LAW_2027_FROM,
);
const CONSOLIDATED_NOMINATION_2027 = statute(
  'ELEC',
  '10407(a)',
  'commence on the 120th day prior to the election',
  LAW_2027_FROM,
);

const FILED_WITH_COUNTY = statute(
  'ELEC',
  '8105(a)',
  '(a)The filing fees for all candidates shall be paid at the time the candidates obtain their nomination forms from the county elections official.',
  '2007-01-01',
);

const FEE_STATE_OFFICE = statute(
  'ELEC',
  '8103(a)(1)',
  '(1)Two percent of the first-year salary for the office of United States Senator or for any state office.  The fee prescribed in this subdivision does not apply to the office of state Senator, Member of the Assembly, member of the State Board of Equalization, or justice of the court of appeal.',
  '1995-01-01',
);
const FEE_ONE_PERCENT = statute(
  'ELEC',
  '8103(a)(2)',
  '(2)One percent of the first-year salary for the office of Representative in Congress, member of the State Board of Equalization, or justice of the court of appeal. (3)One percent of the first-year salary for the office of state Senator or Member of the Assembly.',
  '1995-01-01',
);
const FEE_NO_COMPENSATION = statute(
  'ELEC',
  '8104(a)',
  '(a)No filing fee is required from any candidate for an office for which no fixed compensation is payable, or for which the annual salary is two thousand five hundred dollars ($2,500) or less.',
  '1995-01-01',
);
const FEE_COUNTY_OR_JUDICIAL = statute(
  'ELEC',
  '8104(b)',
  '(b)A filing fee of 1 percent of the annual salary of the office shall be paid to the county elections official by each candidate for a judicial office or for a county office. This subdivision shall not apply to any candidate for any office for which the annual salary is two thousand five hundred dollars ($2,500) or less.',
  '1995-01-01',
);
const WRITE_IN_NO_FEE = statute(
  'ELEC',
  '8604',
  'No fee or charge shall be required of a write-in candidate except in the case of a candidate for city office, as provided in Section 10228.',
  '1995-01-01',
);

const SIGNERS_STATE_OFFICE = statute(
  'ELEC',
  '8062(a)(1)',
  '(1)State office or United States Senate, not fewer than 65 nor more than 100.',
  '2012-02-10',
  LAW_2026_TO,
);
const SIGNERS_DISTRICT = statute(
  'ELEC',
  '8062(a)(2)',
  '(2)House of Representatives in Congress, State Senate or Assembly, State Board of Equalization, or any office voted for in more than one county, and not statewide, not fewer than 40 nor more than 60.',
  '2012-02-10',
  LAW_2026_TO,
);
const SIGNERS_COUNTY = statute(
  'ELEC',
  '8062(a)(3)',
  '(3)Candidacy in a single county or any political subdivision of a county, other than State Senate or Assembly, not fewer than 20 nor more than 40.',
  '2012-02-10',
  LAW_2026_TO,
);
// SB 1431 (Stats. 2026, ch. 161), effective 1 January 2027, removes the upper signature caps.
const SIGNERS_STATE_OFFICE_2027 = statute(
  'ELEC',
  '8062(a)(1)',
  '(1)State office or United States Senate, at least 65.',
  LAW_2027_FROM,
);
const SIGNERS_DISTRICT_2027 = statute(
  'ELEC',
  '8062(a)(2)',
  '(2)House of Representatives in Congress, State Senate or Assembly, State Board of Equalization, or any office voted for in more than one county, and not statewide, at least 40.',
  LAW_2027_FROM,
);
const SIGNERS_COUNTY_2027 = statute(
  'ELEC',
  '8062(a)(3)',
  '(3)Candidacy in a single county or any political subdivision of a county, other than State Senate or Assembly, at least 20.',
  LAW_2027_FROM,
);

/** Office types elected statewide (§ 8103(a)(1): two percent; § 8062(a)(1): 65 to 100 signers). */
const STATEWIDE_TYPES: ReadonlySet<string> = new Set([
  'us-senate',
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'insurance-commissioner',
  'state-education-board',
]);
const ONE_PERCENT_TYPES: ReadonlySet<string> = new Set(['us-house', 'state-senate', 'state-house']);

/**
 * The template key of the State Board of Equalization's district members, whose office type is a
 * statewide one but whose fee (§ 8103(a)(2)), signers (§ 8062(a)(2)) and in-lieu count are a
 * district office's.
 */
const BOARD_OF_EQUALIZATION = 'board-of-equalization';

const isBoardOfEqualization = (office: OfficeRef): boolean =>
  office.templateKey === BOARD_OF_EQUALIZATION;

function fee(office: OfficeRef): Computed<FeeRule> | null {
  if (isBoardOfEqualization(office)) {
    return computed({ kind: 'percent_of_annual_pay', percent: 1 }, FEE_ONE_PERCENT);
  }
  if (STATEWIDE_TYPES.has(office.officeTypeId)) {
    return computed({ kind: 'percent_of_annual_pay', percent: 2 }, FEE_STATE_OFFICE);
  }
  if (ONE_PERCENT_TYPES.has(office.officeTypeId)) {
    return computed({ kind: 'percent_of_annual_pay', percent: 1 }, FEE_ONE_PERCENT);
  }
  if (office.officeTypeId === 'state-appellate-judge') {
    if (office.templateKey === 'supreme-court') {
      return computed({ kind: 'percent_of_annual_pay', percent: 2 }, FEE_STATE_OFFICE);
    }
    if (office.templateKey.startsWith('court-of-appeal')) {
      return computed({ kind: 'percent_of_annual_pay', percent: 1 }, FEE_ONE_PERCENT);
    }
    return null;
  }
  if (office.jurisdictionKind === 'county' || office.officeTypeId === 'trial-judge') {
    return computed({ kind: 'percent_of_annual_pay', percent: 1 }, FEE_COUNTY_OR_JUDICIAL);
  }
  return null;
}

function nominationSigners(
  office: OfficeRef,
  contestDate: IsoDate,
): Computed<SignatureRule> | null {
  const after2026 = contestDate >= LAW_2027_FROM;
  if (isBoardOfEqualization(office)) {
    return after2026
      ? computed({ kind: 'fixed', count: 40 }, SIGNERS_DISTRICT_2027)
      : computed({ kind: 'range', min: 40, max: 60 }, SIGNERS_DISTRICT);
  }
  if (STATEWIDE_TYPES.has(office.officeTypeId)) {
    return after2026
      ? computed({ kind: 'fixed', count: 65 }, SIGNERS_STATE_OFFICE_2027)
      : computed({ kind: 'range', min: 65, max: 100 }, SIGNERS_STATE_OFFICE);
  }
  if (ONE_PERCENT_TYPES.has(office.officeTypeId)) {
    return after2026
      ? computed({ kind: 'fixed', count: 40 }, SIGNERS_DISTRICT_2027)
      : computed({ kind: 'range', min: 40, max: 60 }, SIGNERS_DISTRICT);
  }
  if (office.jurisdictionKind === 'county' || office.officeTypeId === 'trial-judge') {
    return after2026
      ? computed({ kind: 'fixed', count: 20 }, SIGNERS_COUNTY_2027)
      : computed({ kind: 'range', min: 20, max: 40 }, SIGNERS_COUNTY);
  }
  return null;
}

/** § 8106(a) as AB 1829 (Stats. 2019, ch. 562) left it, effective 1 January 2020. */
const IN_LIEU_FROM: IsoDate = '2020-01-01';
/** § 8162, added by SB 280 (Stats. 2025, ch. 97) for the 2026 primary and repealed 1 January 2027. */
const IN_LIEU_2026_FROM: IsoDate = '2025-08-21';
const IN_LIEU_2026_TO: IsoDate = '2026-12-31';

type InLieu = { readonly counts: Readonly<Record<string, number>>; readonly citation: Citation };

const IN_LIEU_QUOTE =
  '(1)For the office of California State Assembly, 1,000 signatures. (2)For the office of California State Senate and the United States House of Representatives, 2,000 signatures. (3)For candidates running for statewide office, 7,000 signatures.';
const IN_LIEU_COUNTS: Readonly<Record<string, number>> = {
  'state-house': 1000,
  'state-senate': 2000,
  'us-house': 2000,
  statewide: 7000,
};

/** § 8106(a) before § 8162 displaced it for the 2026 primary. */
const IN_LIEU_BEFORE: InLieu = {
  counts: IN_LIEU_COUNTS,
  citation: statute('ELEC', '8106(a)', IN_LIEU_QUOTE, IN_LIEU_FROM, '2025-08-20'),
};
/** § 8106(a) again once § 8162 is repealed. */
const IN_LIEU_AFTER: InLieu = {
  counts: IN_LIEU_COUNTS,
  citation: statute('ELEC', '8106(a)', IN_LIEU_QUOTE, '2027-01-01'),
};

/**
 * The reduced counts § 8162(b) required for 2026, as the Secretary of State computed and published
 * them, the Board of Equalization's among them. § 8106(a) as quoted states no count for the Board,
 * so outside 2026 its in-lieu petition is not known.
 */
const IN_LIEU_2026: InLieu = {
  counts: {
    'state-house': 857,
    'state-senate': 1714,
    'us-house': 1714,
    statewide: 6000,
    [BOARD_OF_EQUALIZATION]: 4743,
  },
  citation: {
    citation: 'Cal. Elections Code § 8162(b)',
    sourceUrl: `${SOS_FILES}/2026-primary/election-guide/section-03-candidate-filing-information.pdf`,
    quote:
      'Governor $245,929 $4,918.58 (2%) 6,000 … Member, State Board of Equalization (All Districts) $184,447 $1,844.47 (1%) 4,743 … Member of the House of $1,740.00 (1%) 1,714 … Member of the State Senate $134,694 $1,346.94 (1%) 1,714 … Member of the Assembly $134,694 $1,346.94 (1%) 857',
    validFrom: IN_LIEU_2026_FROM,
    validTo: IN_LIEU_2026_TO,
  },
};

const IN_LIEU_VERSIONS: readonly Versioned<InLieu>[] = [
  { validFrom: IN_LIEU_FROM, validTo: '2025-08-20', rule: IN_LIEU_BEFORE },
  { validFrom: IN_LIEU_2026_FROM, validTo: IN_LIEU_2026_TO, rule: IN_LIEU_2026 },
  { validFrom: '2027-01-01', validTo: null, rule: IN_LIEU_AFTER },
];

/** The petition in lieu of the filing fee (§ 8106(a)), for the offices whose count the section states. */
function inLieu(office: OfficeRef, contestDate: IsoDate): TrackOut['alternatives'] {
  if (contestDate < IN_LIEU_FROM) {
    return [];
  }
  const kind = isBoardOfEqualization(office)
    ? BOARD_OF_EQUALIZATION
    : STATEWIDE_TYPES.has(office.officeTypeId)
      ? 'statewide'
      : office.officeTypeId;
  const version = selectVersion(IN_LIEU_VERSIONS, contestDate);
  const count = version.counts[kind];
  if (count === undefined) {
    return [];
  }
  return [
    {
      kind: 'petition_in_lieu_of_fee',
      signatures: computed({ kind: 'fixed', count }, version.citation),
    },
  ];
}

function emptyTrack(
  track: TrackOut['track'],
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** The declaration window of a primary: 113–88 (committee 158–88) before 2027, 120–95 (165–95) from 2027. */
function primaryWindow(
  office: OfficeRef,
  contest: ContestRef,
  track: 'nonpartisan' | 'party_primary',
  committee: boolean,
): TrackOut {
  const after2026 = contest.date >= LAW_2027_FROM;
  const citation = nominationCitation(contest.date, committee);
  const unrolled = daysBefore(contest.date, after2026 ? 95 : 88);
  // From 2027, the 95th day before a March 2 presidential primary falls on the Friday after
  // Thanksgiving (Elections Code § 15); roll to the next business day.
  const closesOn = after2026
    ? roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)))
    : unrolled;
  const openOffset = committee ? (after2026 ? 165 : 158) : after2026 ? 120 : 113;
  return {
    ...emptyTrack(track, computed(closesOn, citation)),
    opensOn: computed(daysBefore(contest.date, openOffset), citation),
    closesTime: computed('17:00', citation),
    fee: committee ? computed({ kind: 'none' }, FEE_NO_COMPENSATION) : fee(office),
    signatures: committee ? null : nominationSigners(office, contest.date),
    alternatives: committee ? [] : inLieu(office, contest.date),
    whereToFile: computed('the county elections official', FILED_WITH_COUNTY),
  };
}

function writeIn(office: OfficeRef, contest: ContestRef): TrackOut {
  return {
    ...emptyTrack('write_in', computed(daysBefore(contest.date, 14), WRITE_IN_WINDOW)),
    opensOn: computed(daysBefore(contest.date, 57), WRITE_IN_WINDOW),
    fee: office.jurisdictionKind !== 'city' ? computed({ kind: 'none' }, WRITE_IN_NO_FEE) : null,
    signatures: nominationSigners(office, contest.date),
    whereToFile: computed(
      'the elections official responsible for the conduct of the election',
      WRITE_IN_WINDOW,
    ),
  };
}

const RETENTION_DECLARATION: Citation = {
  citation: 'Cal. Const. art. VI, § 16(d)(1)',
  sourceUrl: constitutionUrl('VI', '16'),
  quote:
    '(d)(1)Within 30 days before August 16 preceding the expiration of the judge’s term, a judge of the Supreme Court or a court of appeal may file a declaration of candidacy to succeed to the office presently held by the judge.',
  validFrom: '2002-11-05',
  validTo: null,
};

/** The retention declaration closes on 15 August, the day before August 16, and the Constitution moves no day. */
function retentionTrack(office: OfficeRef, contest: ContestRef): TrackOut {
  const closesOn = `${contest.date.slice(0, 4)}-08-15`;
  return {
    ...emptyTrack('nonpartisan', computed(closesOn, RETENTION_DECLARATION)),
    fee: fee(office),
    signatures: computed({ kind: 'none' }, RETENTION_DECLARATION),
    whereToFile: computed('the Secretary of State', RETENTION_DECLARATION),
  };
}

// ---------------------------------------------------------------------------------------------
// The superior court candidates' declaration of intention (Elections Code § 8023), as the county
// elections officials' calendars state it; the statute page is not cited because its host refuses
// both reading methods.

/** The calendar text of one cycle, and whether it states the closing hour. */
type IntentionText = { readonly citation: Citation; readonly statesHour: boolean };

const OC_LIBRARY = 'https://www.ocvote.gov/election-library/docs';

function intentionCycle(
  url: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate,
): IntentionText {
  return {
    citation: { citation: 'Cal. Elections Code § 8023', sourceUrl: url, quote, validFrom, validTo },
    statesHour: true,
  };
}

/** The cycles before 2021 whose county calendar is cited, by the year of their primary. */
const INTENTION_CYCLES: ReadonlyMap<number, IntentionText> = new Map([
  [
    2016,
    intentionCycle(
      `${OC_LIBRARY}/Candidate%20Handbook%20for%20the%202016%20Presidential%20Primary%20Election.pdf`,
      'February 1, 2016 DECLARATION OF INTENTION (JUDICIAL OFFICES OF through THE SUPERIOR COURT ONLY): Dates between which February 10, 2016 candidates for judicial offices of the Superior Court must file a (E-127 – 118) Declaration of Intention to become a candidate for office. § 8023 EXCEPTION: If an incumbent fails to file a Declaration of Intention by February 10, 2016, 5:00 p.m.',
      '2016-01-01',
      '2016-06-07',
    ),
  ],
  [
    2018,
    intentionCycle(
      `${OC_LIBRARY}/Candidate%20Handbook%20for%20the%202018%20Primary%20Election.pdf`,
      'January 29, 2018 DECLARATION OF INTENTION (JUDICIAL OFFICES OF through THE SUPERIOR COURT ONLY): Dates between which February 7, 2018 candidates for judicial offices of the Superior Court must file a (E-127 – 118) Declaration of Intention to become a candidate for office. § 8023 EXCEPTION: If an incumbent fails to file a Declaration of Intention by February 7, 2018, 5:00 p.m.',
      '2018-01-01',
      '2018-06-05',
    ),
  ],
  [
    2020,
    intentionCycle(
      `${OC_LIBRARY}/Candidate%20Handbook%20for%20the%202020%20Presidential%20Primary%20Election.pdf`,
      'October 28, 2019 DECLARATION OF INTENTION (JUDICIAL OFFICES OF through THE SUPERIOR COURT ONLY): Dates between which November 6, 2019 candidates for judicial offices of the Superior Court must file a (E-127 – 118) Declaration of Intention to become a candidate for office. § 8023 … EXCEPTION: If an incumbent fails to file a Declaration of Intention by November 6, 2019, 5:00 p.m.',
      '2019-01-01',
      '2020-03-03',
    ),
  ],
]);

const SF_JUDGE_GUIDE =
  'https://sf.gov/sites/default/files/2023-05/Guide_SuperiorCourtJudge_03052024.pdf';
/** The day after the last primary an earlier cycle's calendar is cited for. */
const INTENTION_GUIDE_FROM: IsoDate = '2020-03-04';

/** After the 2020 primary through 2026, the Department of Elections' guide, which states the days and no hour. */
const INTENTION_GUIDE: IntentionText = {
  citation: {
    citation: 'Cal. Elections Code § 8023(a)',
    sourceUrl: SF_JUDGE_GUIDE,
    quote:
      'E-127 – E-118 Declaration of Intention Become a Candidate Form The period during which judicial candidates must file their Declaration of Intention form with the Department of Elections. … CAEC §§8101, 8105(b), 8200, 8201, 8202, 8023(a), 8104 - 8106',
    validFrom: INTENTION_GUIDE_FROM,
    validTo: LAW_2026_TO,
  },
  statesHour: false,
};

/** From 2027, § 8023(a) counts 14 to 5 days before § 8020(b)'s 120th-day opening (days 134 to 125). */
const INTENTION_2027: IntentionText = {
  citation: statute(
    'ELEC',
    '8023(a)',
    'not more than 14 nor less than five days prior to the first day on which his or her nomination papers may be circulated and signed or may be presented for filing, shall file in the office of the elections official in which his or her nomination papers are required to be filed, a written and signed declaration of his or her intention to become a candidate for that office',
    LAW_2027_FROM,
  ),
  statesHour: false,
};

function intentionText(contestDate: IsoDate): IntentionText {
  if (contestDate >= LAW_2027_FROM) {
    return INTENTION_2027;
  }
  const cycle = INTENTION_CYCLES.get(yearOf(contestDate));
  if (cycle !== undefined) {
    return cycle;
  }
  if (contestDate < INTENTION_GUIDE_FROM) {
    throw new RangeError(
      `${STATE}: no declaration of intention text is cited for ${String(yearOf(contestDate))}`,
    );
  }
  return INTENTION_GUIDE;
}

/**
 * A superior court candidate's first filing: the declaration of intention from the 127th to the
 * 118th day before the primary before 2027, and from the 134th to the 125th day from 2027, with
 * the filing fee (§ 8105(b)). The nomination papers and declaration of candidacy follow in the
 * nomination window (§ 8020(b)).
 */
function intentionWindow(office: OfficeRef, contest: ContestRef): TrackOut {
  const after2026 = contest.date >= LAW_2027_FROM;
  const { citation, statesHour } = intentionText(contest.date);
  const unrolled = daysBefore(contest.date, after2026 ? 125 : 118);
  const closesOn = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  return {
    ...emptyTrack('nonpartisan', computed(closesOn, citation)),
    opensOn: computed(daysBefore(contest.date, after2026 ? 134 : 127), citation),
    closesTime: statesHour ? computed('17:00', citation) : null,
    fee: fee(office),
    signatures: nominationSigners(office, contest.date),
    alternatives: inLieu(office, contest.date),
    whereToFile: computed('the county elections official', FILED_WITH_COUNTY),
  };
}

function superiorCourtTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return contest.kind === 'primary'
    ? [intentionWindow(office, contest), writeIn(office, contest)]
    : [];
}

function districtWindow(contest: ContestRef): TrackOut {
  const after2026 = contest.date >= LAW_2027_FROM;
  const declaration = after2026 ? DISTRICT_DECLARATION_2027 : DISTRICT_DECLARATION;
  const withdrawal = after2026 ? DISTRICT_WITHDRAWAL_2027 : DISTRICT_WITHDRAWAL;
  const unrolled = daysBefore(contest.date, after2026 ? 95 : 88);
  const closesOn = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  return {
    ...emptyTrack('nonpartisan', computed(closesOn, declaration)),
    opensOn: computed(daysBefore(contest.date, after2026 ? 120 : 113), declaration),
    closesTime: computed('17:00', declaration),
    // Uniform District Election Law (§ 10510) declarations carry no filing fee or signatures.
    fee: computed({ kind: 'none' }, declaration),
    signatures: computed({ kind: 'none' }, declaration),
    whereToFile: computed('the county elections official', declaration),
    withdrawalDeadline: computed(closesOn, withdrawal),
  };
}

function schoolWindow(contest: ContestRef): TrackOut {
  const after2026 = contest.date >= LAW_2027_FROM;
  const declaration = after2026 ? SCHOOL_DECLARATION_2027 : SCHOOL_DECLARATION;
  const district = after2026 ? DISTRICT_DECLARATION_2027 : DISTRICT_DECLARATION;
  const withdrawal = after2026 ? DISTRICT_WITHDRAWAL_2027 : DISTRICT_WITHDRAWAL;
  const unrolled = daysBefore(contest.date, after2026 ? 95 : 88);
  const closesOn = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  return {
    ...emptyTrack('nonpartisan', computed(closesOn, declaration)),
    opensOn: computed(daysBefore(contest.date, after2026 ? 120 : 113), declaration),
    closesTime: computed('17:00', district),
    fee: computed({ kind: 'none' }, district),
    signatures: computed({ kind: 'none' }, district),
    whereToFile: computed('the county elections official', district),
    withdrawalDeadline: computed(closesOn, withdrawal),
  };
}

function cityWindow(contest: ContestRef): TrackOut {
  const after2026 = contest.date >= LAW_2027_FROM;
  const nomination = after2026 ? CITY_NOMINATION_2027 : CITY_NOMINATION;
  const unrolled = daysBefore(contest.date, after2026 ? 95 : 88);
  const closesOn = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  return {
    ...emptyTrack('nonpartisan', computed(closesOn, nomination)),
    opensOn: computed(daysBefore(contest.date, after2026 ? 120 : 113), nomination),
    fee: null,
    signatures: null,
    whereToFile: computed('the city elections official', nomination),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertServed(yearOf(contest.date));
  switch (office.trackSet) {
    case VOTER_NOMINATED:
      // § 8606: no write-in at the general for a voter-nominated office, and its general has no filing.
      return contest.kind === 'primary'
        ? [primaryWindow(office, contest, 'nonpartisan', false), writeIn(office, contest)]
        : [];
    case PARTY_COMMITTEE:
      return contest.kind === 'primary'
        ? [primaryWindow(office, contest, 'party_primary', true)]
        : [];
    case LOCAL_NONPARTISAN:
      if (contest.kind === 'primary') {
        return [primaryWindow(office, contest, 'nonpartisan', false), writeIn(office, contest)];
      }
      if (contest.kind === 'general') {
        if (office.jurisdictionKind === 'special_district') {
          return [districtWindow(contest), writeIn(office, contest)];
        }
        if (
          office.jurisdictionKind === 'school_district' ||
          office.officeTypeId === 'school-board' ||
          office.officeTypeId === 'community-college-board'
        ) {
          return [schoolWindow(contest), writeIn(office, contest)];
        }
        if (office.jurisdictionKind === 'city') {
          return [cityWindow(contest), writeIn(office, contest)];
        }
      }
      return [];
    case JUDICIAL_TRACKS:
      if (office.officeTypeId === 'state-appellate-judge') {
        return contest.kind === 'retention' ? [retentionTrack(office, contest)] : [];
      }
      // A superior court judge named on this track set files as on its own one.
      return superiorCourtTracks(office, contest);
    case SUPERIOR_COURT:
      return superiorCourtTracks(office, contest);
    case NO_FILING:
      return [];
    default:
      throw new RangeError(`ca: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the county canvass (§ 15372) and the Secretary of State's statement of the
// vote (§ 15501), each from the text in force on the contest's date.

const COUNTY_CANVASS = statute(
  'ELEC',
  '15372(a)',
  '(a)The elections official shall prepare a certified statement of the results of the election and submit it to the governing body within 30 days of the election',
  '2025-10-01',
);
const STATEMENT_OF_VOTE = statute(
  'ELEC',
  '15501(b)',
  '(b)The Secretary of State shall prepare, certify, and file a statement of the vote from the compiled results no later than the 38th day after the election.',
  '2014-01-01',
);

/** § 15501(a)(2): the Secretary of State compiles these offices' results, with every statewide one. */
const SECRETARY_COMPILES: ReadonlySet<string> = new Set([
  ...STATEWIDE_TYPES,
  'us-house',
  'state-senate',
  'state-house',
  'state-appellate-judge',
]);

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general' && contest.kind !== 'retention') {
    return null;
  }
  if (SECRETARY_COMPILES.has(office.officeTypeId)) {
    return computed(addDays(contest.date, 38), STATEMENT_OF_VOTE);
  }
  // The county canvass text cited is in force from 1 October 2025; no earlier text is cited.
  return contest.date >= COUNTY_CANVASS.validFrom
    ? computed(addDays(contest.date, 30), COUNTY_CANVASS)
    : null;
}

// ---------------------------------------------------------------------------------------------
// Holidays (Government Code §§ 6700 and 6701, which Elections Code § 15 adopts, and § 15's own
// Friday after Thanksgiving).

/** § 6700 as AB 2156 (Stats. 2026, ch. 7) left it, effective 26 March 2026. */
const HOLIDAY_TEXT_FROM: IsoDate = '2026-03-26';

function holidayCitation(section: '6700' | '6701', quote: string): Citation {
  return statute('GOV', section, quote, HOLIDAY_TEXT_FROM);
}

const H_NEW_YEAR = holidayCitation('6700', '(2)January 1.');
const H_KING = holidayCitation(
  '6700',
  '(3)The third Monday in January, known as “Dr. Martin Luther King, Jr. Day.”',
);
const H_LINCOLN = holidayCitation('6700', '(5)February 12, known as “Lincoln Day.”');
const H_FEBRUARY = holidayCitation('6700', '(6)The third Monday in February.');
const H_FARMWORKERS = statute(
  'GOV',
  '6700',
  '(7)March 31, known as “Farmworkers Day.”',
  HOLIDAY_TEXT_FROM,
  LAW_2026_TO,
);
const H_FARMWORKERS_2027 = statute(
  'GOV',
  '6700',
  'April 10, known as “Farmworkers Day.”',
  LAW_2027_FROM,
);
const H_SYLVIA_MENDEZ_2027 = statute(
  'GOV',
  '6700',
  'April 14, known as “Sylvia Mendez Day.”',
  LAW_2027_FROM,
);
const H_GENOCIDE = holidayCitation('6700', 'April 24, known as “Genocide Remembrance Day.”');
const H_MAY = holidayCitation('6700', '(10)The last Monday in May.');
const H_JUNETEENTH = holidayCitation('6700', '(11)June 19, known as “Juneteenth.”');
const H_JULY = holidayCitation('6700', '(12)July 4.');
const H_SEPTEMBER = holidayCitation('6700', '(13)The first Monday in September.');
const H_ADMISSION = holidayCitation('6700', '(14)September 9, known as “Admission Day.”');
const H_NATIVE = holidayCitation(
  '6700',
  '(15)The fourth Friday in September, known as “Native American Day.”',
);
const H_COLUMBUS = holidayCitation(
  '6700',
  '(16)The second Monday in October, known as “Columbus Day.”',
);
const H_VETERANS = holidayCitation('6700', '(17)November 11, known as “Veterans Day.”');
const H_CHRISTMAS = holidayCitation('6700', '(18)December 25.');
const H_THANKSGIVING = holidayCitation(
  '6700',
  '(20)(A)Every day appointed by the President or Governor for a public fast, thanksgiving, or holiday.',
);
const H_DAY_AFTER: Citation = statute(
  'ELEC',
  '15',
  'For purposes of this section, the Friday in November immediately after Thanksgiving Day shall be considered a holiday.',
  '1995-01-01',
);
const H_SUNDAY_RULE = statute(
  'GOV',
  '6701',
  '(a)If January 1, February 12, March 31, July 4, September 9, November 11, or December 25 falls upon a Sunday, the Monday following is a holiday.',
  HOLIDAY_TEXT_FROM,
  LAW_2026_TO,
);
const H_SUNDAY_RULE_2027 = statute(
  'GOV',
  '6701',
  '(a)If January 1, February 12, April 10, July 4, September 9, November 11, or December 25 falls upon a Sunday, the Monday following is a holiday.',
  LAW_2027_FROM,
);
const H_VETERANS_SATURDAY = holidayCitation(
  '6701',
  '(b)If November 11 falls upon a Saturday, the preceding Friday is a holiday.',
);

function dateIn(year: number, month: number, day: number): IsoDate {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** Fixed-date holidays § 6701(a) moves from a Sunday to the Monday after. */
function fixedHoliday(
  year: number,
  month: number,
  day: number,
  name: string,
  citation: Citation,
  sundayRule: Citation = year >= 2027 ? H_SUNDAY_RULE_2027 : H_SUNDAY_RULE,
): Holiday[] {
  const date = dateIn(year, month, day);
  const out: Holiday[] = [{ date, name, citation }];
  if (weekdayOf(date) === SUNDAY) {
    out.push({ date: addDays(date, 1), name: `${name} (observed)`, citation: sundayRule });
  }
  return out;
}

/**
 * The holidays of §§ 6700 and 6701 whose day a weekday rule or a fixed date gives, and the Friday
 * after Thanksgiving of Elections Code § 15. Every Sunday (§ 6700(a)(1)) is a weekend day already.
 * Lunar New Year and Diwali (§ 6700(a)(4) and (9)), whose days a lunar calendar gives, and Good
 * Friday from noon to 3 p.m. (§ 6700(a)(19)), which is not a whole day, are not listed: no date the
 * rules compute can fall on Good Friday, and the declarations of the state test name the dates the
 * rules give that a lunar holiday could reach.
 */
function holidays(year: number): HolidayCalendar {
  // The year before the first served one too: a deadline early in a year is rolled over its calendar.
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR - 1 || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no holidays for ${String(year)}`);
  }
  const thanksgiving = nthWeekdayOfMonth(year, 11, THURSDAY, 4);
  const veterans = dateIn(year, 11, 11);
  const list: Holiday[] = [
    ...fixedHoliday(year, 1, 1, 'New Year’s Day', H_NEW_YEAR),
    {
      date: nthWeekdayOfMonth(year, 1, MONDAY, 3),
      name: 'Dr. Martin Luther King, Jr. Day',
      citation: H_KING,
    },
    ...fixedHoliday(year, 2, 12, 'Lincoln Day', H_LINCOLN),
    {
      date: nthWeekdayOfMonth(year, 2, MONDAY, 3),
      name: 'Third Monday in February',
      citation: H_FEBRUARY,
    },
    ...(year >= 2027
      ? [
          ...fixedHoliday(year, 4, 10, 'Farmworkers Day', H_FARMWORKERS_2027),
          { date: dateIn(year, 4, 14), name: 'Sylvia Mendez Day', citation: H_SYLVIA_MENDEZ_2027 },
        ]
      : fixedHoliday(year, 3, 31, 'Farmworkers Day', H_FARMWORKERS)),
    { date: dateIn(year, 4, 24), name: 'Genocide Remembrance Day', citation: H_GENOCIDE },
    { date: nthWeekdayOfMonth(year, 5, MONDAY, -1), name: 'Last Monday in May', citation: H_MAY },
    { date: dateIn(year, 6, 19), name: 'Juneteenth', citation: H_JUNETEENTH },
    ...fixedHoliday(year, 7, 4, 'July 4', H_JULY),
    {
      date: nthWeekdayOfMonth(year, 9, MONDAY, 1),
      name: 'First Monday in September',
      citation: H_SEPTEMBER,
    },
    ...fixedHoliday(year, 9, 9, 'Admission Day', H_ADMISSION),
    { date: nthWeekdayOfMonth(year, 9, 5, 4), name: 'Native American Day', citation: H_NATIVE },
    { date: nthWeekdayOfMonth(year, 10, MONDAY, 2), name: 'Columbus Day', citation: H_COLUMBUS },
    ...fixedHoliday(year, 11, 11, 'Veterans Day', H_VETERANS),
    { date: thanksgiving, name: 'Thanksgiving Day', citation: H_THANKSGIVING },
    {
      date: addDays(thanksgiving, 1),
      name: 'Friday after Thanksgiving Day',
      citation: H_DAY_AFTER,
    },
    ...fixedHoliday(year, 12, 25, 'December 25', H_CHRISTMAS),
  ];
  if (weekdayOf(veterans) === SATURDAY) {
    list.push({
      date: daysBefore(veterans, 1),
      name: 'Veterans Day (observed)',
      citation: H_VETERANS_SATURDAY,
    });
  }
  list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return { state: STATE, year, holidays: list };
}

// ---------------------------------------------------------------------------------------------
// Run-plan templates (PIPE-runplan-format, D-479).

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(lawCode: 'ELEC' | 'GOV', section: string, quote: string): Note {
  return {
    quote,
    sourceUrl: sectionUrl(lawCode, section.replace(/\(.*$/, '')),
    ruleCitation: `Cal. ${lawCode === 'ELEC' ? 'Elections' : 'Government'} Code § ${section}`,
  };
}

const DELIVERED_WITH_DECLARATION = note('ELEC', '8020(b)', NOMINATION_WINDOW.quote);
const DELIVERED_WITH_DECLARATION_2027 = note('ELEC', '8020(b)', NOMINATION_WINDOW_2027.quote);
const DECLARATION_AND_PAPERS = note(
  'ELEC',
  '8020(a)',
  '(a)A candidate’s name shall not be printed on the ballot to be used at the direct primary unless the following nomination documents are delivered for filing to the county elections official: (1)Declaration of candidacy pursuant to Section 8040. (2)Nomination papers signed by signers pursuant to Section 8041.',
);
const FEE_AT_FORMS = note('ELEC', '8105(a)', FILED_WITH_COUNTY.quote);
const DISTRICT_DECLARATION_NOTE = note('ELEC', '10510(a)', DISTRICT_DECLARATION.quote);
const DISTRICT_DECLARATION_NOTE_2027 = note('ELEC', '10510(a)', DISTRICT_DECLARATION_2027.quote);
const SCHOOL_DECLARATION_NOTE_2027 = note('ELEC', '10603(a)', SCHOOL_DECLARATION_2027.quote);
const CITY_DECLARATION_NOTE_2027 = note('ELEC', '10220', CITY_NOMINATION_2027.quote);
const CONSOLIDATED_DECLARATION_NOTE_2027 = note(
  'ELEC',
  '10407(a)',
  CONSOLIDATED_NOMINATION_2027.quote,
);
const VOTER_NOMINATED_LINE: Note = {
  quote:
    '(a)A voter-nomination primary election shall be conducted to select the candidates for congressional and state elective offices in California. All voters may vote at a voter-nominated primary election for any candidate for congressional and state elective office without regard to the political party preference disclosed by the candidate or the voter, provided that the voter is otherwise qualified to vote for candidates for the office in question.',
  sourceUrl: constitutionUrl('II', '5'),
  ruleCitation: 'Cal. Const. art. II, § 5(a)',
};
// The Superintendent of Public Instruction is a nonpartisan office (art. II, § 6(a)), not a
// voter-nominated one.
const NONPARTISAN_OFFICE_LINE: Note = {
  quote:
    '(a)All judicial, school, county, and city offices, including the Superintendent of Public Instruction, shall be nonpartisan.',
  sourceUrl: constitutionUrl('II', '6'),
  ruleCitation: 'Cal. Const. art. II, § 6(a)',
};
// The statement of intention comes before the first contribution, an event the data does not hold:
// no anchor (D-330).
const STATEMENT_OF_INTENTION = note(
  'GOV',
  '85200',
  'Prior to the solicitation or receipt of any contribution or loan, an individual who intends to be a candidate for an elective state office, as that term is defined by Section 82024, shall file with the Secretary of State an original statement, signed under penalty of perjury, of intention to be a candidate for a specific office.',
);

type StepChanges = Partial<
  Record<
    RunPlanTemplateStep['id'],
    {
      readonly note: Note;
      readonly anchor?: RunPlanTemplateStep['anchor'];
      readonly offsetDays?: number;
      readonly ruleCitation?: string;
    }
  >
>;

function steps(changes: StepChanges, committee: boolean): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    const change = changes[step.id];
    out.push({
      ...step,
      formKinds: [...step.formKinds],
      anchor: change?.anchor ?? step.anchor,
      offsetDays: change?.offsetDays ?? step.offsetDays,
      ruleCitation: change?.ruleCitation ?? step.ruleCitation,
      note: change?.note ?? null,
    });
    if (committee && step.id === 'prepare_declaration') {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: STATEMENT_OF_INTENTION,
      });
    }
  }
  return out;
}

function template(validFrom: IsoDate, changes: StepChanges, committee: boolean): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps(changes, committee),
    // No statute read requires a paid notice or a notary for every filer (§ 8040 lets the elections
    // official take the oath); no child care rule was read.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function versioned2027(
  before: RunPlanTemplate,
  after: RunPlanTemplate,
): RunPlanTable[number]['versions'] {
  return [
    { validFrom: before.validFrom, validTo: LAW_2026_TO, rule: before },
    { validFrom: after.validFrom, validTo: null, rule: after },
  ];
}

/** The nomination papers are delivered with the declaration, so signatures are due when the window closes. */
const PRIMARY_CHANGES: StepChanges = {
  collect_signatures: { note: DELIVERED_WITH_DECLARATION, anchor: 'closes_on' },
  prepare_declaration: { note: DECLARATION_AND_PAPERS },
  pay_filing_fee: { note: FEE_AT_FORMS },
};
const PRIMARY_CHANGES_2027: StepChanges = {
  collect_signatures: { note: DELIVERED_WITH_DECLARATION_2027, anchor: 'closes_on' },
  prepare_declaration: { note: DECLARATION_AND_PAPERS },
  pay_filing_fee: { note: FEE_AT_FORMS },
};

function guideNote(quote: string, ruleCitation: string): Note {
  return { quote, sourceUrl: SF_JUDGE_GUIDE, ruleCitation };
}

const NOMINATION_PERIOD_NOTE = guideNote(
  'E-113 – E-88 Nomination Period The period during which candidates may obtain and file Nomination-related Documents and a Declaration of Candidacy.',
  'Cal. Elections Code § 8020',
);
const NOMINATION_PERIOD_CITATION = 'Cal. Elections Code § 8020';
/** The nomination papers and the declaration of candidacy are due on the 88th day before 2027, 95th from 2027. */
const AT_NOMINATION_CLOSE = {
  note: NOMINATION_PERIOD_NOTE,
  anchor: 'election_date',
  offsetDays: -88,
  ruleCitation: NOMINATION_PERIOD_CITATION,
} as const;
const AT_NOMINATION_CLOSE_2027 = {
  note: DELIVERED_WITH_DECLARATION_2027,
  anchor: 'election_date',
  offsetDays: -95,
  ruleCitation: 'Cal. Elections Code § 8020(b)',
} as const;

/**
 * A superior court candidate declares intention and pays the fee by the track's close (the 118th
 * day before 2027, 125th from 2027), then delivers the nomination papers and the declaration of
 * candidacy by the 88th day (95th from 2027).
 */
const SUPERIOR_COURT_CHANGES: StepChanges = {
  collect_signatures: AT_NOMINATION_CLOSE,
  prepare_declaration: {
    note: guideNote(INTENTION_GUIDE.citation.quote, 'Cal. Elections Code § 8023(a)'),
  },
  pay_filing_fee: {
    note: guideNote(
      'Candidates must pay the filing fee in full at this time. Signatures-in-lieu of-the-filing fee forms will not be accepted after the Declaration of Intention is filed.',
      'Cal. Elections Code § 8105(b)',
    ),
  },
  file_paperwork: AT_NOMINATION_CLOSE,
};
const SUPERIOR_COURT_CHANGES_2027: StepChanges = {
  collect_signatures: AT_NOMINATION_CLOSE_2027,
  prepare_declaration: {
    note: note('ELEC', '8023(a)', INTENTION_2027.citation.quote),
  },
  pay_filing_fee: SUPERIOR_COURT_CHANGES.pay_filing_fee,
  file_paperwork: AT_NOMINATION_CLOSE_2027,
};

export const CA_RUN_PLANS: RunPlanTable = [
  // A county central committee member is a party officer, not a candidate for elective office under
  // § 85200, so no statement-of-intention step is written for them.
  {
    officeTypes: ['party-committee'],
    tracks: ['party_primary'],
    versions: versioned2027(
      template(NOMINATION_TEXT_FROM, PRIMARY_CHANGES, false),
      template(LAW_2027_FROM, PRIMARY_CHANGES_2027, false),
    ),
  },
  // Special district offices file a declaration under § 10510; no nomination papers are named there.
  {
    officeTypes: [
      'water-district-board',
      'hospital-district-board',
      'fire-district-board',
      'special-district-other',
      'soil-water-conservation-board',
      'transit-board',
      'public-power-board',
    ],
    tracks: ['nonpartisan'],
    versions: versioned2027(
      template('2005-07-19', { prepare_declaration: { note: DISTRICT_DECLARATION_NOTE } }, true),
      template(
        LAW_2027_FROM,
        { prepare_declaration: { note: DISTRICT_DECLARATION_NOTE_2027 } },
        true,
      ),
    ),
  },
  // School and community college boards file under § 10603 (120 to 95 days from 2027).
  {
    officeTypes: ['school-board', 'community-college-board'],
    tracks: ['nonpartisan'],
    versions: versioned2027(
      template('2005-07-19', { prepare_declaration: { note: DISTRICT_DECLARATION_NOTE } }, true),
      template(
        LAW_2027_FROM,
        { prepare_declaration: { note: SCHOOL_DECLARATION_NOTE_2027 } },
        true,
      ),
    ),
  },
  // Municipal offices nominate under §§ 10220 and 10407 (120 to 95 days from 2027).
  {
    officeTypes: ['city-council', 'mayor', 'city-officer'],
    tracks: ['nonpartisan'],
    versions: versioned2027(
      template('2005-07-19', { prepare_declaration: { note: DISTRICT_DECLARATION_NOTE } }, true),
      template(
        LAW_2027_FROM,
        {
          prepare_declaration: { note: CITY_DECLARATION_NOTE_2027 },
          file_paperwork: { note: CONSOLIDATED_DECLARATION_NOTE_2027 },
        },
        true,
      ),
    ),
  },
  // The county offices, the county superintendent of schools and the appellate courts are
  // nonpartisan (art. II, § 6(a)), not voter-nominated: their ballot-line step cites § 6(a), as the
  // Superintendent of Public Instruction's does below.
  {
    officeTypes: [
      'county-commission',
      'county-executive',
      'sheriff',
      'district-attorney',
      'county-assessor',
      'county-clerk',
      'county-treasurer',
      'county-row-other',
      'school-superintendent',
      'state-appellate-judge',
    ],
    tracks: ['nonpartisan'],
    versions: versioned2027(
      template(
        NOMINATION_TEXT_FROM,
        { ...PRIMARY_CHANGES, choose_ballot_line: { note: NONPARTISAN_OFFICE_LINE } },
        true,
      ),
      template(
        LAW_2027_FROM,
        { ...PRIMARY_CHANGES_2027, choose_ballot_line: { note: NONPARTISAN_OFFICE_LINE } },
        true,
      ),
    ),
  },
  {
    officeTypes: ['trial-judge'],
    tracks: ['nonpartisan'],
    versions: versioned2027(
      template(INTENTION_GUIDE_FROM, SUPERIOR_COURT_CHANGES, true),
      template(LAW_2027_FROM, SUPERIOR_COURT_CHANGES_2027, true),
    ),
  },
  {
    officeTypes: ['state-education-board'],
    tracks: ['nonpartisan'],
    versions: versioned2027(
      template(
        NOMINATION_TEXT_FROM,
        { ...PRIMARY_CHANGES, choose_ballot_line: { note: NONPARTISAN_OFFICE_LINE } },
        true,
      ),
      template(
        LAW_2027_FROM,
        { ...PRIMARY_CHANGES_2027, choose_ballot_line: { note: NONPARTISAN_OFFICE_LINE } },
        true,
      ),
    ),
  },
  {
    officeTypes: 'all',
    tracks: ['nonpartisan'],
    versions: versioned2027(
      template(
        NOMINATION_TEXT_FROM,
        { ...PRIMARY_CHANGES, choose_ballot_line: { note: VOTER_NOMINATED_LINE } },
        true,
      ),
      template(
        LAW_2027_FROM,
        { ...PRIMARY_CHANGES_2027, choose_ballot_line: { note: VOTER_NOMINATED_LINE } },
        true,
      ),
    ),
  },
];

export const caBaseRules: StateRules = {
  state: STATE,
  schedules: [
    STATEWIDE_PRIMARY,
    STATEWIDE_GENERAL,
    PRESIDENTIAL_PRIMARY_COMMITTEE,
    NONPARTISAN_PRIMARY,
    COUNTY_PRIMARY,
    COUNTY_PRESIDENTIAL,
    SUPERVISOR,
    LOCAL_GENERAL,
    UDEL_ODD,
    UDEL_EVEN,
    JUDICIAL,
    PENSION_BOARD,
  ],
  trackSets: [
    VOTER_NOMINATED,
    LOCAL_NONPARTISAN,
    PARTY_COMMITTEE,
    JUDICIAL_TRACKS,
    SUPERIOR_COURT,
    NO_FILING,
  ],
  holidays,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  // county_pay is local: the Government Code leaves each county officer's pay to the board of
  // supervisors (Cal. Const. art. XI, § 1(b)), so no statute amount is computed (D-317).
  countyPay: () => null,
  runPlan: (officeTypeId, track, on) =>
    withBallotNameRule(
      selectRunPlan(CA_RUN_PLANS, officeTypeId, track, on),
      STATE,
      officeTypeId,
      track,
      on,
    ),
};
