import type { NoDateReason } from '@citizenrun/shared';
import {
  MONDAY,
  SATURDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from './dates.ts';
import { CO_MUNI_UNANCHORED } from './states/co/municipal.ts';
import { CONSERVATION_MEETING } from './states/ks/special-districts.ts';
import { MEETING_WINDOW as NH_MEETING_WINDOW } from './states/nh/special-districts.ts';
import { MEETING_WINDOW as WI_MEETING_WINDOW } from './states/wi/special-districts.ts';
import type { Citation, IsoDate } from './types.ts';

// The votes whose day no law fixes to a single confirmed date, and the law that says so: the town
// or district sets it, a yearly vote falls into a window of days ('MM-DD', both included), or state
// law offers a fixed list of uniform election days from which the jurisdiction chooses one. Only
// offices the voters choose at that vote are here; every other one stays "not known yet".

export type NoDateFilingWindow = {
  readonly electionDate: IsoDate;
  readonly opensOn: IsoDate | null;
  readonly closesOn: IsoDate | null;
};

export type NoDateRule = {
  readonly reason: Extract<NoDateReason, 'set_locally' | 'window' | 'statutory_days'>;
  readonly from: string | null;
  readonly to: string | null;
  readonly dates?: readonly IsoDate[];
  readonly filingWindows?: readonly NoDateFilingWindow[];
  readonly law: Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;
};

type StatutoryDaySpec = {
  readonly compute: (today: IsoDate) => {
    readonly dates: readonly IsoDate[];
    readonly filingWindows?: readonly NoDateFilingWindow[];
  };
};

type Entry = Omit<NoDateRule, 'dates' | 'filingWindows'> & {
  readonly schedule: string;
  /** The template keys of the schedule the law names; null for all of them. */
  readonly templateKeys: readonly string[] | null;
  /** Template keys of the schedule excluded from this rule. */
  readonly exceptTemplateKeys?: readonly string[];
  /** The only places the law is about, by jurisdiction key; absent for all of them. */
  readonly only?: readonly string[];
  /** The places that are known to vote another way, by jurisdiction key. */
  readonly except?: readonly string[];
  /** Dynamic statutory date generator for `reason === 'statutory_days'`. */
  readonly statutory?: StatutoryDaySpec;
  /** True when the state schedule emits annual dates whose biennial parity year is unknown. */
  readonly parityUnknownBySchedule?: true;
};

const DEFAULT_TODAY: IsoDate = '2027-01-01';

function setLocally(
  schedule: string,
  templateKeys: readonly string[] | null,
  law: NoDateRule['law'],
  places: Pick<Entry, 'only' | 'except' | 'exceptTemplateKeys'> = {},
): Entry {
  return { schedule, templateKeys, reason: 'set_locally', from: null, to: null, law, ...places };
}

function window(
  schedule: string,
  templateKeys: readonly string[] | null,
  [from, to]: readonly [string, string],
  law: NoDateRule['law'],
): Entry {
  return { schedule, templateKeys, reason: 'window', from, to, law };
}

function statutoryDays(
  schedule: string,
  templateKeys: readonly string[] | null,
  statutory: StatutoryDaySpec,
  law: NoDateRule['law'],
  opts: Pick<Entry, 'only' | 'except' | 'exceptTemplateKeys' | 'parityUnknownBySchedule'> = {},
): Entry {
  return {
    schedule,
    templateKeys,
    reason: 'statutory_days',
    from: null,
    to: null,
    statutory,
    law,
    ...opts,
  };
}

/** First Tuesday after the first Monday of `month` in `year`. */
function firstTuesdayAfterFirstMonday(year: number, month: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, month, MONDAY, 1), TUESDAY);
}

/** Texas uniform election days (first Saturday of May; November election day) + statutory filing windows. */
const TX_UNIFORM_DAYS: StatutoryDaySpec = {
  compute(today) {
    const startYear = Number(today.slice(0, 4));
    for (let y = startYear; y <= startYear + 2; y += 1) {
      const may = nthWeekdayOfMonth(y, 5, SATURDAY, 1);
      const nov = novemberElectionDay(y);
      const dates = [may, nov].filter((d) => d >= today);
      if (dates.length > 0) {
        return {
          dates,
          filingWindows: dates.map((d) => ({
            electionDate: d,
            // Tex. Elec. Code §§ 143.007, 144.005: filing opens 30 days before the 78th-day deadline.
            opensOn: daysBefore(d, 108),
            closesOn: daysBefore(d, 78),
          })),
        };
      }
    }
    const y = startYear + 1;
    const dates = [nthWeekdayOfMonth(y, 5, SATURDAY, 1), novemberElectionDay(y)];
    return {
      dates,
      filingWindows: dates.map((d) => ({
        electionDate: d,
        opensOn: daysBefore(d, 108),
        closesOn: daysBefore(d, 78),
      })),
    };
  },
};

