// Idaho's counties family part (D-950): the contests, filing tracks, certification and run plans
// of the county offices nominated at the May primary (34-102, 34-601(1)) and elected at the
// November general election of even-numbered years (34-101, 34-601(2)).
//
// - id_county_commission: the board of county commissioners, two of whose three seats are elected
//   at each general election, one for two years and one for four (31-703, 34-617(1)).
// - id_county_officer: the officers of 31-2001, each elected every four years from the general
//   election its own section names (34-618 to 34-623).
// - id_county_partisan: the declaration of candidacy with the county clerk (34-704), the
//   independent declaration and petition in the same period (34-708) and the write-in declaration
//   of intent (34-702A).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { Versioned, Weekday } from '../../dates.ts';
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
import { countyIntentPlan } from './write-in-plan.ts';

export const ID_COUNTY_COMMISSION = 'id_county_commission';
export const ID_COUNTY_OFFICER = 'id_county_officer';
export const ID_COUNTY_PARTISAN = 'id_county_partisan';

const STATE = 'ID';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

/** 2023 Idaho Sess. Laws ch. 249 (H.B. 125), in effect from July 1, 2023 (its section 2). */
const CH_249_FROM: IsoDate = '2023-07-01';
const BEFORE_CH_249: IsoDate = '2023-06-30';
/** 2025 Idaho Sess. Laws ch. 113 (H.B. 278), in effect from July 1, 2025 (its section 29). */
const CH_113_FROM: IsoDate = '2025-07-01';
const BEFORE_CH_113: IsoDate = '2025-06-30';

const CODE = 'https://legislature.idaho.gov/statutesrules/idstat/';
const HB_125_2023 =
  'https://legislature.idaho.gov/wp-content/uploads/sessioninfo/2023/legislation/H0125.pdf';
const HB_278_2025 =
  'https://legislature.idaho.gov/wp-content/uploads/sessioninfo/2025/legislation/H0278.pdf';

/** The Legislature's page of a section of the Idaho Code, such as `34-704`. */
function codeUrl(section: string): string {
  const [title = '', number = ''] = section.split('-');
  const chapter = number.replace(/\d{2}[A-Z]?$/, '');
  return `${CODE}Title${title}/T${title}CH${chapter}/SECT${section}/`;
}

function cite(
  section: string,
  quote: string,
  citation: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl: codeUrl(section), quote, validFrom, validTo };
}

