// Indiana's statewide family part (PIPE-rules-api; D-950, D-951): the Governor, the officers the
// parties' state conventions nominate (the Lieutenant Governor, the Attorney General, the Secretary
// of State, the State Comptroller and the Treasurer of State), the General Assembly and the federal
// offices. The primary and general elections (IC 3-10-1-3, IC 3-10-2-1), the declaration of
// candidacy of IC 3-8-2-4 with the Governor's and the United States Senator's petition of IC 3-8-2-8,
// the convention nominations of IC 3-8-4-2, the independent and minor party petition of IC 3-8-6,
// the write-in declaration of IC 3-8-2-2.5, the noon hour of IC 3-5-4-1, the next-open-day rule of
// IC 3-5-4-1.5 and the run plans. The Indiana Code's own pages answer an automated reader with an
// empty page, so every rule is cited to the Indiana Election Division's publication that states it
// and names the section (its candidate guide, administrators manual or election calendar). The
// holidays are those of `holidays.ts`, which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { inCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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

const STATE = 'IN';
const FILES = 'https://www.in.gov/sos/elections/files/';
const MANUAL_2026 = `${FILES}2026-Election-Administrators-Manual.FINAL.pdf`;
const GUIDE_2022 = `${FILES}2022-Candidate-Guide.FINAL.pdf`;
const GUIDE_2024 = `${FILES}2024-Candidate-Guide.FINAL.pdf`;
const GUIDE_2026 = 'https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1';
const CALENDAR_2022 = `${FILES}2022-Election-Calendar-Election-Administrators-Edition.FINAL.pdf`;
const CALENDAR_2024 = `${FILES}2024-Election-Calendar-Election-Administrators-Edition.FINAL.pdf`;
const CALENDAR_2026 = `${FILES}2026-Election-Calendar-Election-Administrators-Edition-Revised-March-2026.pdf`;

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The offices nominated at the primary: the Governor, the General Assembly, the members of Congress. */
export const IN_PRIMARY = 'in_primary';
/** The offices a party's state convention nominates (IC 3-8-4-2): the general only. */
export const IN_CONVENTION = 'in_convention';

/** A party candidate's declaration for the primary, the independent petition, the write-in. */
export const IN_PARTISAN = 'in_partisan';
/** A convention nominee files nothing for the nomination: the independent petition and the write-in. */
export const IN_CONVENTION_OFFICE = 'in_convention_office';

const OWN_SCHEDULES: readonly string[] = [IN_PRIMARY, IN_CONVENTION];

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The first day of the earliest election year the part serves under the quoted texts. */
const TEXT_FROM: IsoDate = '2022-01-01';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = TEXT_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;
const dayIn = (year: number, monthDay: string): IsoDate => `${String(year)}-${monthDay}`;

// ---------------------------------------------------------------------------------------------
// The Election Division's calendars. Each edition is cited for the election years it serves; the
// 2026 edition stands for every later year until a newer one is read.

type Edition = { readonly url: string; readonly from: IsoDate; readonly to: IsoDate | null };

const EDITIONS: readonly Edition[] = [
  { url: CALENDAR_2022, from: '2022-01-01', to: '2023-12-31' },
  { url: CALENDAR_2024, from: '2024-01-01', to: '2025-12-31' },
  { url: CALENDAR_2026, from: '2026-01-01', to: null },
];

function editionFor(date: IsoDate): Edition {
  const found = EDITIONS.find((e) => e.from <= date && (e.to === null || date <= e.to));
  if (found === undefined) {
    throw new RangeError(`${STATE}: no election calendar serves ${date}`);
  }
  return found;
}

/** A calendar entry, cited from the edition that serves `date`. */
function calendarCite(date: IsoDate, citation: string, quote: (year: number) => string): Citation {
  const edition = editionFor(date);
  return cite(citation, edition.url, quote(yearOf(edition.from)), edition.from, edition.to);
}

// ---------------------------------------------------------------------------------------------
// Election days.

const PRIMARY_DAY = cite(
  'IC 3-10-1-3',
  MANUAL_2026,
  'In Indiana, the primary election is held on the first Tuesday after the first Monday in May. (IC 3-10-1-3)',
);
const GENERAL_DAY = cite(
  'IC 3-10-2-1',
  MANUAL_2026,
  'Federal law requires the general election to be held on the first Tuesday after the first Monday in November in even-numbered years;',
);

