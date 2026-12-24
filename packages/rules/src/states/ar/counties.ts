// Arkansas's counties family part (D-950, D-951): the contests, filing tracks and run plans of the
// county and township offices the fragment writes. County and township officers are nominated in
// the party primaries: the preferential primary, the general primary four weeks later as its runoff,
// then the general election and the county runoff four weeks after it (D-322). Which even years an
// office is elected in follows from its template's stagger groups (PIPE-expand step 8). Party and
// independent candidates file in the party filing period; a date that falls on a Saturday, Sunday
// or legal holiday moves to the next business day (D-330). The party sets its own filing fee, and
// the quorum court sets county pay within statutory ranges that no government host serves, so the
// template's `county_pay` is local and this part gives no `countyPay` (D-317). The prosecuting
// attorneys, one for each judicial district's county union, are elected on the nonpartisan ballot:
// the nonpartisan general election on the preferential primary's day, which a majority wins, and
// the nonpartisan runoff at the November general election (D-329).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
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
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const AR_COUNTY_PARTISAN = 'ar_county_partisan';
export const AR_COUNTY_PROSECUTOR = 'ar_county_prosecutor';
/**
 * A county office elected for four years whose seat is a placeholder (no stagger group to give its
 * years): elected in the years of the four-year cycle that began at the 2018 general election
 * (Amendment 95, sec. 8(c)), on the partisan county dates.
 */
export const AR_COUNTY_QUADRENNIAL = 'ar_county_quadrennial';
/** The first general election of the county officers' four-year terms (Amendment 95, sec. 8(c)). */
const FIRST_FOUR_YEAR_ELECTION = 2018;
const FOUR_YEAR_CYCLE = 4;

const STATE = 'AR';

// The session laws as the General Assembly publishes them, and the election authorities' own
// handbooks and calendars that state the rules and name their sections.
const ACT_405_2025 =
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2FACT405.pdf';
const ACT_462_2023 =
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2023R%2FPublic%2FACT462.pdf';
const ACT_991_2025 =
  'https://arkleg.state.ar.us/Home/FTPDocument?path=%2FACTS%2F2025R%2FPublic%2FACT991.pdf';
const HANDBOOK_2022 =
  'https://www.sos.arkansas.gov/uploads/2022_Running_for_Public_Office_11-16-21.pdf';
const HANDBOOK_2026 =
  'https://sbec.arkansas.gov/wp-content/uploads/2025-Running-for-Public-Office-8-13-25-FINAL-small.pdf';
const CALENDAR_2026 =
  'https://www.sos.arkansas.gov/uploads/elections/2026_Election_Calendar_Rev._7-2026_.pdf';

/**
 * The first year the part serves: the earliest published calendar its fixtures reproduce. The
 * cycles of 2022 and 2024 are served by the law in force for them, every cycle from 2026 by Act 405
 * of 2025.
 */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';
/** Act 462 of 2023 governs the 2024 cycle's filing period; Act 405 of 2025 every cycle from 2026. */
const ACT_462_FROM: IsoDate = '2024-01-01';
const ACT_405_FROM: IsoDate = '2026-01-01';
const ACT_405_FROM_YEAR = 2026;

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