/** Text in force before an amendment, as the amending bill prints it on the Legislature's host. */
function citeBill(
  sourceUrl: string,
  quote: string,
  citation: string,
  validFrom: IsoDate,
  validTo: IsoDate,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days (34-601(1) and (2)).
const PRIMARY_DAY = cite(
  '34-601',
  '(1) A primary election shall be held on the third Tuesday in May, 2012, and every two (2) years thereafter on the above-mentioned Tuesday.',
  'Idaho Code § 34-601(1)',
);
const COMMISSION_GENERAL = cite(
  '34-617',
  '(1) A board of county commissioners shall be elected in each county at the general elections as provided by section 31-703, Idaho Code.',
  'Idaho Code § 34-617(1)',
);
const COMMISSION_ROTATION = cite(
  '31-703',
  'at each biennial election thereafter, one member shall be elected for a term of two (2) years and one for a term of four (4) years, it being further provided that at the general election in 1936, the commissioner from county commissioner’s district number one, shall be elected for a term of four (4) years and that the four (4) year term shall be allotted thereafter in rotation to districts number two, three, and one.',
  'Idaho Code § 31-703',
);

const DISTRICT_SUFFIX = /(?:^|[:|-])district-([1-3])$/u;

function officeDistrictKey(office: Pick<OfficeRef, 'districtKey'>): string | undefined {
  const desc = Object.getOwnPropertyDescriptor(office, 'districtKey');
  const districtKey: unknown = desc !== undefined && 'value' in desc ? desc.value : undefined;
  return typeof districtKey === 'string' ? districtKey : undefined;
}

/** The commissioner district number (1, 2, or 3) carried by an Idaho commissioner reference, or null. */
export function idahoCommissionerDistrictNumber(
  office: Pick<OfficeRef, 'districtKey' | 'templateKey'>,
): 1 | 2 | 3 | null {
  const districtKey = officeDistrictKey(office);
  const fromDistrict = districtKey === undefined ? null : DISTRICT_SUFFIX.exec(districtKey);
  const raw = fromDistrict?.[1] ?? DISTRICT_SUFFIX.exec(office.templateKey)?.[1] ?? null;
  if (raw === '1') return 1;
  if (raw === '2') return 2;
  if (raw === '3') return 3;
  return null;
}

/**
 * Term length (2 or 4 years) of an Idaho county commissioner district elected in `year`, or null
 * when that district is not on the ballot in `year` (Idaho Code § 31-703).
 *
 * The six-year rotation anchored to 1936 (when District 1 took a four-year term):
 * - `(year - 1936) mod 6 === 0` (e.g. 2026, 2032): District 1 -> 4 yrs, District 2 -> 2 yrs;
 * - `(year - 1936) mod 6 === 2` (e.g. 2022, 2028): District 2 -> 4 yrs, District 3 -> 2 yrs;
 * - `(year - 1936) mod 6 === 4` (e.g. 2024, 2030): District 3 -> 4 yrs, District 1 -> 2 yrs.
 */
export function idahoCommissionerTermYears(district: 1 | 2 | 3, year: number): 2 | 4 | null {
  if (!Number.isInteger(year) || year % 2 !== 0 || year < 1936) {
    return null;
  }
  const phase = (((year - 1936) % 6) + 6) % 6;
  if (phase === 0) {
    return district === 1 ? 4 : district === 2 ? 2 : null;
  }
  if (phase === 2) {
    return district === 2 ? 4 : district === 3 ? 2 : null;
  }
  return district === 3 ? 4 : district === 1 ? 2 : null;
}

/**
 * Calendar year in January of which the term won in `electionYear` ends (second Monday of January
 * after the next election of that seat under Idaho Code §§ 31-703 and 59-404), or null if the
 * district is not elected in `electionYear`.
 */
export function idahoCommissionerTermEndYear(
  district: 1 | 2 | 3,
  electionYear: number,
): number | null {
  const years = idahoCommissionerTermYears(district, electionYear);
  return years === null ? null : electionYear + years + 1;
}

type Officer = {
  /** The general election from which the section elects the office every four years. */
  readonly first: number;
  readonly section: string;
  readonly elected: Citation;
};

function officer(first: number, section: string, quote: string): Officer {
  return { first, section, elected: cite(section, quote, `Idaho Code § ${section}(1)`) };
}

/** The officers of 31-2001 by the fragment's office keys, each with the section that elects it. */
const OFFICERS: ReadonlyMap<string, Officer> = new Map([
  [
    'clerk-of-the-district-court',
    officer(
      1974,
      '34-619',
      '(1) At the general election, 1974, and every four (4) years thereafter, a clerk of the district court shall be elected in every county.',
    ),
  ],
  [
    'sheriff',
    officer(
      1972,
      '34-618',
      '(1) At the general election, 1972, and every four (4) years thereafter, a sheriff shall be elected in every county.',
    ),
  ],
  [
    'treasurer',
    officer(
      1974,
      '34-620',
      '(1) At the general election, 1974, and every four (4) years thereafter, a county treasurer shall be elected in every county.',
    ),
  ],
  [
    'assessor',
    officer(
      1974,
      '34-621',
      '(1) At the general election, 1974, and every four (4) years thereafter, a county assessor shall be elected in every county.',
    ),
  ],
  [
    'coroner',
    officer(
      1986,
      '34-622',
      '(1) At the general election, 1986, and every four (4) years thereafter, a coroner shall be elected in every county.',
    ),
  ],
  [
    'prosecuting-attorney',
    officer(
      1984,
      '34-623',
      '(1) At the general election, 1984, and every four (4) years thereafter, a prosecuting attorney shall be elected in every county.',
    ),
  ],
]);

/** The section that sets an office's fee and filing office: the officer's own, or 34-617's. */
function sectionOf(office: OfficeRef): string | null {
  if (office.schedule === ID_COUNTY_COMMISSION) {
    return '34-617';
  }
  return OFFICERS.get(office.templateKey)?.section ?? null;
}

/**
 * The parties whose primary ballots carried county offices: the Secretary of State's canvass of
 * the May 17, 2022 primary (CON, DEM, LIB and REP columns), its results of the May 21, 2024
 * primary ("Republican", "Democratic", "Libertarian" and "Constitution": "Congressional |
 * Legislative | County") and its canvass of the May 19, 2026 primary (Democratic, Libertarian and
 * Republican contests). A later year takes the last listed year's parties until a newer list is
 * read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['constitution', 'democratic', 'libertarian', 'republican']],
  [2024, ['constitution', 'democratic', 'libertarian', 'republican']],
  [2026, ['democratic', 'libertarian', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`id counties: no rules for ${String(year)}`);
  }
}

/** The third Tuesday in May (34-601(1)). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

/** The `n`th `weekday` before `anchor`, counting the first one before it as the first. */
function nthWeekdayBefore(anchor: IsoDate, weekday: Weekday, n: number): IsoDate {
  let d = addDays(anchor, -1);
  while (weekdayOf(d) !== weekday) {
    d = addDays(d, -1);
  }
  return addDays(d, -7 * (n - 1));
}

/** The general election's citation, or null when the office is not elected in `year`. */
function electedBy(office: OfficeRef, year: number): Citation | null {
  if (year % 2 !== 0) {
    return null;
  }
  if (office.schedule === ID_COUNTY_COMMISSION) {
    const district = idahoCommissionerDistrictNumber(office);
    if (district === null) {
      return COMMISSION_GENERAL;
    }
    return idahoCommissionerTermYears(district, year) === null ? null : COMMISSION_ROTATION;
  }
  if (office.schedule === ID_COUNTY_OFFICER) {
    const found = OFFICERS.get(office.templateKey);
    if (found !== undefined && (year - found.first) % 4 === 0) {
      return found.elected;
    }
  }
  return null;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  const general = electedBy(office, year);
  if (general === null) {
    return [];
  }
  const primary = primaryDate(year);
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
      dateCitation: general,
      electsOutright: false,
    },
  ];
}