/** The first Tuesday after the first Monday in May (IC 3-10-1-3). */
export function inPrimaryDay(year: number): IsoDate {
  return firstWeekdayAfter(firstWeekdayAfter(dayIn(year, '04-30'), MONDAY), TUESDAY);
}

/**
 * The two major parties hold the primary: "The Democratic and Republican parties are the two major
 * political parties in Indiana." (the 2026 administrators manual, IC 3-5-2.1-62).
 */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function partyPrimaries(year: number): readonly ContestOut[] {
  return PRIMARY_PARTIES.map((party) => ({
    date: inPrimaryDay(year),
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: false,
  }));
}

function general(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

/**
 * The Governor's years: 2024 and each four years (the 2024 calendar's offices on the ballot). The
 * office's stagger in the template says the same.
 */
const GOVERNOR_FIRST_YEAR = 2024;

/**
 * The Senate's groups as the template's district groups name them: the 25 districts elected in
 * 2022 (A) and the 25 elected in 2024 (B), each "four-year terms" (the Election Division's office
 * descriptions; the districts from its 2022 and 2024 general election results).
 */
const SENATE_GROUP_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['A', 2022],
  ['B', 2024],
]);

/**
 * The convention officers' years by template key: the Lieutenant Governor and the Attorney General
 * with the Governor (the 2024 calendar: "The major political parties will nominate candidates for
 * Lieutenant Governor and Attorney General at their respective state conventions."); the Secretary,
 * the Comptroller and the Treasurer in 2022 and 2026 (Ind. Const. art. 6, sec. 1: "for four years").
 */
const CONVENTION_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['lieutenant-governor', 2024],
  ['attorney-general', 2024],
  ['secretary-of-state', 2026],
  ['state-comptroller', 2026],
  ['treasurer-of-state', 2026],
]);

