// Mississippi's municipal family part (D-950): the regular municipal elections of every city, town
// and village. A general municipal election is held on the first Tuesday after the first Monday of
// June in 1985 and every four years after it (Miss. Code Ann. 23-15-173(1)); each party's nominees
// are chosen at a municipal primary and, where no candidate has a majority, a second primary
// (23-15-171(1)). Party candidates pay a $10 fee to the municipal clerk at least sixty days before
// the first primary, by 5:00 p.m. (23-15-309(1)); an independent files a petition with the clerk by
// the same hour of the same day (23-15-361(1)). A municipality whose special or private charter
// fixes other times (23-15-171(2), 23-15-173(3)) is a local exception (D-330): the state default is
// given. The state's law texts are read from the Legislature's own prints of each section.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  SUNDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
  weekdayOf,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const BILLS = 'https://billstatus.ls.state.ms.us/documents/';
/** HB 467 (2017), approved 18 April 2017: the election code revision in force from 1 July 2017. */
const HB_467_2017 = `${BILLS}2017/html/HB/0400-0499/HB0467SG.htm`;
/** HB 228 (2017), as passed by the House: Section 23-15-171 as it read before HB 467. */
const HB_228_2017 = `${BILLS}2017/html/HB/0200-0299/HB0228PS.htm`;
/** HB 380 (2017), as introduced: Sections 23-15-309 and 23-15-361 as they read before HB 467. */
const HB_380_2017 = `${BILLS}2017/html/HB/0300-0399/HB0380IN.htm`;
/** HB 431 (2022), as introduced: Section 23-15-171 as HB 467 left it. */
const HB_431_2022 = `${BILLS}2022/html/HB/0400-0499/HB0431IN.htm`;
/** HB 1048 (2021), approved: Section 23-15-309 brought forward as HB 467 left it. */
const HB_1048_2021 = `${BILLS}2021/html/HB/1000-1099/HB1048SG.htm`;
/** The Secretary of State's 2025 Municipal Election Handbook. */
const MUNICIPAL_HANDBOOK =
  'https://sos.ms.gov/content/documents/Elections/Municipal%20Election%20Handbook.revised%201.12.2025.pdf';

/** The regular municipal elections: primary, second primary and general (23-15-171, 23-15-173). */
export const MS_MUNI_REGULAR = 'ms_muni_regular';
/** A party candidate's fee and statement, or an independent's petition, filed with the clerk. */
export const MS_MUNI_PARTISAN = 'ms_muni_partisan';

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
 * The day from which a quoted sentence is cited when the session law that enacted it was not read:
 * the first day of 2017, the first year whose official calendar the fixtures reproduce.
 */
const IN_FORCE_2017 = '2017-01-01';
/** The last day before HB 467 (2017) took effect. */
const BEFORE_HB_467 = '2017-06-30';
/** HB 467 (2017), Section 266: in force from and after 1 July 2017. */
const HB_467_IN_FORCE = '2017-07-01';

// ---------------------------------------------------------------------------------------------
// Contests.

/** The first general municipal election of the cycle the code fixes (23-15-173(1)). */
const FIRST_GENERAL_YEAR = 1985;
const EVERY = 4;
/** The parties whose municipal executive committees hold the primaries the fixtures reproduce. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

const GENERAL = cite(
  'Miss. Code Ann. 23-15-173(1)',
  HB_467_2017,
  '(1) A general municipal election shall be held in each city, town or village on the first Tuesday after the first Monday of June 1985, and every four (4) years thereafter, for the election of all municipal officers elected by the people.',
  IN_FORCE_2017,
);

type PrimaryDays = {
  /** The month and the Tuesday of it on which the first and the second primary fall. */
  readonly month: number;
  readonly first: 1;
  readonly second: 3 | 4;
  readonly primary: Citation;
  readonly secondPrimary: Citation;
};