// The declaration of candidacy: from 8 a.m. on the twelfth Monday to 5 p.m. on the tenth Friday
// before the primary, the same days before and after 2025 Idaho Sess. Laws ch. 113 moved the text
// from 34-704(1) to 34-704(3).
const WINDOW: readonly Versioned<Citation>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_CH_113,
    rule: citeBill(
      HB_278_2025,
      'Each political party candidate for precinct, state, district or county office shall file his declaration of candidacy in the proper office between 8:00 a.m. on the twelfth Monday preceding the primary election and 5:00 p.m. on the tenth Friday preceding the primary election.',
      'Idaho Code § 34-704(1) (before 2025 Idaho Sess. Laws ch. 113)',
      SERVED_FROM,
      BEFORE_CH_113,
    ),
  },
  {
    validFrom: CH_113_FROM,
    validTo: null,
    rule: cite(
      '34-704',
      'shall file a declaration of candidacy with the county clerk’s office between 8:00 a.m. on the twelfth Monday before the primary election and 5:00 p.m. on the tenth Friday before the primary election.',
      'Idaho Code § 34-704(3)',
      CH_113_FROM,
    ),
  },
];

const INDEPENDENT_PERIOD = cite(
  '34-708',
  'In order to be recognized as an independent candidate, each such candidate must file with the proper officer as provided by section 34-705, Idaho Code, a declaration of candidacy as an independent candidate, during the period specified in section 34-704, Idaho Code.',
  'Idaho Code § 34-708(2)',
);
const INDEPENDENT_PETITION = cite(
  '34-708',
  'Each such declaration must be accompanied by a petition containing the following number of signatures of qualified electors:',
  'Idaho Code § 34-708(2)',
);
const INDEPENDENT_SIGNATURES = cite(
  '34-708',
  '(d) Five (5) for any county office',
  'Idaho Code § 34-708(2)(d)',
);
const PETITION_IN_LIEU = cite(
  '34-626',
  '(e) Five (5) for any county office (county commissioner signatures shall be within commissioner district).',
  'Idaho Code § 34-626(e)',
);
const NO_PETITION = cite(
  '34-626',
  'In lieu of paying the filing fee, candidates may qualify for the offices mentioned in section 34-604 through section 34-623, Idaho Code, by filing a declaration of candidacy and a nominating petition.',
  'Idaho Code § 34-626',
);