/** Wyoming special district director election days (W.S. 22-29-112(a)) + 90-to-70-day filing windows. */
const WY_DIRECTOR_DAYS: StatutoryDaySpec = {
  compute(today) {
    const startYear = Number(today.slice(0, 4));
    for (let y = startYear; y <= startYear + 2; y += 1) {
      const mar = firstWeekdayAfter(nthWeekdayOfMonth(y, 3, MONDAY, 3), TUESDAY);
      const may = firstTuesdayAfterFirstMonday(y, 5);
      const nov = novemberElectionDay(y);
      const dates = [mar, may, nov].filter((d) => d >= today);
      if (dates.length > 0) {
        return {
          dates,
          filingWindows: dates.map((d) => ({
            electionDate: d,
            opensOn: daysBefore(d, 90),
            closesOn: daysBefore(d, 70),
          })),
        };
      }
    }
    const y = startYear + 1;
    const dates = [
      firstWeekdayAfter(nthWeekdayOfMonth(y, 3, MONDAY, 3), TUESDAY),
      firstTuesdayAfterFirstMonday(y, 5),
      novemberElectionDay(y),
    ];
    return {
      dates,
      filingWindows: dates.map((d) => ({
        electionDate: d,
        opensOn: daysBefore(d, 90),
        closesOn: daysBefore(d, 70),
      })),
    };
  },
};

/** South Dakota municipal election days (SDCL 9-13-1): first Tuesday after first Monday in June or November. */
const SD_MUNICIPAL_DAYS: StatutoryDaySpec = {
  compute(today) {
    const startYear = Number(today.slice(0, 4));
    for (let y = startYear; y <= startYear + 2; y += 1) {
      const jun = firstTuesdayAfterFirstMonday(y, 6);
      const nov = novemberElectionDay(y);
      const dates = [jun, nov].filter((d) => d >= today);
      if (dates.length > 0) {
        return { dates };
      }
    }
    const y = startYear + 1;
    return { dates: [firstTuesdayAfterFirstMonday(y, 6), novemberElectionDay(y)] };
  },
};

/** South Carolina municipal election days (S.C. Code 5-15-50): April or November in odd-numbered years. */
const SC_MUNICIPAL_ODD_DAYS: StatutoryDaySpec = {
  compute(today) {
    const startYear = Number(today.slice(0, 4));
    const firstOdd = startYear % 2 === 1 ? startYear : startYear + 1;
    for (let y = firstOdd; y <= firstOdd + 4; y += 2) {
      const apr = firstTuesdayAfterFirstMonday(y, 4);
      const nov = novemberElectionDay(y);
      const dates = [apr, nov].filter((d) => d >= today);
      if (dates.length > 0) {
        return { dates };
      }
    }
    const y = firstOdd + 2;
    return { dates: [firstTuesdayAfterFirstMonday(y, 4), novemberElectionDay(y)] };
  },
};

/** Vermont fire district annual meeting default day (20 V.S.A. 2483): second Monday of January unless changed. */
const VT_FIRE_DISTRICT_DEFAULT_DAY: StatutoryDaySpec = {
  compute(today) {
    const startYear = Number(today.slice(0, 4));
    const thisJan = nthWeekdayOfMonth(startYear, 1, MONDAY, 2);
    return {
      dates: [thisJan >= today ? thisJan : nthWeekdayOfMonth(startYear + 1, 1, MONDAY, 2)],
    };
  },
};

/** Montana county water and sewer district biennial May election days (MCA 13-1-504(1), 7-13-2234(3)). */
const MT_WATER_SEWER_BIENNIAL_MAY: StatutoryDaySpec = {
  compute(today) {
    const startYear = Number(today.slice(0, 4));
    const firstMay = firstTuesdayAfterFirstMonday(startYear, 5);
    const y0 = firstMay >= today ? startYear : startYear + 1;
    return {
      dates: [firstTuesdayAfterFirstMonday(y0, 5), firstTuesdayAfterFirstMonday(y0 + 1, 5)],
    };
  },
};