const PRIMARY_DAYS: readonly Versioned<PrimaryDays>[] = [
  {
    validFrom: IN_FORCE_2017,
    validTo: BEFORE_HB_467,
    rule: {
      month: 5,
      first: 1,
      second: 3,
      primary: cite(
        'Miss. Code Ann. 23-15-171(1)',
        HB_228_2017,
        'municipal primary elections shall be held on the first Tuesday in May preceding the general municipal election and, in the event a second primary shall be necessary,',
        IN_FORCE_2017,
        BEFORE_HB_467,
      ),
      secondPrimary: cite(
        'Miss. Code Ann. 23-15-171(1)',
        HB_228_2017,
        'second primary shall be held on the third Tuesday in May preceding',
        IN_FORCE_2017,
        BEFORE_HB_467,
      ),
    },
  },
  {
    validFrom: HB_467_IN_FORCE,
    validTo: null,
    rule: {
      month: 4,
      first: 1,
      second: 4,
      primary: cite(
        'Miss. Code Ann. 23-15-171(1)',
        HB_431_2022,
        'Municipal primary elections shall be held on the first Tuesday in April preceding the general municipal election',
        HB_467_IN_FORCE,
      ),
      secondPrimary: cite(
        'Miss. Code Ann. 23-15-171(1)',
        HB_431_2022,
        'in the event a second primary shall be necessary, such second primary shall be held on the fourth Tuesday in April preceding such general municipal election.',
        HB_467_IN_FORCE,
      ),
    },
  },
];

function isRegularYear(year: number): boolean {
  return (
    Number.isInteger(year) &&
    year >= FIRST_GENERAL_YEAR &&
    (year - FIRST_GENERAL_YEAR) % EVERY === 0
  );
}