type WriteInRule = {
  /** The Friday before the election (or, from ch. 113, before the primary) by which to file. */
  readonly fridays: number;
  /** True from ch. 113: every contest's deadline counts from the primary of its year. */
  readonly fromPrimary: boolean;
  readonly closesAtFive: boolean;
  readonly deadline: Citation;
  readonly filedWith: Citation;
};

const FILED_WITH_BEFORE_CH_113 =
  'The declaration of intent shall be filed with the secretary of state if for a federal, state, or legislative district office and with the county clerk if for a county or party precinct committeeman office.';

// 34-702A: the eighth Friday before the election until ch. 249, the ninth after it, and from
// ch. 113 the ninth Friday before the primary election, by 5 p.m.
const WRITE_IN: readonly Versioned<WriteInRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_CH_249,
    rule: {
      fridays: 8,
      fromPrimary: false,
      closesAtFive: false,
      deadline: citeBill(
        HB_125_2023,
        'Such declaration of intent shall be filed no later than the eighth ninth Friday before the day of election.',
        'Idaho Code § 34-702A(1) (before 2023 Idaho Sess. Laws ch. 249, which strikes "eighth")',
        SERVED_FROM,
        BEFORE_CH_249,
      ),
      filedWith: citeBill(
        HB_125_2023,
        FILED_WITH_BEFORE_CH_113,
        'Idaho Code § 34-702A(1) (before 2023 Idaho Sess. Laws ch. 249)',
        SERVED_FROM,
        BEFORE_CH_249,
      ),
    },
  },
  {
    validFrom: CH_249_FROM,
    validTo: BEFORE_CH_113,
    rule: {
      fridays: 9,
      fromPrimary: false,
      closesAtFive: false,
      deadline: citeBill(
        HB_278_2025,
        'Such declaration of intent shall be filed no later than the ninth Friday before the day of election.',
        'Idaho Code § 34-702A(1) (2023 Idaho Sess. Laws ch. 249)',
        CH_249_FROM,
        BEFORE_CH_113,
      ),
      filedWith: citeBill(
        HB_278_2025,
        FILED_WITH_BEFORE_CH_113,
        'Idaho Code § 34-702A(1) (2023 Idaho Sess. Laws ch. 249)',
        CH_249_FROM,
        BEFORE_CH_113,
      ),
    },
  },
  {
    validFrom: CH_113_FROM,
    validTo: null,
    rule: {
      fridays: 9,
      fromPrimary: true,
      closesAtFive: true,
      deadline: cite(
        '34-702A',
        'shall be filed with the county clerk no later than 5:00 p.m. on the ninth Friday before the primary election.',
        'Idaho Code § 34-702A(3)',
        CH_113_FROM,
      ),
      filedWith: cite(
        '34-702A',
        'shall be filed with the county clerk no later than 5:00 p.m. on the ninth Friday before the primary election.',
        'Idaho Code § 34-702A(3)',
        CH_113_FROM,
      ),
    },
  },
];

type WithdrawalRule = {
  readonly primaryFridays: number;
  /** Null: the general election's deadline is not modelled for this version. */
  readonly generalFridays: number | null;
  readonly citation: Citation;
};

// 34-717: the eighth Friday before the primary until ch. 113; from it, 5 p.m. on the ninth Friday
// before any election. The earlier general-election day ("no later than September 7") is not
// modelled: the 2024 calendar publishes September 6 for it.
const WITHDRAWAL: readonly Versioned<WithdrawalRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_CH_113,
    rule: {
      primaryFridays: 8,
      generalFridays: null,
      citation: citeBill(
        HB_278_2025,
        'except in the case of a primary election, when the deadline shall be no later than the eighth Friday preceding the primary election',
        'Idaho Code § 34-717(1) (before 2025 Idaho Sess. Laws ch. 113)',
        SERVED_FROM,
        BEFORE_CH_113,
      ),
    },
  },
  {
    validFrom: CH_113_FROM,
    validTo: null,
    rule: {
      primaryFridays: 9,
      generalFridays: 9,
      citation: cite(
        '34-717',
        '(3) A candidate for county or precinct committeeman office may not withdraw later than 5:00 p.m. on the ninth Friday before any election.',
        'Idaho Code § 34-717(3)',
        CH_113_FROM,
      ),
    },
  },
];