/** Whether a primary-nominated office is elected in `year`; an office the table misses, every even year. */
function primaryOfficeYear(office: OfficeRef, year: number): boolean {
  if (!isEven(year)) {
    return false;
  }
  if (office.officeTypeId === 'governor') {
    return mod(year - GOVERNOR_FIRST_YEAR, 4) === 0;
  }
  if (office.officeTypeId === 'state-senate' && office.staggerGroup !== null) {
    const first = SENATE_GROUP_FIRST_YEAR.get(office.staggerGroup);
    return first !== undefined && mod(year - first, 4) === 0;
  }
  // The House, the members of Congress, and a Senate office with no group: the office's stagger
  // keeps its own years (PIPE-expand step 8).
  return true;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case IN_PRIMARY:
      return primaryOfficeYear(office, year) ? [...partyPrimaries(year), general(year)] : [];
    case IN_CONVENTION: {
      // Nominated by the state convention (IC 3-8-4-2): no primary, the general only.
      if (!isEven(year)) {
        return [];
      }
      const first = CONVENTION_FIRST_YEAR.get(office.templateKey);
      return first === undefined || mod(year - first, 4) === 0 ? [general(year)] : [];
    }
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (IC 3-5-4-1, 3-5-4-1.5, 3-8-2-2.5, 3-8-2-4, 3-8-2-8, 3-8-2-10, 3-8-6-3, 3-8-6-10).

const DECLARATION = cite(
  'IC 3-8-2-4; IC 3-8-2-5',
  MANUAL_2026,
  'Current law requires that all candidates affiliated with one of the two major political parties file a declaration of candidacy with the appropriate authority between one hundred eighteen (118) days and noon (prevailing local time), eighty-eight (88) days before the primary election.',
);
const WITH_THE_DIVISION = cite(
  'IC 3-8-2-5',
  MANUAL_2026,
  'Federal, state or legislative office (U.S. Senate or U.S. Representative), state offices, state senator, and state representative Indiana Election Division',
);
const NOON = cite(
  'IC 3-5-4-1',
  CALENDAR_2026,
  'If an election law specifies a final date for a particular filing, but no final hour of that day, the final hour for filing is NOON, prevailing local time (IC 3-5-4-1).',
);
const GOVERNOR_SIGNATURES = cite(
  'IC 3-8-2-8',
  GUIDE_2024,
  'In all, a Democratic or Republican candidate for governor or their representative must file certified petitions signed by at least 4,500 registered voters of the state, including at least 500 registered voters from each of Indiana’s nine (9) congressional districts.',
);
const SENATOR_SIGNATURES = cite(
  'IC 3-8-2-8',
  GUIDE_2022,
  'The declaration of candidacy must be accompanied by a petition of nomination signed by at least 4,500 registered voters of the state, including at least 500 registered voters from each of Indiana’s nine (9) congressional districts.',
);

/** The offices whose party candidate files a petition for primary ballot placement (IC 3-8-2-8). */
const PRIMARY_PETITION_SIGNATURES: ReadonlyMap<string, Citation> = new Map([
  ['governor', GOVERNOR_SIGNATURES],
  ['us-senate', SENATOR_SIGNATURES],
]);

type PetitionDays = {
  readonly opens: Computed<IsoDate>;
  readonly due: Computed<IsoDate>;
};

/**
 * The days a Governor's or a United States Senator's primary petition goes to the county voter
 * registration offices, by election year, as the Election Division's calendars publish them. No
 * text read states their count of days, so a year no calendar has published has none.
 */
const PRIMARY_PETITION_DAYS: ReadonlyMap<number, PetitionDays> = new Map([
  [
    2022,
    {
      opens: computed(
        '2022-01-05',
        cite(
          'IC 3-8-2-10; IC 3-8-2-4',
          CALENDAR_2022,
          'CAN First day a major party candidate for U.S. Senate in the 2022 primary election may file a petition of nomination with a county voter registration office for certification of petition signatures. (IC 3-8-2-10; IC 3-8-2-4)',
          '2022-01-01',
          '2023-12-31',
        ),
      ),
      due: computed(
        '2022-02-01',
        cite(
          'IC 3-8-2-10',
          CALENDAR_2022,
          'CAN DEADLINE, by noon, for a major party candidate for U.S. Senate to file a petition of nomination to be placed on the primary election ballot with a county voter registration office for verification of petition signatures. (IC 3-8-2-10)',
          '2022-01-01',
          '2023-12-31',
        ),
      ),
    },
  ],
  [
    2024,
    {
      opens: computed(
        '2024-01-10',
        cite(
          'IC 3-8-2-10; IC 3-8-3-4; IC 3-8-2-4',
          CALENDAR_2024,
          'CAN First day a major party candidate for President, United States Senator, or Governor in the 2024 primary election may file a petition of nomination with a county voter registration office for verification of petition signatures. (IC 3-8-2-10; IC 3-8-3-4; IC 3-8-2-4)',
          '2024-01-01',
          '2025-12-31',
        ),
      ),
      due: computed(
        '2024-02-06',
        cite(
          'IC 3-8-2-10',
          CALENDAR_2024,
          'CAN DEADLINE, by noon, for a major party candidate for U.S. Senator or Governor to file a petition of nomination with a county voter registration office for verification of petition signatures. (IC 3-8-2-10)',
          '2024-01-01',
          '2025-12-31',
        ),
      ),
    },
  ],
]);

/** The petition of nomination to the county voter registration office, by noon June 30. */
function independentToCounty(date: IsoDate): Citation {
  return calendarCite(
    date,
    'IC 3-8-6-10; IC 3-8-6-12',
    (year) =>
      `CAN DEADLINE, by noon, to file a petition of nomination to place an independent candidate or minor party candidate (other than a Libertarian Party candidate) on the ${String(year)} ballot for election to federal, statewide, state legislative, or a judicial office with the appropriate county voter registration office for verification of the signatures on the petition.`,
  );
}

/** The certified petition to the Election Division, by noon July 15. */
function independentToDivision(date: IsoDate): Citation {
  return calendarCite(
    date,
    'IC 3-8-6-10; IC 3-8-6-12',
    () =>
      'CAN DEADLINE, by noon, for an independent or minor party candidate (other than a Libertarian Party candidate) nominated by petition for a federal, statewide, state legislative, or judicial office to file the petition of nomination with the Indiana Election Division following verification of petition signatures.',
  );
}

function writeInOpens(date: IsoDate): Citation {
  return calendarCite(
    date,
    'IC 3-8-2-2.5; IC 3-8-2-4',
    () =>
      'CAN First day for a person to file a declaration of intent to be a write-in candidate with the Indiana Election Division or a county election board or the Lake, Porter, and Tippecanoe County boards of elections and registration.',
  );
}

/** The write-in declaration's noon, July 3 deadline (the 2026 guide names the statutory day). */
function writeInCloses(date: IsoDate): Citation {
  const edition = editionFor(date);
  if (edition.to === null) {
    return cite(
      'IC 3-8-2-2.5; IC 3-5-4-1.5',
      GUIDE_2026,
      'A write-in candidate must file the CAN-3 and the applicable statement of economic interests not later than noon, July 6, 2026. (This deadline rolls over from the noon, July 3 deadline found in statute due to an observed state holiday.)',
      edition.from,
    );
  }
  return cite(
    'IC 3-8-2-2.5; IC 3-8-2-4; IC 3-8-2-5',
    edition.url,
    'CAN DEADLINE, by noon, for a person to file a declaration of intent to be a write-in candidate for a federal office, state office, state legislative office, or a judicial office with the Indiana Election Division.',
    edition.from,
    edition.to,
  );
}

/**
 * The signatures of an independent or minor party petition for an office elected by the whole
 * state: 2% of the votes cast for Secretary of State at its last election (IC 3-8-6-3), as the
 * candidate guide counts it for the state. The count after the 2026 election is not yet published.
 */
const STATEWIDE_PETITION_COUNT: readonly {
  readonly from: number;
  readonly to: number;
  readonly count: number;
  readonly citation: Citation;
}[] = [
  {
    from: 2022,
    to: 2023,
    count: 44_935,
    citation: cite(
      'IC 3-8-6-3',
      GUIDE_2022,
      'EXAMPLE: A minor party or independent candidate for the office of Secretary of State must obtain signatures of registered voters equal to 2% of the total votes cast for secretary of state in the 2018 general election for the entire state or 44,935.',
      '2022-01-01',
      '2023-12-31',
    ),
  },
  {
    from: 2024,
    to: 2027,
    count: 36_943,
    citation: cite(
      'IC 3-8-6-3',
      GUIDE_2026,
      'EXAMPLE: A minor party or independent candidate for the office of Secretary of State must obtain signatures of registered voters equal to 2% of the total votes cast for secretary of state in the 2022 general election for the entire state or 36,943.',
      '2024-01-01',
      '2027-12-31',
    ),
  },
];

/** The office types elected by the voters of the whole state. */
const ELECTED_STATEWIDE: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'us-senate',
]);

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