// The primary dates: before Act 405 of 2025, a governor's year held the general primary on the third
// Tuesday in June and the preferential primary four weeks before it, and a president's year held
// the preferential primary in March; from 2026 every year holds it in March.
const GOVERNOR_YEAR_GENERAL_PRIMARY = cite(
  'Ark. Code § 7-7-203(a)(1), before Act 405 of 2025',
  ACT_405_2025,
  '(1) For years in which the office of Governor will appear on the ballot at the general election, on the third Tuesday in June preceding the general election; and',
  SERVED_FROM,
  '2025-12-31',
);
const GOVERNOR_YEAR_PREFERENTIAL_PRIMARY = cite(
  'Ark. Code § 7-7-203(b)(1), before Act 405 of 2025',
  ACT_405_2025,
  '(1) For years in which the office of Governor will appear on the ballot at the general election, on the Tuesday four (4) weeks before the general primary election; and',
  SERVED_FROM,
  '2025-12-31',
);
const PRESIDENT_YEAR_PREFERENTIAL_PRIMARY = cite(
  'Ark. Code § 7-7-203(b)(2), before Act 405 of 2025',
  ACT_405_2025,
  '(2) For years in which the office of President of the United States will appear on the ballot at the general election, on the first Tuesday after the first Monday in March.',
  SERVED_FROM,
  '2025-12-31',
);
const PRESIDENT_YEAR_GENERAL_PRIMARY = cite(
  'Ark. Code § 7-7-203(a)(2), before Act 405 of 2025',
  ACT_405_2025,
  '(2) For years in which the office of President of the United States will appear on the ballot at the general election, on the Tuesday four (4) weeks following the preferential primary election.',
  SERVED_FROM,
  '2025-12-31',
);
const PREFERENTIAL_PRIMARY = cite(
  'Ark. Code § 7-7-203(b), as amended by Act 405 of 2025',
  ACT_405_2025,
  'on the first Tuesday after the first Monday in March',
  ACT_405_FROM,
);
const GENERAL_PRIMARY = cite(
  'Ark. Code § 7-7-203(a), as amended by Act 405 of 2025',
  ACT_405_2025,
  'on the Tuesday four (4) weeks following the preferential primary election',
  ACT_405_FROM,
);
const GENERAL_ELECTION = cite(
  'Ark. Code § 7-5-102',
  CALENDAR_2026,
  'NOVEMBER 3, 2026 General Election Ark. Code § 7-5-102',
  SERVED_FROM,
);
const COUNTY_RUNOFF = cite(
  'Ark. Code § 7-5-106(a)(1)',
  ACT_991_2025,
  'there shall be a runoff general election held in that county or municipality four (4) weeks following the date of the general election',
  SERVED_FROM,
);
/** Four weeks: the general primary after the preferential primary, the runoff after the general. */
const FOUR_WEEKS = 28;

// The party filing period (§ 7-7-203(c)(1)): a week before March 1 in a governor's year before
// Act 462 of 2023; from the first Monday in November of the year before to the eighth day after it
// in a president's year under Act 462 and in every year under Act 405.
const FILING_2022 = cite(
  'Ark. Code § 7-7-203(c)(1)(A), before Act 462 of 2023',
  HANDBOOK_2022,
  'The filing period for a political party candidate to be on the ballot in the May 24, 2022 Preferential Primary Election begins at noon on February 22, 2022 and ends at noon on March 1, 2022.',
  SERVED_FROM,
  '2022-12-31',
);
const FILING_ACT_462 = cite(
  'Ark. Code § 7-7-203(c)(1)(B), as amended by Act 462 of 2023',
  ACT_462_2023,
  'beginning at 12:00 noon on the first Monday in November preceding the general primary election and ending at 12:00 noon on the seventh eighth day thereafter.',
  ACT_462_FROM,
  '2025-12-31',
);
const FILING_ACT_405 = cite(
  'Ark. Code § 7-7-203(c)(1), as amended by Act 405 of 2025',
  ACT_405_2025,
  'beginning at 12:00 noon on the first Monday in November preceding the general primary election and ending at 12:00 noon on the eighth day thereafter.',
  ACT_405_FROM,
);
/** The period ends at noon on the eighth day after the first Monday in November. */
const EIGHTH_DAY = 8;
/** In a governor's year before Act 462, the period opened one week before March 1. */
const ONE_WEEK = 7;
const PARTY_FEE = cite(
  'Ark. Code § 7-7-301(a)',
  HANDBOOK_2026,
  'Must pay the party filing fee, if any, and file the party pledge, if any, with the secretary of the county committee of the political party during regular office hours during the party filing period. The filing fee is set by the county committee and authorized by the state executive committee.',
  SERVED_FROM,
);
const PARTY_WHERE = cite(
  'Ark. Code §§ 7-7-203, 7-7-301',
  HANDBOOK_2026,
  'Must file the party certificate and political practices pledge with the county clerk during regular office hours during the party filing period.',
  SERVED_FROM,
);
const PARTY_CERTIFICATE = cite(
  'Ark. Code § 7-7-301',
  HANDBOOK_2026,
  'Must obtain a party certificate from the secretary or chair of the county committee of the political party.',
  SERVED_FROM,
);