const FEE_QUOTE =
  '(4) Each candidate who files a declaration of candidacy shall at the same time pay a filing fee of forty dollars ($40.00) which shall be deposited in the county treasury.';
const FILED_QUOTE =
  '(3) Each candidate shall file his declaration of candidacy with the county clerk.';
const FIVE_PM = '17:00';
const COUNTY_CLERK = 'the county clerk';

function feeOf(section: string): Computed<{ readonly kind: 'fixed'; readonly cents: number }> {
  return computed(
    { kind: 'fixed', cents: 4000 } as const,
    cite(section, FEE_QUOTE, `Idaho Code § ${section}(4)`),
  );
}

function whereOf(section: string): Computed<string> {
  return computed(COUNTY_CLERK, cite(section, FILED_QUOTE, `Idaho Code § ${section}(3)`));
}

/** The declaration window of the primary of `year`, as the version in force on `on` words it. */
function window(year: number, on: IsoDate) {
  const citation = selectVersion(WINDOW, on);
  const primary = primaryDate(year);
  return {
    citation,
    opens: computed(nthWeekdayBefore(primary, MONDAY, 12), citation),
    closes: computed(nthWeekdayBefore(primary, FRIDAY, 10), citation),
    closesTime: computed(FIVE_PM, citation),
  };
}

function partyTrack(section: string, contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const { opens, closes, closesTime } = window(year, contest.date);
  const withdrawal = selectVersion(WITHDRAWAL, contest.date);
  return {
    track: 'party_primary',
    opensOn: opens,
    closesOn: closes,
    closesTime,
    petitionOpens: null,
    petitionDue: null,
    fee: feeOf(section),
    signatures: computed({ kind: 'none' } as const, NO_PETITION),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'fixed', count: 5 } as const, PETITION_IN_LIEU),
      },
    ],
    whereToFile: whereOf(section),
    withdrawalDeadline: computed(
      nthWeekdayBefore(contest.date, FRIDAY, withdrawal.primaryFridays),
      withdrawal.citation,
    ),
  };
}

function independentTrack(section: string, contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const { opens, closes, closesTime } = window(year, contest.date);
  const withdrawal = selectVersion(WITHDRAWAL, contest.date);
  return {
    track: 'independent',
    opensOn: computed(opens.value, INDEPENDENT_PERIOD),
    closesOn: computed(closes.value, INDEPENDENT_PERIOD),
    closesTime,
    petitionOpens: null,
    petitionDue: computed(closes.value, INDEPENDENT_PETITION),
    fee: feeOf(section),
    signatures: computed({ kind: 'fixed', count: 5 } as const, INDEPENDENT_SIGNATURES),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'fixed', count: 5 } as const, PETITION_IN_LIEU),
      },
    ],
    whereToFile: whereOf(section),
    withdrawalDeadline:
      withdrawal.generalFridays === null
        ? null
        : computed(
            nthWeekdayBefore(contest.date, FRIDAY, withdrawal.generalFridays),
            withdrawal.citation,
          ),
  };
}

function writeInTrack(contest: ContestRef): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const rule = selectVersion(WRITE_IN, contest.date);
  const withdrawal = selectVersion(WITHDRAWAL, contest.date);
  const anchor = rule.fromPrimary ? primaryDate(year) : contest.date;
  const withdrawalFridays =
    contest.kind === 'primary' ? withdrawal.primaryFridays : withdrawal.generalFridays;
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(nthWeekdayBefore(anchor, FRIDAY, rule.fridays), rule.deadline),
    closesTime: rule.closesAtFive ? computed(FIVE_PM, rule.deadline) : null,
    petitionOpens: null,
    petitionDue: null,
    // 34-702(2) prices only the write-ins who file with the Secretary of State; county write-ins pay no fee.
    fee: computed({ kind: 'none' }, rule.deadline),
    signatures: computed({ kind: 'none' } as const, rule.deadline),
    alternatives: [],
    whereToFile: computed(COUNTY_CLERK, rule.filedWith),
    withdrawalDeadline:
      contest.date >= CH_113_FROM && withdrawalFridays !== null
        ? computed(nthWeekdayBefore(contest.date, FRIDAY, withdrawalFridays), withdrawal.citation)
        : null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== ID_COUNTY_PARTISAN) {
    return [];
  }
  assertServed(Number(contest.date.slice(0, 4)));
  const section = sectionOf(office);
  if (section === null) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyTrack(section, contest), writeInTrack(contest)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(section, contest), writeInTrack(contest)];
  }
  return [];
}