/** Oklahoma statutory town clerk/treasurer staggered April odd-year election days (11 O.S. 16-205). */
const OK_TOWN_CYCLE_DAYS: StatutoryDaySpec = {
  compute(today) {
    const startYear = Number(today.slice(0, 4));
    const firstOdd = startYear % 2 === 1 ? startYear : startYear + 1;
    const firstApr = nthWeekdayOfMonth(firstOdd, 4, TUESDAY, 1);
    const y0 = firstApr >= today ? firstOdd : firstOdd + 2;
    return {
      dates: [nthWeekdayOfMonth(y0, 4, TUESDAY, 1), nthWeekdayOfMonth(y0 + 2, 4, TUESDAY, 1)],
    };
  },
};

const ME = 'https://legislature.maine.gov/statutes/30-A/title30-Asec';
const KS = 'https://www.ksrevisor.gov/statutes/chapters/';
const SD = 'https://sdlegislature.gov/api/Statutes/';

/** A town meeting is called by the town's own warrant, signed by its select board (2521). */
const ME_WARRANT =
  'The warrant for calling any town meeting must meet the following requirements. … It shall specify the time and place of the meeting.';

const RULES: Readonly<Record<string, readonly Entry[]>> = {
  CT: [
    setLocally(
      'ct_district_meeting',
      null,
      {
        citation: 'C.G.S. 7-327(a)',
        sourceUrl: 'https://www.cga.ct.gov/current/pub/chap_105.htm',
        quote:
          'the voters shall, by ordinance, fix the date of the annual meeting of the voters for the election of district officers',
      },
      // The Mattabassett sewer district: its members are appointed.
      { except: ['census:101772'] },
    ),
  ],
  FL: [
    setLocally('fl_muni_charter', null, {
      citation: 'F.S. 100.3605',
      sourceUrl:
        'https://www.leg.state.fl.us/statutes/index.cfm?App_mode=Display_Statute&URL=0100-0199/0100/Sections/0100.3605.html',
      quote:
        'The governing body of a municipality may, by ordinance, change the dates for qualifying and for the election of members of the governing body of the municipality and provide for the orderly transition of office resulting from such date changes.',
    }),
  ],
  KS: [
    window(
      'ks_district_conservation_meeting',
      ['conservation-district-supervisors'],
      // February's last day of a leap year: the whole month.
      ['01-01', '02-29'],
      CONSERVATION_MEETING,
    ),
    window('ks_district_conservation_meeting', ['library-district-board'], ['03-01', '03-31'], {
      citation: 'K.S.A. 12-1239',
      sourceUrl: `${KS}ch12/012_012_0039.html`,
      quote:
        'An annual meeting of the qualified voters of such library district shall be held on the first Tuesday in March of each year',
    }),
    setLocally('ks_district_conservation_meeting', ['watershed-district-board'], {
      citation: 'K.S.A. 24-1211',
      sourceUrl: `${KS}ch24/024_012_0011.html`,
      quote:
        'The number of directors of a district or the date of the annual meeting, or both, may be changed at an annual meeting',
    }),
    setLocally('ks_district_cemetery_meeting', null, {
      citation: 'K.S.A. 17-1333',
      sourceUrl: `${KS}ch17/017_013_0033.html`,
      quote:
        'A majority of the electors present at said annual cemetery district meeting shall have authority to select a name for said cemetery district association; elect directors as provided for in K.S.A. 17-1331, who shall hold office as provided in K.S.A. 17-1333a; vote upon any proposition to disorganize such district and annex the territory thereof to another cemetery district; fix the date for its next annual meeting',
    }),
  ],
  MA: [
    window('ma_muni_town_annual', null, ['02-01', '06-30'], {
      citation: 'M.G.L. c.39 s.9',
      sourceUrl: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVII/Chapter39/Section9',
      quote: 'the annual meeting of each town shall be held in February, March, April, May or June',
    }),
    window('ma_district_town_election', null, ['02-01', '06-30'], {
      citation: 'M.G.L. c.121B s.5',
      sourceUrl: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleXVII/Chapter121B/Section5',
      quote:
        'the successors shall be elected at the next annual town meeting as provided in this paragraph',
    }),
    setLocally('ma_school_unit', null, {
      citation: 'M.G.L. c.71 s.14E',
      sourceUrl: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleXII/Chapter71/Section14E',
      quote:
        'electing members in district-wide elections to be held at the biennial state elections',
    }),
  ],
  ME: [
    setLocally(
      'me_muni_local_date',
      ['town-select-board', 'town-meeting-moderator'],
      {
        citation: '30-A M.R.S. 2523(1), 2521, 2525(1)',
        sourceUrl: `${ME}2523.html`,
        quote: ME_WARRANT,
      },
      // Brunswick and Cape Elizabeth vote on the day of the November election.
      { except: ['census:166199', 'census:208210'] },
    ),
    setLocally(
      'me_muni_local_date',
      [
        'plantation-assessors',
        'plantation-clerk',
        'plantation-treasurer',
        'plantation-tax-collector',
      ],
      {
        // The law on calling town meetings is a plantation's too (7006(1)(A)).
        citation: '30-A M.R.S. 2523(1), 2521, 7004, 7006(1)(A)',
        sourceUrl: `${ME}2523.html`,
        quote: ME_WARRANT,
      },
    ),
    setLocally('me_district_swcd', null, {
      citation: '12 M.R.S. 101(1)',
      sourceUrl: 'https://legislature.maine.gov/statutes/12/title12sec101.html',
      quote:
        'The department or district shall give notice of the time for making nominations and the time and manner in which the election will occur.',
    }),
    setLocally('me_school_unit', null, {
      citation: '20-A M.R.S. 1253, 1473',
      sourceUrl: 'https://legislature.maine.gov/statutes/20-A/title20-Asec1473.html',
      quote:
        'regional school unit board directors are considered municipal officials and must be nominated in accordance with Title 30-A, chapter 121 or with a municipal charter, whichever is applicable.',
    }),
  ],
  MT: [
    statutoryDays(
      'mt_district_may',
      ['county-water-sewer-district-directors'],
      MT_WATER_SEWER_BIENNIAL_MAY,
      {
        citation: 'MCA 13-1-504(1), 7-13-2234(3)',
        sourceUrl:
          'https://mca.legmt.gov/bills/mca/title_0130/chapter_0010/part_0050/section_0040/0130-0010-0050-0040.html',
        quote:
          'the following elections for a special purpose district must be held on the same day as the regular school election day established in 20-20-105 (1), which is the first Tuesday after the first Monday in May',
      },
      { parityUnknownBySchedule: true },
    ),
  ],
  ND: [
    window('nd_school_board', null, ['04-01', '06-30'], {
      citation: 'N.D.C.C. 15.1-09-22',
      sourceUrl: 'https://ndlegis.gov/cencode/t15-1c09.pdf',
      quote:
        'The board of a school district shall hold an election each year between April first and June thirtieth to fill all vacancies, including those caused by the expiration of terms of office.',
    }),
  ],
  NH: [window('nh_district_village_meeting', null, ['01-01', '05-01'], NH_MEETING_WINDOW)],
  NV: [
    window('nv_district_conservation', null, ['11-01', '11-10'], {
      citation: 'NRS 548.285',
      sourceUrl: 'https://dcnr.nv.gov/uploads/CD-Documents/Election-Procedures.pdf',
      quote:
        'If a mass meeting is held for the election, it must be held on one of the first 10 days of November in each even-numbered year.',
    }),
  ],
  OK: [
    statutoryDays('ok_muni_cycle', null, OK_TOWN_CYCLE_DAYS, {
      citation: '11 O.S. 16-205',
      sourceUrl: 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os11.pdf',
      quote:
        'In a statutory town, the terms of the elected officers shall be staggered so that at any one general municipal election, the following officers are to be elected for four-year terms: 1. Trustees from odd-numbered wards; and 2. The clerk. At the next general municipal election, the following officers are to be elected for four-year terms: 1. Trustees from even-numbered wards; and 2. The treasurer.',
    }),
    statutoryDays('ok_muni_meeting_cycle', null, OK_TOWN_CYCLE_DAYS, {
      citation: '11 O.S. 16-205',
      sourceUrl: 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os11.pdf',
      quote:
        'In a statutory town, the terms of the elected officers shall be staggered so that at any one general municipal election, the following officers are to be elected for four-year terms: 1. Trustees from odd-numbered wards; and 2. The clerk. At the next general municipal election, the following officers are to be elected for four-year terms: 1. Trustees from even-numbered wards; and 2. The treasurer.',
    }),
  ],
  SC: [
    statutoryDays('sc_muni_local_date', null, SC_MUNICIPAL_ODD_DAYS, {
      citation: 'S.C. Code 5-15-50 (Act 213 of 2026)',
      sourceUrl: 'https://www.scstatehouse.gov/code/t05c015.php',
      quote:
        'The time for general elections within a municipality must be established in odd-numbered years as follows: (1) on the first Tuesday after the first Monday in April; or (2) on the first Tuesday after the first Monday in November.',
    }),
  ],
  SD: [
    // The first Tuesday of March; bad weather can move the meeting by a week.
    window('sd_muni_township_meeting', null, ['03-01', '03-31'], {
      citation: 'SDCL 8-3-1',
      sourceUrl: `${SD}8-3-1.html`,
      quote:
        'The citizens of each organized civil township qualified to vote at general elections shall annually assemble and hold a township meeting on the first Tuesday of March.',
    }),
    // Municipalities choose between the June or November statutory election days.
    statutoryDays('sd_muni_municipal', null, SD_MUNICIPAL_DAYS, {
      citation: 'SDCL 9-13-1, 9-13-7',
      sourceUrl: `${SD}9-13-1.html`,
      quote:
        'each municipality must hold an election of officers each year on the first Tuesday after the first Monday in June or the first Tuesday after the first Monday in November, at a place in each ward of the municipality designated by the governing body of the municipality. The governing body shall establish the date of the regular election by January fourteenth of the election year.',
    }),
    // In June or in November, by the choice of the board.
    setLocally('sd_school_board', null, {
      citation: 'SDCL 13-7-10',
      sourceUrl: `${SD}13-7-10.html`,
      quote:
        'each school district must hold an annual election on the first Tuesday after the first Monday in June or the first Tuesday after the first Monday in November, between the hours of seven a.m. and seven p.m. The school board shall select the date of the election by resolution no later than the first regular meeting after January first of each year.',
    }),
  ],
  TX: [
    statutoryDays('tx_muni_local_date', null, TX_UNIFORM_DAYS, {
      citation: 'Tex. Elec. Code 41.001(a); Local Gov. Code 22.003, 23.023, 24.023, 26.042',
      sourceUrl: 'https://tcss.legis.texas.gov/resources/EL/htm/EL.41.htm',
      quote:
        'Except as otherwise provided by this subchapter, each general or special election in this state shall be held on one of the following dates: (1) the first Saturday in May in an odd-numbered year; (2) the first Saturday in May in an even-numbered year, for an election held by a political subdivision other than a county, or ordered by the governor; or (3) the first Tuesday after the first Monday in November.',
    }),
    statutoryDays('tx_school_isd', null, TX_UNIFORM_DAYS, {
      citation: 'Tex. Educ. Code 11.059, 11.055; Tex. Elec. Code 41.001(a)',
      sourceUrl: 'https://tcss.legis.texas.gov/resources/ED/htm/ED.11.htm',
      quote:
        '(a) A trustee of an independent school district serves a term of three or four years. (b) Elections for trustees with three-year terms shall be held annually. The terms of one-third of the trustees, or as near to one-third as possible, expire each year. (c) Elections for trustees with four-year terms shall be held biennially. The terms of one-half of the trustees, or as near to one-half as possible, expire every two years.',
    }),
    statutoryDays(
      'tx_district_board_choice',
      [
        'emergency-services-district-elected-counties-board',
        'emergency-services-district-more-than-one-county-board',
      ],
      TX_UNIFORM_DAYS,
      {
        citation: 'Tex. Health and Safety Code 775.035(h)',
        sourceUrl: 'https://tcss.legis.texas.gov/resources/HS/htm/HS.775.htm',
        quote:
          'The general election for commissioner shall be held every two years on an authorized uniform election date as provided by Chapter 41, Election Code.',
      },
    ),
    statutoryDays('tx_district_board_choice', ['library-district-trustees'], TX_UNIFORM_DAYS, {
      citation: 'Tex. Local Gov. Code 326.043',
      sourceUrl: 'https://tcss.legis.texas.gov/resources/LG/htm/LG.326.htm',
      quote:
        'The general election for trustees shall be held annually on an authorized uniform election date under Chapter 41, Election Code.',
    }),
    setLocally('tx_district_board_choice', ['special-utility-district-board'], {
      citation: 'Tex. Water Code 65.103',
      sourceUrl: 'https://tcss.legis.texas.gov/resources/WA/htm/WA.65.htm',
      quote:
        'Notwithstanding Sections 41.001 and 41.003, Election Code, the board may hold an election to elect directors on any date determined by the board.',
    }),
  ],
  VT: [
    // The other villages: a charter fixes the day (states/vt/village-charters.ts), or names one the
    // village may change, or no official source shows what the village goes by.
    setLocally(
      'vt_muni_village',
      ['village-trustees', 'village-presiding-officer', 'village-clerk', 'village-treasurer'],
      {
        citation: '24 V.S.A. App. ch. 219, §§ 2 to 4',
        sourceUrl: 'https://legislature.vermont.gov/statutes/section/24APPENDIX/219/00002',
        quote:
          'The annual meeting of the corporation shall be held each year on the date, at the time, and at the location as the Village trustees may determine.',
      },
      // Enosburg Falls.
      { only: ['census:135932'] },
    ),
    statutoryDays('vt_district_fire_meeting', null, VT_FIRE_DISTRICT_DEFAULT_DAY, {
      citation: '20 V.S.A. 2483, 2485',
      sourceUrl: 'https://legislature.vermont.gov/statutes/fullchapter/20/171',
      quote:
        'The annual fire district meeting shall be held on the second Monday in January, or at such other time as the district at any regular or special meeting may determine, and shall be warned by the clerk, or, in the clerk’s absence or neglect, by one of the prudential committee.',
    }),
  ],
  WA: [
    window('wa_conservation_district', null, ['01-01', '03-31'], {
      citation: 'RCW 89.08.190',
      sourceUrl: 'https://app.leg.wa.gov/rcw/default.aspx?cite=89.08.190',
      quote:
        'Each year after the creation of the first board of supervisors, the board shall by resolution and by giving due notice, set a date during the first quarter of each calendar year at which time it shall conduct an election',
    }),
  ],
  WI: [window('wi_district_annual_meeting', null, ['05-22', '09-08'], WI_MEETING_WINDOW)],
  WY: [
    statutoryDays(
      'wy_district_director',
      null,
      WY_DIRECTOR_DAYS,
      {
        citation: 'W.S. 22-29-112(a)',
        sourceUrl: 'https://wyoleg.gov/statutes/compress/title22.pdf',
        quote:
          'Subsequent director elections shall be held on the first Tuesday after the third Monday in March or on the Tuesday next following the first Monday in May or November, as determined by the district and shall accommodate staggered terms as set forth in the principal act.',
      },
      { exceptTemplateKeys: ['watershed-improvement-district-directors'] },
    ),
  ],
};