const INDEPENDENT_NOTICE = cite(
  'Ark. Code § 7-7-103(a)(1)',
  HANDBOOK_2026,
  'During the party filing period, must file a political practices pledge, an affidavit of eligibility, a signature collection affidavit and a notice of candidacy identifying the elective office sought, position number, if any, and stating the name and title proposed for the ballot',
  SERVED_FROM,
);
const PETITION_DUE = cite(
  'Ark. Code § 7-7-103(b)(1)(A)',
  CALENDAR_2026,
  'May 1, 2026 – Friday DEADLINE FOR INDEPENDENT CANDIDATES TO FILE PETITIONS. 12:00 Noon – Deadline for independent candidates to file petitions and signature collection affidavits for federal, state, county, township, or district offices with the Secretary of State or county clerk.',
  SERVED_FROM,
);
const PETITION_CIRCULATION = cite(
  'Ark. Code § 7-7-103(b)(3)(B)',
  HANDBOOK_2026,
  'A petition may be circulated no earlier than 90 days before the deadline for filing petitions',
  SERVED_FROM,
);
const PETITION_WHERE = cite(
  'Ark. Code § 7-7-103',
  HANDBOOK_2026,
  'The petition and other required documents must be filed with the county clerk',
  SERVED_FROM,
);
/** The petition is due on May 1 of the election year (§ 7-7-103(b)(1)(A)). */
const PETITION_MONTH_DAY = '-05-01';
const PETITION_CIRCULATION_DAYS = 90;

/** The political parties whose county primaries the published calendars and handbooks show. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

// The prosecuting attorneys' nonpartisan election (§§ 7-10-102, 7-10-103): its general on the
// preferential primary's day and its runoff at the November general election; candidates pay the
// fee in the party filing period, from 3:00 p.m. on its first day to 3:00 p.m. on its last, or file
// a petition with the Secretary of State from noon 53 days to noon 46 days before its first day,
// circulated from 60 days before that deadline.
const NONPARTISAN_GENERAL = cite(
  'Ark. Code § 7-10-102(b)(1)',
  CALENDAR_2026,
  'Nonpartisan General Election Ark. Code § 7-10-102(b)(1)',
  SERVED_FROM,
);
const NONPARTISAN_RUNOFF = cite(
  'Ark. Code § 7-10-102(c)(2)',
  CALENDAR_2026,
  'Nonpartisan Runoff Election Ark. Code § 7-10-102(c)(2)',
  SERVED_FROM,
);
const NONPARTISAN_FEE_PERIOD = cite(
  'Ark. Code § 7-10-103(b)(2)(B)',
  HANDBOOK_2026,
  'Must file a political practices pledge and pay the filing fee during the period beginning at 3:00 p.m. on the first day of the party filing period and ending at 3:00 p.m. on the last day of the party filing period.',
  SERVED_FROM,
);
const NONPARTISAN_PETITION_WINDOW = cite(
  'Ark. Code § 7-10-103(c)(1)(A)(i)',
  HANDBOOK_2026,
  'A political practices pledge and the petition must be filed no earlier than noon 53 days before the first day of the party filing period under §7-7-203 and ending at noon 46 days before the first day of the party filing period.',
  SERVED_FROM,
);
const NONPARTISAN_CIRCULATION = cite(
  'Ark. Code § 7-10-103',
  HANDBOOK_2026,
  'The petition may not be circulated earlier than 60 days before the petition filing deadline.',
  SERVED_FROM,
);
const NONPARTISAN_WHERE = cite(
  'Ark. Code §§ 7-6-102, 7-10-103',
  HANDBOOK_2026,
  'Justice of the Supreme Court, Judge of the Court of Appeals, circuit judge, district judge, and prosecuting attorney file with the Secretary of State.',
  SERVED_FROM,
);
const NONPARTISAN_PETITION_CHOICE = cite(
  'Ark. Code § 7-10-103(c)(1)(A)(i)',
  CALENDAR_2026,
  '12:00 Noon – Deadline for nonpartisan prosecutor and judicial candidates to file petitions for ballot access in the Nonpartisan Election without paying a filing fee.',
  SERVED_FROM,
);
/** The petition is due at noon 46 days before the party filing period's first day. */
const PETITION_DUE_DAYS_BEFORE_FILING = 46;
/** It may be circulated from 60 days before that deadline. */
const NONPARTISAN_CIRCULATION_DAYS = 60;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ar counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  const known =
    id === AR_COUNTY_PARTISAN ||
    id === AR_COUNTY_PROSECUTOR ||
    (kind === 'schedule' && id === AR_COUNTY_QUADRENNIAL);
  if (!known) {
    throw new RangeError(`ar counties: unknown ${kind} ${id}`);
  }
}