/** The holidays of the date's year with the next year's, so a roll across New Year finds both. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  return {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
}

/**
 * A filing due when the office is closed or on a state holiday moves to noon of the next day the
 * office is open (IC 3-5-4-1.5).
 */
function due(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

const DIVISION = 'the Indiana Election Division';
const DECLARATION_WITHDRAWN = cite(
  'IC 3-8-2-20',
  MANUAL_2026,
  'The deadline to withdraw a declaration of candidacy is noon (prevailing local time) eighty-one (81) days before the primary election.',
);
const NO_PRIMARY_PETITION = cite(
  'IC 3-8-2-5',
  GUIDE_2026,
  '(Petitions signed by registered voters are NOT required of Democratic or Republican Party candidates for these offices.)',
);
const PETITION_FIRST_DAY = cite(
  'IC 3-8-6-10',
  CALENDAR_2026,
  'First day a minor party candidate (other than a Libertarian Party candidate) or an independent candidate wishing to be placed on the 2026 general election ballot may file a petition of nomination with a county voter registration office for certification of signatures. (IC 3-8-6-10)',
  '2026-01-01',
);
const PETITION_WITHDRAWN = cite(
  'IC 3-8-6-13.5',
  MANUAL_2026,
  'A candidate may withdraw a petition of nomination not later than noon (prevailing local time), July 15, before the General or Municipal Election.',
  '2023-01-01',
);
const WRITE_IN_WITHDRAWN = cite(
  'IC 3-8-2-2.7(a)',
  MANUAL_2026,
  'A write-in candidate may withdraw not later than noon (prevailing local time), July 15.',
);

/** Indiana does not charge candidate filing fees. */
export const IN_NO_FEE: Citation = {
  citation:
    'South Carolina State Election Commission, Candidate Filing Fees By State (Survey Responses from States) (May 24, 2017)',
  sourceUrl:
    'https://www.scstatehouse.gov/CommitteeInfo/HouseLegislativeOversightCommittee/AgencyWebpages/ElectionCommission/Candidate%20Filing%20Fees%20by%20State%20(Survey%20Responses%20from%20States).pdf',
  quote: 'Indiana None None',
  validFrom: '2017-05-24',
  validTo: null,
};

function blankTrack(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  noon: Citation,
): Omit<TrackOut, 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed('12:00', noon),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, IN_NO_FEE),
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/**
 * The declaration of candidacy (CAN-2) from the 118th day to noon of the 88th day before the
 * primary (IC 3-8-2-4), with the Election Division (IC 3-8-2-5); a Governor or a United States
 * Senator adds the petition of IC 3-8-2-8. The window is a whole number of weeks and days from a
 * Tuesday, so it opens on a Wednesday and closes on a Friday.
 */