/** The states and schedules of the table, for its test. */
export const NO_DATE_RULES: ReadonlyMap<string, readonly Entry[]> = new Map(Object.entries(RULES));

/** Why the vote of an office has no day, with the law that proves it; null where none does. */
export function noDateRuleFor(
  state: string,
  office: {
    readonly schedule: string | null;
    readonly template_key: string | null;
    readonly jurisdiction_key: string;
  },
  today: IsoDate = DEFAULT_TODAY,
): NoDateRule | null {
  const found = NO_DATE_RULES.get(state)?.find(
    ({ schedule, templateKeys, exceptTemplateKeys, only, except }) =>
      schedule === office.schedule &&
      (templateKeys === null ||
        (office.template_key !== null && templateKeys.includes(office.template_key))) &&
      (exceptTemplateKeys === undefined ||
        office.template_key === null ||
        !exceptTemplateKeys.includes(office.template_key)) &&
      (only === undefined || only.includes(office.jurisdiction_key)) &&
      except?.includes(office.jurisdiction_key) !== true,
  );
  if (found === undefined) {
    return null;
  }
  const { reason, from, to, law, statutory } = found;
  if (reason === 'statutory_days' && statutory !== undefined) {
    const resolved = statutory.compute(today);
    return {
      reason,
      from,
      to,
      dates: resolved.dates,
      ...(resolved.filingWindows !== undefined ? { filingWindows: resolved.filingWindows } : {}),
      law,
    };
  }
  return { reason, from, to, law };
}

/**
 * The schedules whose days come from a list that is no law and gives none itself: the directory of the
 * league of Colorado's municipalities. Their offices get no reason.
 */
const NOT_FROM_A_LAW: ReadonlySet<string> = new Set([CO_MUNI_UNANCHORED]);

/** Whether the days of `schedule` stand in a law or an official calendar. */
export function isDatedByLaw(schedule: string): boolean {
  return !NOT_FROM_A_LAW.has(schedule);
}