/** The first Tuesday after the first Monday of June (23-15-173(1)). */
export function municipalGeneralDate(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

/** The primary days of the version in force on the year's general election, or null before any. */
function primaryDaysOf(year: number): PrimaryDays | null {
  const general = municipalGeneralDate(year);
  if (general < IN_FORCE_2017) {
    return null;
  }
  return selectVersion(PRIMARY_DAYS, general);
}

/** The first municipal primary of a regular year, or null when no cited text is in force. */
export function municipalPrimaryDate(year: number): IsoDate | null {
  const days = primaryDaysOf(year);
  return days === null ? null : nthWeekdayOfMonth(year, days.month, TUESDAY, days.first);
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  if (input.office.schedule !== MS_MUNI_REGULAR) {
    throw new RangeError(`ms municipal: unknown schedule ${input.office.schedule}`);
  }
  const { year } = input;
  const days = isRegularYear(year) ? primaryDaysOf(year) : null;
  if (days === null) {
    return [];
  }
  const primary = nthWeekdayOfMonth(year, days.month, TUESDAY, days.first);
  const second = nthWeekdayOfMonth(year, days.month, TUESDAY, days.second);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: days.primary,
      electsOutright: false,
    })),
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: second,
      kind: 'primary_runoff',
      party,
      dateCitation: days.secondPrimary,
      electsOutright: false,
    })),
    {
      date: municipalGeneralDate(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL,
      electsOutright: false,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Filing: the party candidate's fee and statement (23-15-309) and the independent's petition
// (23-15-361), both due at the clerk sixty days before the first primary, by 5:00 p.m.

type FilingRule = {
  /** The fee and written statement may be filed on the next business day after a Sunday or holiday. */
  readonly rollsOffSundayOrHoliday: boolean;
  readonly fee: Citation;
  readonly petition: Citation;
  /** Fifty signatures where the electing municipality or district has 1,000 people or more. */
  readonly signaturesLarge: Citation;
  /** Fifteen signatures where it has fewer. */
  readonly signaturesSmall: Citation;
};

const FILING: readonly Versioned<FilingRule>[] = [
  {
    validFrom: IN_FORCE_2017,
    validTo: BEFORE_HB_467,
    rule: {
      rollsOffSundayOrHoliday: false,
      fee: cite(
        'Miss. Code Ann. 23-15-309(1)',
        HB_380_2017,
        'All persons desiring to be candidates for the nomination in the primary elections shall first pay Ten Dollars ($10.00) to the clerk of the municipality, at least sixty (60) days prior to the first primary election, no later than 5:00 p.m. on such deadline day.',
        IN_FORCE_2017,
        BEFORE_HB_467,
      ),
      petition: cite(
        'Miss. Code Ann. 23-15-361(1)',
        HB_380_2017,
        'shall have been requested to be a candidate for any office by a petition filed with the clerk of the municipality no later than 5:00 p.m. on the same date by which candidates for nomination in the municipal primary elections are required to pay the fee provided for in Section 23-15-309,',
        IN_FORCE_2017,
        BEFORE_HB_467,
      ),
      signaturesLarge: cite(
        'Miss. Code Ann. 23-15-361(1)(a)',
        HB_380_2017,
        '(a) For an office elected by the qualified electors of a municipality having a population of one thousand (1,000) or more, not less than fifty (50) qualified electors.',
        IN_FORCE_2017,
        BEFORE_HB_467,
      ),
      signaturesSmall: cite(
        'Miss. Code Ann. 23-15-361(1)(b)',
        HB_380_2017,
        '(b) For an office elected by the qualified electors of a municipality having a population of less than one thousand (1,000), not less than fifteen (15) qualified electors.',
        IN_FORCE_2017,
        BEFORE_HB_467,
      ),
    },
  },
  {
    validFrom: HB_467_IN_FORCE,
    validTo: null,
    rule: {
      rollsOffSundayOrHoliday: true,
      fee: cite(
        'Miss. Code Ann. 23-15-309(1)',
        HB_1048_2021,
        'All persons desiring to be candidates for the nomination in the primary elections shall first pay Ten Dollars ($10.00) to the clerk of the municipality, at least sixty (60) days before the first primary election, no later than 5:00 p.m. on such deadline day. If the sixtieth day to file the fee and written statement before an election falls on a Sunday or legal holiday, the fees and written statements submitted on the business day immediately following the Sunday or legal holiday shall be accepted.',
        HB_467_IN_FORCE,
      ),
      petition: cite(
        'Miss. Code Ann. 23-15-361(1)',
        HB_467_2017,
        'by a petition filed with the clerk of the municipality no later than 5:00 p.m. on the same date by which candidates for nomination in the municipal primary elections are required to pay the fee provided for in Section 23-15-309,',
        HB_467_IN_FORCE,
      ),
      signaturesLarge: cite(
        'Miss. Code Ann. 23-15-361(1)(a)',
        HB_467_2017,
        '(a) For an office elected by the qualified electors of a municipality or a municipal district having a population of one thousand (1,000) or more, not less than fifty (50) qualified electors.',
        HB_467_IN_FORCE,
      ),
      signaturesSmall: cite(
        'Miss. Code Ann. 23-15-361(1)(b)',
        HB_467_2017,
        '(b) For an office elected by the qualified electors of a municipality or a municipal district having a population of less than one thousand (1,000), not less than fifteen (15) qualified electors.',
        HB_467_IN_FORCE,
      ),
    },
  },
];

const NO_FEE_INDEPENDENT = cite(
  'Miss. Code Ann. 23-15-361',
  MUNICIPAL_HANDBOOK,
  'There are no qualifying fees owed for independent candidates.',
  IN_FORCE_2017,
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function isHoliday(d: IsoDate, holidays: StateHolidays): boolean {
  return holidays(yearOf(d)).holidays.some((holiday) => holiday.date === d);
}

/** The calendar of `year` with the holidays of the year after it, for a roll across New Year. */
function rollCalendar(holidays: StateHolidays, year: number) {
  const now = holidays(year);
  return { ...now, holidays: [...now.holidays, ...holidays(year + 1).holidays] };
}

/**
 * The sixtieth day before the year's first primary; from 1 July 2017 a Sunday or legal holiday
 * moves it to the next business day (23-15-309(1)). A Saturday does not move it.
 */
export function qualifyingDeadline(year: number, holidays: StateHolidays): IsoDate | null {
  const primary = municipalPrimaryDate(year);
  if (primary === null) {
    return null;
  }
  const sixtieth = daysBefore(primary, 60);
  const rule = selectVersion(FILING, primary);
  if (
    rule.rollsOffSundayOrHoliday &&
    (weekdayOf(sixtieth) === SUNDAY || isHoliday(sixtieth, holidays))
  ) {
    return roll(sixtieth, 'next_business_day', rollCalendar(holidays, yearOf(sixtieth)));
  }
  return sixtieth;
}

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  hour: Citation,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed('17:00', hour),
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/** The mayor is elected by the voters of the whole municipality, whose population sets the count. */
function signatures(office: OfficeRef, rule: FilingRule): Computed<SignatureRule> | null {
  if (office.officeTypeId !== 'mayor' || office.population === null) {
    return null;
  }
  return office.population >= 1000
    ? computed({ kind: 'fixed', count: 50 }, rule.signaturesLarge)
    : computed({ kind: 'fixed', count: 15 }, rule.signaturesSmall);
}

function partyTrack(contest: ContestRef, holidays: StateHolidays): TrackOut | null {
  const deadline = qualifyingDeadline(yearOf(contest.date), holidays);
  if (deadline === null) {
    return null;
  }
  const rule = selectVersion(FILING, contest.date);
  return {
    ...track('party_primary', computed(deadline, rule.fee), rule.fee),
    fee: computed({ kind: 'fixed', cents: 1000 }, rule.fee),
    signatures: computed({ kind: 'none' }, rule.fee),
    whereToFile: computed('the clerk of the municipality', rule.fee),
  };
}

function independentTrack(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut | null {
  const deadline = qualifyingDeadline(yearOf(contest.date), holidays);
  if (deadline === null) {
    return null;
  }
  const rule = selectVersion(FILING, contest.date);
  const due = computed(deadline, rule.petition);
  return {
    ...track('independent', due, rule.petition),
    petitionDue: due,
    fee: computed({ kind: 'none' }, NO_FEE_INDEPENDENT),
    signatures: signatures(office, rule),
    whereToFile: computed('the clerk of the municipality', rule.petition),
  };
}

/**
 * The party candidate files for the first primary; the independent's petition puts the name on the
 * general election ballot. A second primary takes no papers. Write-in votes count only for a
 * substitute after a candidate's death or withdrawal (23-15-365(1)), so no write-in track is given.
 */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (input.office.trackSet !== MS_MUNI_PARTISAN) {
    throw new RangeError(`ms municipal: unknown track set ${input.office.trackSet}`);
  }
  const { contest } = input;
  const out =
    contest.kind === 'primary'
      ? partyTrack(contest, holidays)
      : contest.kind === 'general'
        ? independentTrack(input.office, contest, holidays)
        : null;
  return out === null ? [] : [out];
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with the fee's payee.

const FEE_TO_CLERK: NonNullable<RunPlanTemplateStep['note']> = {
  quote:
    'All persons desiring to be candidates for the nomination in the primary elections shall first pay Ten Dollars ($10.00) to the clerk of the municipality, at least sixty (60) days before the first primary election, no later than 5:00 p.m. on such deadline day.',
  sourceUrl: HB_1048_2021,
  ruleCitation: 'Miss. Code Ann. 23-15-309(1)',
};

/** The office types whose run plan this part answers. */
export const MS_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council'] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent'];

function runPlanTemplate(): RunPlanTemplate {
  return {
    state: 'MS',
    validFrom: HB_467_IN_FORCE,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: step.id === 'pay_filing_fee' ? FEE_TO_CLERK : null,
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
    !(MS_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < HB_467_IN_FORCE
  ) {
    return null;
  }
  return runPlanTemplate();
}

const MUNICIPAL_CANVASS = cite(
  'Miss. Code Ann. §§ 23-15-611, 23-15-601, 23-15-603',
  `${BILLS}2025/html/HB/0300-0399/HB0351IN.htm`,
  'The municipal election commissioners shall canvass the returns and transmit their certified statement within ten days after the election (by law, not later than day 10).',
  IN_FORCE_2017,
);

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (
    contest.kind !== 'general' &&
    contest.kind !== 'primary' &&
    contest.kind !== 'primary_runoff'
  ) {
    return null;
  }
  return computed(addDays(contest.date, 10), MUNICIPAL_CANVASS);
}

/** Mississippi's municipal family: the regular municipal elections and their qualifying papers. */
export const msMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [MS_MUNI_REGULAR],
  trackSets: [MS_MUNI_PARTISAN],
  runPlanOfficeTypes: [...MS_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan,
};