function partyPrimary(ctx: FilingContext): TrackOut {
  const primary = inPrimaryDay(yearOf(ctx.contest.date));
  const signatures = PRIMARY_PETITION_SIGNATURES.get(ctx.office.officeTypeId);
  const petition =
    signatures === undefined ? undefined : PRIMARY_PETITION_DAYS.get(yearOf(primary));
  return {
    ...blankTrack('party_primary', computed(daysBefore(primary, 88), DECLARATION), DECLARATION),
    opensOn: computed(daysBefore(primary, 118), DECLARATION),
    petitionOpens: petition?.opens ?? null,
    petitionDue: petition?.due ?? null,
    signatures:
      signatures === undefined
        ? computed<SignatureRule>({ kind: 'none' }, NO_PRIMARY_PETITION)
        : computed<SignatureRule>({ kind: 'fixed', count: 4500 }, signatures),
    whereToFile: computed(DIVISION, WITH_THE_DIVISION),
    withdrawalDeadline: computed(due(daysBefore(primary, 81), ctx.holidays), DECLARATION_WITHDRAWN),
  };
}

function statewidePetitionCount(office: OfficeRef, year: number): Computed<SignatureRule> | null {
  if (!ELECTED_STATEWIDE.has(office.officeTypeId)) {
    // A district's 2% is counted on its own precincts' votes, which no text read gives.
    return null;
  }
  const found = STATEWIDE_PETITION_COUNT.find((c) => c.from <= year && year <= c.to);
  return found === undefined
    ? null
    : computed({ kind: 'fixed', count: found.count }, found.citation);
}

/**
 * The independent or minor party petition of nomination (IC 3-8-6): certified by the county voter
 * registration offices by noon June 30 (the 2024 calendar: "Transferred from Sunday, June 30,
 * 2024"), then filed with the Election Division by noon July 15.
 */
function independent(ctx: FilingContext): TrackOut {
  const year = yearOf(ctx.contest.date);
  const county = due(dayIn(year, '06-30'), ctx.holidays);
  const division = due(dayIn(year, '07-15'), ctx.holidays);
  return {
    ...blankTrack('independent', computed(division, independentToDivision(ctx.contest.date)), NOON),
    petitionOpens:
      ctx.contest.date >= PETITION_FIRST_DAY.validFrom
        ? computed(daysBefore(inPrimaryDay(year), 118), PETITION_FIRST_DAY)
        : null,
    petitionDue: computed(county, independentToCounty(ctx.contest.date)),
    signatures: statewidePetitionCount(ctx.office, year),
    whereToFile: computed(DIVISION, independentToDivision(ctx.contest.date)),
    withdrawalDeadline:
      ctx.contest.date >= PETITION_WITHDRAWN.validFrom
        ? computed(division, PETITION_WITHDRAWN)
        : null,
  };
}

/**
 * The declaration of intent to be a write-in candidate (CAN-3), from the first day of the
 * declaration window to noon July 3 (IC 3-8-2-2.5); no write-in runs in a primary.
 */