type Primaries = {
  readonly preferential: IsoDate;
  readonly general: IsoDate;
  readonly preferentialCitation: Citation;
  readonly generalCitation: Citation;
};

/** The preferential and general primaries of an even year, by the law in force for it. */
function primaries(year: number): Primaries {
  if (year === 2022) {
    const general = nthWeekdayOfMonth(year, 6, TUESDAY, 3);
    return {
      preferential: daysBefore(general, FOUR_WEEKS),
      general,
      preferentialCitation: GOVERNOR_YEAR_PREFERENTIAL_PRIMARY,
      generalCitation: GOVERNOR_YEAR_GENERAL_PRIMARY,
    };
  }
  const preferential = addDays(nthWeekdayOfMonth(year, 3, MONDAY, 1), 1);
  return {
    preferential,
    general: addDays(preferential, FOUR_WEEKS),
    preferentialCitation:
      year < ACT_405_FROM_YEAR ? PRESIDENT_YEAR_PREFERENTIAL_PRIMARY : PREFERENTIAL_PRIMARY,
    generalCitation: year < ACT_405_FROM_YEAR ? PRESIDENT_YEAR_GENERAL_PRIMARY : GENERAL_PRIMARY,
  };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertKnown(office.schedule, 'schedule');
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (
    office.schedule === AR_COUNTY_QUADRENNIAL &&
    (year - FIRST_FOUR_YEAR_ELECTION) % FOUR_YEAR_CYCLE !== 0
  ) {
    return [];
  }
  const { preferential, general, preferentialCitation, generalCitation } = primaries(year);
  const november = novemberElectionDay(year);
  if (office.schedule === AR_COUNTY_PROSECUTOR) {
    return [
      {
        date: preferential,
        kind: 'primary',
        party: null,
        dateCitation: NONPARTISAN_GENERAL,
        // The nonpartisan general election elects; the November runoff follows only without a
        // majority (§ 7-10-102).
        electsOutright: true,
      },
      {
        date: november,
        kind: 'general',
        party: null,
        dateCitation: NONPARTISAN_RUNOFF,
        electsOutright: false,
      },
    ];
  }
  const byParty = (date: IsoDate, kind: 'primary' | 'primary_runoff', citation: Citation) =>
    PRIMARY_PARTIES.map((party): ContestOut => ({
      date,
      kind,
      party,
      dateCitation: citation,
      electsOutright: false,
    }));
  return [
    ...byParty(preferential, 'primary', preferentialCitation),
    ...byParty(general, 'primary_runoff', generalCitation),
    {
      date: november,
      kind: 'general',
      party: null,
      dateCitation: GENERAL_ELECTION,
      electsOutright: false,
    },
    {
      date: addDays(november, FOUR_WEEKS),
      kind: 'general_runoff',
      party: null,
      dateCitation: COUNTY_RUNOFF,
      electsOutright: false,
    },
  ];
}