type CanvassRule = {
  readonly primaryDays: number;
  readonly generalDays: number;
  readonly citation: Citation;
};

// 34-1205: within seven days of a primary and ten of a general until ch. 113, nine of any election
// after it; 73-109 moves a last day that is a holiday to the next day.
const CANVASS: readonly Versioned<CanvassRule>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: BEFORE_CH_113,
    rule: {
      primaryDays: 7,
      generalDays: 10,
      citation: citeBill(
        HB_278_2025,
        'The county board of canvassers shall meet within seven (7) nine (9) days after a primary election and within ten (10) days after a general an election for the purpose of canvassing the election returns of all precincts within the county.',
        'Idaho Code § 34-1205 (before 2025 Idaho Sess. Laws ch. 113, which strikes "seven (7)", "a primary election and within ten (10) days after" and "a general")',
        SERVED_FROM,
        BEFORE_CH_113,
      ),
    },
  },
  {
    validFrom: CH_113_FROM,
    validTo: null,
    rule: {
      primaryDays: 9,
      generalDays: 9,
      citation: cite(
        '34-1205',
        'The county board of canvassers shall meet within nine (9) days after an election for the purpose of canvassing the election returns of all precincts within the county.',
        'Idaho Code § 34-1205',
        CH_113_FROM,
      ),
    },
  },
];

function certificationDate(contest: ContestRef, holidays: StateHolidays): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return null;
  }
  const rule = selectVersion(CANVASS, contest.date);
  const days = contest.kind === 'primary' ? rule.primaryDays : rule.generalDays;
  const due = addDays(contest.date, days);
  return computed(roll(due, 'next_business_day', holidays(Number(due.slice(0, 4)))), rule.citation);
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, and the sections a county candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const ELIGIBLE = noteOf(
  cite(
    '34-618',
    '(2) No person shall be elected to the office of sheriff unless he has attained the age of twenty-one (21) years at the time of election, is a citizen of the United States and shall have resided within the county one (1) year next preceding his election.',
    'Idaho Code § 34-618(2)',
  ),
);
const PARTY_LINE = noteOf(
  cite(
    '34-704',
    'All political party candidates shall declare their party affiliation in their declaration of candidacy and shall be affiliated with a party at the time of filing.',
    'Idaho Code § 34-704(1)',
  ),
);
const INDEPENDENT_LINE = noteOf(INDEPENDENT_PERIOD);
const FEE_NOTE = noteOf(cite('34-618', FEE_QUOTE, 'Idaho Code § 34-618(4)'));
const FILE_NOTE = noteOf(cite('34-618', FILED_QUOTE, 'Idaho Code § 34-618(3)'));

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

function runPlanFor(filer: 'party_primary' | 'independent', on: IsoDate): RunPlanTemplate {
  const independent = filer === 'independent';
  const declaration = selectVersion(WINDOW, on);
  return {
    state: STATE,
    validFrom: on < CH_113_FROM ? SERVED_FROM : CH_113_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBLE),
      step('choose_ballot_line', 'partisan', null, [], independent ? INDEPENDENT_LINE : PARTY_LINE),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        independent ? noteOf(INDEPENDENT_PETITION) : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(declaration)),
      step('pay_filing_fee', 'fee', 'closes_on', [], FEE_NOTE),
      step('file_paperwork', 'always', 'closes_on', [], FILE_NOTE),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const ID_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-clerk',
  'sheriff',
  'county-treasurer',
  'county-assessor',
  'county-row-other',
  'district-attorney',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === 'write_in' &&
    (ID_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)
  )
    return countyIntentPlan(on);
  if (
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(ID_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return runPlanFor(filer, on);
}

export const idCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [ID_COUNTY_COMMISSION, ID_COUNTY_OFFICER],
  trackSets: [ID_COUNTY_PARTISAN],
  runPlanOfficeTypes: ID_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }, holidays) => certificationDate(contest, holidays),
  runPlan,
};