function writeIn(ctx: FilingContext): TrackOut {
  const year = yearOf(ctx.contest.date);
  const closes = computed(due(dayIn(year, '07-03'), ctx.holidays), writeInCloses(ctx.contest.date));
  return {
    ...blankTrack('write_in', closes, NOON),
    opensOn: computed(daysBefore(inPrimaryDay(year), 118), writeInOpens(ctx.contest.date)),
    signatures: computed<SignatureRule>({ kind: 'none' }, closes.citation),
    whereToFile: computed(DIVISION, writeInCloses(ctx.contest.date)),
    withdrawalDeadline: computed(due(dayIn(year, '07-15'), ctx.holidays), WRITE_IN_WITHDRAWN),
  };
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  const { office, contest } = ctx;
  const partisan = office.trackSet === IN_PARTISAN;
  if (!partisan && office.trackSet !== IN_CONVENTION_OFFICE) {
    return [];
  }
  assertServed(yearOf(contest.date));
  switch (contest.kind) {
    case 'primary':
      // A convention nominee files no paper for the nomination (IC 3-8-4-2; PIPE-rules-api).
      return partisan ? [partyPrimary(ctx)] : [];
    case 'general':
      return [independent(ctx), writeIn(ctx)];
    // No runoff is held, and special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322). No text read fixes the day the state's results are final, so none is
// given.

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  return inCertification(contest);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614): the seven generic steps in their order, with the
// candidate's statement of organization (IC 3-9-1-5) after the declaration. A convention office
// keeps every generic step; its ballot line's note quotes the convention section, under which the
// party's convention officers, not the candidate, file the certificate of nomination.

/** The office types whose party nominee is chosen at the primary. */
export const IN_PRIMARY_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'state-senate',
  'state-house',
];
/** The office types whose party nominee is chosen by the state convention (IC 3-8-4-2). */
export const IN_CONVENTION_RUN_PLAN_TYPES: readonly string[] = [
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
];
/** The office types of this family whose run plan the part answers. */
export const IN_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  ...IN_PRIMARY_RUN_PLAN_TYPES,
  ...IN_CONVENTION_RUN_PLAN_TYPES,
];

/** The first day of the earliest filing period the quoted texts serve. */
const RUN_PLAN_FROM: IsoDate = '2022-01-01';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
}

const ELIGIBLE = cite(
  'IC 3-8-1-1(b)',
  GUIDE_2026,
  'unless the person is registered to vote in the election district the person seeks to represent not later than the deadline for filing the declaration or petition of candidacy or certificate of nomination.',
);
const COMMITTEE = cite(
  'IC 3-9-1-5',
  CALENDAR_2026,
  'CFA DEADLINE, by noon, for a candidate who filed a declaration of candidacy for the primary election to file a campaign finance statement of organization with the Indiana Election Division, a county election board, or the Lake, Porter, and Tippecanoe County boards of elections and registration (unless the candidate was already required to do so after raising or spending more than $100).',
);
/** The Secretary of State, the State Comptroller and the Treasurer of State (the 2026 guide). */
const CONVENTION_OFFICERS = cite(
  'IC 3-8-4-2',
  GUIDE_2026,
  'Candidates for the office of secretary of state, state comptroller, and treasurer of state from the Democratic or Republican Party will be nominated at their respective state conventions. (IC 3-8-4-2) A person wishing to become a candidate for the nomination to this office from the Democratic or Republican parties should contact their respective party’s state headquarters concerning requirements for becoming a candidate. Following a state convention, the chairman or the secretary of the state convention or the state chairman and state secretary of the political party holding the state convention, or their representative, shall file with the Secretary of State a certificate of nomination (CAN-23)',
);
/** The Attorney General (the 2024 guide). */
const CONVENTION_ATTORNEY_GENERAL = cite(
  'IC 3-8-4-2',
  GUIDE_2024,
  'Candidates for the office of attorney general from the Democratic or Republican Party will be nominated at their respective state conventions. (IC 3-8-4-2) A person wishing to become a candidate for the nomination to this office from the Democratic or Republican parties should contact their respective party’s state headquarters concerning requirements for becoming a candidate. Following a state convention, the chairman or the secretary of the state convention or the state chairman and state secretary of the political party holding the state convention, or their representative, shall file with the Secretary of State a certificate of nomination (CAN-23)',
);

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function plan(ballotLine: Note | null): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], note(ELIGIBLE)),
      step('choose_ballot_line', 'partisan', null, [], ballotLine),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(DECLARATION)),
      step('register_committee', 'always', null, ['finance_registration'], note(COMMITTEE)),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No text read states a notary's fee or a required notice; no filing fee is charged.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM) {
    return null;
  }
  const convention = IN_CONVENTION_RUN_PLAN_TYPES.includes(officeTypeId);
  if (!convention && !IN_PRIMARY_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  if (track === 'independent' || track === 'write_in') {
    return plan(null);
  }
  if (convention) {
    // No party primary track exists for a convention office (PIPE-rules-api).
    return track === null
      ? plan(
          note(
            officeTypeId === 'attorney-general' ? CONVENTION_ATTORNEY_GENERAL : CONVENTION_OFFICERS,
          ),
        )
      : null;
  }
  return track === null || track === 'party_primary' ? plan(null) : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const inStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: [IN_PARTISAN, IN_CONVENTION_OFFICE],
  runPlanOfficeTypes: IN_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};