type FilingPeriod = {
  readonly opensOn: IsoDate;
  readonly closesOn: IsoDate;
  readonly citation: Citation;
};

/** The party filing period for the primaries of `year`, its end moved off a non-business day. */
function filingPeriod(year: number, holidays: StateHolidays): FilingPeriod {
  if (year === 2022) {
    const march1 = `${String(year)}-03-01`;
    return {
      opensOn: daysBefore(march1, ONE_WEEK),
      closesOn: roll(march1, 'next_business_day', holidays(year)),
      citation: FILING_2022,
    };
  }
  const opensOn = nthWeekdayOfMonth(year - 1, 11, MONDAY, 1);
  return {
    opensOn,
    closesOn: roll(addDays(opensOn, EIGHTH_DAY), 'next_business_day', holidays(year - 1)),
    citation: year < ACT_405_FROM_YEAR ? FILING_ACT_462 : FILING_ACT_405,
  };
}

const PROSECUTOR_FEE: Citation = {
  citation:
    'Ark. Code § 7-10-103(b); State Board of Election Commissioners Rules for Nonpartisan Office Filing Fees § 105',
  sourceUrl: HANDBOOK_2026,
  quote:
    'FILING FEE SCHEDULE FOR NONPARTISAN OFFICE Year 2025 Fee* Nonpartisan Office Annual Salary Fiscal Year 2024-2025 (Percentage of Salary) 3% ... Prosecuting Attorney Division A $194,268.97 $5,830 Prosecuting Attorney Division B $165,128.62 $4,960',
  validFrom: '2022-01-01',
  validTo: null,
};

const NO_TRACK_FIELDS = {
  petitionOpens: null,
  petitionDue: null,
  alternatives: [],
  withdrawalDeadline: null,
} as const;

/** The party candidate files the party certificate and pledge with the county clerk (§ 7-7-203). */
function partyPrimaryTrack(period: FilingPeriod): TrackOut {
  return {
    ...NO_TRACK_FIELDS,
    track: 'party_primary',
    opensOn: computed(period.opensOn, period.citation),
    closesOn: computed(period.closesOn, period.citation),
    closesTime: computed('12:00', period.citation),
    // The county committee sets the fee (§ 7-7-301(a)): no amount is given.
    fee: null,
    signatures: computed({ kind: 'none' }, PARTY_WHERE),
    whereToFile: computed(
      'The county clerk, with the party certificate the county committee of the political party issues',
      PARTY_WHERE,
    ),
  };
}

/**
 * The independent candidate's notice of candidacy in the party filing period (§ 7-7-103(a)(1)) and
 * petition by noon on May 1, circulated from 90 days before it (§ 7-7-103(b)). The signature rule
 * (3 percent of the votes for Governor, at most 2,000) has a cap no signature kind holds, so it is
 * not given.
 */
function independentTrack(year: number, period: FilingPeriod, holidays: StateHolidays): TrackOut {
  const statutoryDue = `${String(year)}${PETITION_MONTH_DAY}`;
  return {
    track: 'independent',
    opensOn: computed(period.opensOn, INDEPENDENT_NOTICE),
    closesOn: computed(period.closesOn, period.citation),
    closesTime: computed('12:00', period.citation),
    petitionOpens: computed(
      daysBefore(statutoryDue, PETITION_CIRCULATION_DAYS),
      PETITION_CIRCULATION,
    ),
    petitionDue: computed(roll(statutoryDue, 'next_business_day', holidays(year)), PETITION_DUE),
    fee: computed({ kind: 'none' }, INDEPENDENT_NOTICE),
    // Ark. Code § 7-7-103(b): 3% of qualified electors based on last gubernatorial vote (capped at 2,000).
    signatures: computed(
      { kind: 'percent_of_votes', percent: 3, base: 'last_governor' },
      PETITION_DUE,
    ),
    alternatives: [],
    whereToFile: computed('The county clerk', PETITION_WHERE),
    withdrawalDeadline: null,
  };
}

/**
 * The prosecuting attorney's filing (§ 7-10-103): the fee and pledge in the party filing period, from
 * 3:00 p.m. on its first day to 3:00 p.m. on its last, with the Secretary of State; or a petition in
 * place of the fee, due at noon 46 days before the period's first day and circulated from 60 days
 * before that. The fee is a share of the salary of the district's division, which no source read
 * names per district, and the signature rule (3 percent of the district's votes for Governor, at most
 * 2,000) has a cap no signature kind holds, so neither is given.
 */
function nonpartisanTrack(period: FilingPeriod, holidays: StateHolidays): TrackOut {
  const statutoryDue = daysBefore(period.opensOn, PETITION_DUE_DAYS_BEFORE_FILING);
  const dueYear = Number(statutoryDue.slice(0, 4));
  const petitionDue = roll(statutoryDue, 'next_business_day', holidays(dueYear));
  return {
    track: 'nonpartisan',
    opensOn: computed(period.opensOn, NONPARTISAN_FEE_PERIOD),
    closesOn: computed(period.closesOn, NONPARTISAN_FEE_PERIOD),
    closesTime: computed('15:00', NONPARTISAN_FEE_PERIOD),
    petitionOpens: computed(
      daysBefore(statutoryDue, NONPARTISAN_CIRCULATION_DAYS),
      NONPARTISAN_CIRCULATION,
    ),
    petitionDue: computed(petitionDue, NONPARTISAN_PETITION_WINDOW),
    fee: computed({ kind: 'percent_of_annual_pay', percent: 3 }, PROSECUTOR_FEE),
    signatures: computed({ kind: 'none' }, NONPARTISAN_FEE_PERIOD),
    alternatives: [],
    whereToFile: computed('The Secretary of State', NONPARTISAN_WHERE),
    withdrawalDeadline: null,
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
  if (office.trackSet === AR_COUNTY_PROSECUTOR) {
    // The November runoff takes no filing.
    return contest.kind === 'primary'
      ? [nonpartisanTrack(filingPeriod(year, holidays), holidays)]
      : [];
  }
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(filingPeriod(year, holidays))];
  }
  if (contest.kind === 'general') {
    return [independentTrack(year, filingPeriod(year, holidays), holidays)];
  }
  // A runoff takes no filing.
  return [];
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

function runPlanFor(filer: 'party_primary' | 'independent' | 'nonpartisan'): RunPlanTemplate {
  const party = filer === 'party_primary';
  const nonpartisan = filer === 'nonpartisan';
  const feeNote = party ? note(PARTY_FEE) : nonpartisan ? note(NONPARTISAN_FEE_PERIOD) : null;
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], party ? note(PARTY_CERTIFICATE) : null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        nonpartisan ? note(NONPARTISAN_PETITION_CHOICE) : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], feeNote),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        nonpartisan ? note(NONPARTISAN_WHERE) : null,
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The partisan office types: party and independent filers. */
export const AR_COUNTY_PARTISAN_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'county-clerk',
  'county-assessor',
  'county-treasurer',
  'county-row-other',
] as const;

/** The office types whose run plan this part answers: every type the fragment writes. */
export const AR_COUNTY_RUN_PLAN_TYPES = [...AR_COUNTY_PARTISAN_TYPES, 'district-attorney'] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < SERVED_FROM) {
    return null;
  }
  if (officeTypeId === 'district-attorney') {
    return filer === 'nonpartisan' ? runPlanFor(filer) : null;
  }
  if (
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(AR_COUNTY_PARTISAN_TYPES as readonly string[]).includes(officeTypeId)
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const arCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [AR_COUNTY_PARTISAN, AR_COUNTY_PROSECUTOR, AR_COUNTY_QUADRENNIAL],
  trackSets: [AR_COUNTY_PARTISAN, AR_COUNTY_PROSECUTOR],
  runPlanOfficeTypes: AR_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // No canvass or certification section has been read, so no date is computed (D-322).
  certificationDate: () => null,
  runPlan,
};
