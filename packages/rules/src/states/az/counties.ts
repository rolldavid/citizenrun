// Arizona's counties family part (D-950, D-951): the contests, filing tracks, certification, county
// pay and run plans of the county offices Ariz. Const. art. XII, § 3 and art. VI, § 23 make elective.
// The supervisors and the officers of art. XII, § 3 are elected at the general election at which
// the President is elected (A.R.S. 11-211(A); art. XII, § 3 seats the officers elected in 1964 until
// 1969), so their schedule gives the presidential years only. No source read gives the years of a
// county's clerk of the superior court, so the clerk's schedule gives none until a derived cycle
// does (D-923, D-942).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  THURSDAY,
  TUESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  StateRules,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

/** The officers and supervisors of art. XII, § 3 and 11-211(A): the presidential years. */
export const AZ_COUNTY_QUADRENNIAL = 'az_county_quadrennial';
/** The clerk of the superior court (art. VI, § 23): years from a derived cycle only. */
export const AZ_COUNTY_CLERK = 'az_county_clerk';
/** Party nomination papers, independent petitions and write-in nomination papers. */
export const AZ_COUNTY_PARTISAN = 'az_county_partisan';

const STATE = 'AZ';
const ARS = (title: number, section: string): string =>
  `https://www.azleg.gov/ars/${String(title)}/${section}.htm`;
const SECTION = {
  '1-303': ARS(1, '00303'),
  '11-402': ARS(11, '00402'),
  '11-419': ARS(11, '00419'),
  '12-281': ARS(12, '00281'),
  '16-201': ARS(16, '00201'),
  '16-211': ARS(16, '00211'),
  '16-301': ARS(16, '00301'),
  '16-311': ARS(16, '00311'),
  '16-312': ARS(16, '00312'),
  '16-314': ARS(16, '00314'),
  '16-322': ARS(16, '00322'),
  '16-341': ARS(16, '00341'),
  '16-642': ARS(16, '00642'),
  '16-906': ARS(16, '00906'),
} as const;
type Section = keyof typeof SECTION;

// The session laws as the Legislature publishes them.
const LAWS_2024_CH_1 = 'https://www.azleg.gov/legtext/56leg/2R/laws/0001.htm';
const LAWS_2025_CH_18 = 'https://www.azleg.gov/legtext/57leg/1R/laws/0018.htm';
// Greenlee County's published 2022 election dates, the source of that year's primary date.
const GREENLEE_2022 = 'https://greenlee.az.gov/wp-content/uploads/2020/07/2022-Election-Dates.pdf';

/** The first year whose contests the part gives: the first presidential year it reads. */
const FIRST_CONTEST_YEAR = 2024;
/** The first year whose filing tracks the part gives: the first calendar it reproduces. */
const FIRST_TRACK_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function cite(
  section: Section,
  subsection: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return {
    citation: `A.R.S. § ${section}${subsection}`,
    sourceUrl: SECTION[section],
    quote,
    validFrom,
    validTo,
  };
}

function law(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The text each cited section has been read in force from (the earliest calendar reproduced). */
const READ_FROM: IsoDate = '2022-01-01';

// The election days.
const GENERAL_DAY = cite(
  '16-211',
  '',
  'On the first Tuesday after the first Monday in November of every even-numbered year, a general election shall be held for the election of representatives in Congress, members of the legislature, and state, county and precinct officers whose terms expire at the end of the year in which the election is being held or in the following year.',
  READ_FROM,
);

type PrimaryRule = (year: number) => Computed<IsoDate>;

// The primary day, in three versions: 2022's first Tuesday in August as Greenlee County published
// it; the one-time date of Laws 2024, ch. 1, § 20; and 16-201 as Laws 2026, ch. 1 amended it, an
// emergency act operative on its approval, February 6, 2026.
const PRIMARY_2022 = law(
  'Greenlee County, 2022 Election Dates',
  GREENLEE_2022,
  'PRIMARY ELECTION DAY August 2, 2022',
  '2022-01-01',
  '2022-12-31',
);
const PRIMARY_2024 = law(
  'Laws 2024, ch. 1, § 20',
  LAWS_2024_CH_1,
  'Notwithstanding section 16-204, Arizona Revised Statutes, as amended by this act, and any other law, the 2024 primary election shall be held on July 30, 2024.',
  '2024-02-09',
  '2026-02-05',
);
const PRIMARY_DAY = cite(
  '16-201',
  '',
  'A primary election shall be held on the second to last Tuesday in July in any year in which a general election or special election is held and at which candidates for public office are to be elected.',
  '2026-02-06',
);

const PRIMARY_VERSIONS: readonly Versioned<PrimaryRule>[] = [
  {
    validFrom: '2022-01-01',
    validTo: '2022-12-31',
    rule: (year) => {
      if (year !== 2022) {
        throw new RangeError(`az counties: no primary date for ${String(year)}`);
      }
      return computed('2022-08-02', PRIMARY_2022);
    },
  },
  {
    validFrom: '2024-02-09',
    validTo: '2026-02-05',
    rule: (year) => {
      if (year !== 2024) {
        throw new RangeError(`az counties: no primary date for ${String(year)}`);
      }
      return computed('2024-07-30', PRIMARY_2024);
    },
  },
  {
    validFrom: '2026-02-06',
    validTo: null,
    // The second to last Tuesday of July: the last Tuesday is the fourth or the fifth.
    rule: (year) => {
      const fifth = addDays(nthWeekdayOfMonth(year, 7, TUESDAY, 4), 7);
      const lastIsFifth = fifth.slice(5, 7) === '07';
      return computed(nthWeekdayOfMonth(year, 7, TUESDAY, lastIsFifth ? 4 : 3), PRIMARY_DAY);
    },
  },
];

/** The primary election of an even year; each version is selected on July 1 of that year. */
function primaryOf(year: number): Computed<IsoDate> {
  return selectVersion(PRIMARY_VERSIONS, `${String(year)}-07-01`)(year);
}

/**
 * The parties whose primary ballots carried the county offices: Yavapai County's official results
 * of the July 30, 2024 primary election list each county office "(OF THE REPUBLICAN PARTY)",
 * "(OF THE DEMOCRATIC PARTY)", "(OF THE LIBERTARIAN PARTY)" and "(OF THE GREEN PARTY)". A later
 * year takes the last listed year's parties until a newer publication is read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2024, ['democratic', 'green', 'libertarian', 'republican']],
]);
const LAST_LISTED_YEAR = 2024;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

function assertServed(year: number, first: number): void {
  if (!Number.isInteger(year) || year < first || year > LAST_SERVED_YEAR) {
    throw new RangeError(`az counties: no rules for ${String(year)}`);
  }
}

const SCHEDULES: ReadonlySet<string> = new Set([AZ_COUNTY_QUADRENNIAL, AZ_COUNTY_CLERK]);

/** The years an office's schedule elects it in, before its template's stagger group applies. */
function electedIn(office: OfficeRef, year: number): boolean {
  if (year % 2 !== 0) {
    return false;
  }
  if (office.schedule === AZ_COUNTY_QUADRENNIAL) {
    return year % 4 === 0;
  }
  // The clerk: no cited years, so only a derived cycle's (D-923, D-942).
  const cycle = cycleOf(office, undefined);
  return cycle !== undefined && inCycle(cycle, year);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (!SCHEDULES.has(office.schedule)) {
    throw new RangeError(`az counties: unknown schedule ${office.schedule}`);
  }
  assertServed(year, FIRST_CONTEST_YEAR);
  if (!electedIn(office, year)) {
    return [];
  }
  const primary = primaryOf(year);
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary.value,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function calendarOf(holidays: StateHolidays, date: IsoDate): HolidayCalendar {
  return holidays(Number(date.slice(0, 4)));
}

// A last day that falls on a holiday moves to the next business day (1-303).
const LAST_DAY_MOVED = cite(
  '1-303',
  '',
  'When anything of a secular nature, other than a work of necessity or charity, is provided or agreed to be done upon a day named or within a time named, and the day or the last day thereof falls on a holiday, it may be performed on the next ensuing business day with effect as though performed on the appointed day.',
  READ_FROM,
);

/** A last day, moved to the next business day when it is not one (1-303). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  const moved = roll(date, 'next_business_day', calendarOf(holidays, date));
  return computed(moved, moved === date ? citation : LAST_DAY_MOVED);
}

/**
 * The first day of a window counted back from an election: its earliest day, or the first business
 * day after it when it is not one, as the newest published county calendar opens it (D-962).
 */
function firstDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  return computed(roll(date, 'next_business_day', calendarOf(holidays, date)), citation);
}

// The nomination window of a party candidate and of an independent candidate: from the 150th to
// the 120th day before the primary election, filed by 5:00 p.m. with the county elections officer.
const PARTY_WINDOW = cite(
  '16-311',
  '(A)',
  "Any person desiring to become a candidate at a primary election for a political party and to have the person's name printed on the official ballot shall be a qualified elector of the party and, not less than one hundred twenty nor more than one hundred fifty days before the primary election, shall sign and cause to be filed a nomination paper",
  READ_FROM,
);
const PARTY_PETITION = cite(
  '16-314',
  '(A)',
  "Any person desiring to become a candidate at any election and to have the person's name printed on the official ballot shall file, not less than one hundred twenty nor more than one hundred fifty days before the primary election and with the same officer as provided by section 16-311, a nomination petition in addition to the nomination paper required.",
  READ_FROM,
);
const COUNTY_FILING = cite(
  '16-311',
  '(F)',
  'The nomination paper of a candidate for superior court judge or for a county, district and precinct office for which the electors of a county or a subdivision of a county other than an incorporated city or town are entitled to vote shall be filed with the county elections officer not later than 5:00 p.m. on the last date for filing as prescribed by subsection A of this section.',
  READ_FROM,
);
const INDEPENDENT_WINDOW = cite(
  '16-341',
  '(C)',
  'Except for candidates for the office of presidential elector filed pursuant to this section, the petition shall be filed not less than one hundred twenty days nor more than one hundred fifty days before the primary election.',
  READ_FROM,
);
const INDEPENDENT_OFFICER = cite(
  '16-341',
  '(C)',
  'shall be filed with the same officer with whom primary nomination papers and petitions are required to be filed as prescribed in section 16-311.',
  READ_FROM,
);
const PARTY_SIGNATURES = cite(
  '16-322',
  '(A)(4)',
  'If for a candidate for a county office or superior court judge, at least one percent but not more than ten percent of the total number of qualified signers in the county or district, except that if for a candidate from a county with a population of two hundred thousand persons or more, at least one-fourth of one percent but not more than ten percent of the total number of qualified signers in the county or district.',
  READ_FROM,
);
const INDEPENDENT_SIGNATURES = cite(
  '16-341',
  '(E)',
  'shall be signed by at least the number of persons who are registered to vote determined by calculating three percent of the persons who are registered to vote of the state, county, subdivision or district for which the candidate is nominated who are not members of a political party that is qualified to be represented by an official party ballot at the next ensuing primary election and accorded representation on the general election ballot.',
  READ_FROM,
);
/** 16-322(A)(4)'s line between the two minimums, in persons. */
const LARGE_COUNTY_SIGNERS = 200_000;

type Window = { readonly opens: Computed<IsoDate>; readonly closes: Computed<IsoDate> };

/** The 150th to the 120th day before the primary of `year`. */
function nominationWindow(year: number, holidays: StateHolidays, citation: Citation): Window {
  const primary = primaryOf(year).value;
  return {
    opens: firstDay(addDays(primary, -150), holidays, citation),
    closes: lastDay(addDays(primary, -120), holidays, citation),
  };
}

const FIVE_PM = computed('17:00', COUNTY_FILING);
const COUNTY_ELECTIONS_OFFICER = 'the county elections officer';

function partySignatures(office: OfficeRef): TrackOut['signatures'] {
  if (office.population === null) {
    return null;
  }
  const percent = office.population >= LARGE_COUNTY_SIGNERS ? 0.25 : 1;
  return computed({ kind: 'percent_of_registered', percent } as const, PARTY_SIGNATURES);
}

const NO_FEE: Citation = {
  citation: 'Ariz. Const. art. VII, § 14',
  sourceUrl: 'https://www.azleg.gov/const/7/14.htm',
  quote:
    'No fee shall ever be required in order to have the name of any candidate placed on the official ballot for any election or primary.',
  validFrom: '1912-02-14',
  validTo: null,
};

function partyTrack(office: OfficeRef, contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const window = nominationWindow(year, holidays, PARTY_WINDOW);
  return {
    track: 'party_primary',
    opensOn: window.opens,
    closesOn: window.closes,
    closesTime: FIVE_PM,
    petitionOpens: null,
    // The nomination petition is filed with the nomination paper (16-314(A)).
    petitionDue: computed(window.closes.value, PARTY_PETITION),
    fee: computed({ kind: 'none' } as const, NO_FEE),
    signatures: partySignatures(office),
    alternatives: [],
    whereToFile: computed(COUNTY_ELECTIONS_OFFICER, COUNTY_FILING),
    withdrawalDeadline: null,
  };
}

function independentTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = Number(contest.date.slice(0, 4));
  const window = nominationWindow(year, holidays, INDEPENDENT_WINDOW);
  return {
    track: 'independent',
    opensOn: window.opens,
    closesOn: window.closes,
    closesTime: FIVE_PM,
    petitionOpens: null,
    petitionDue: computed(window.closes.value, INDEPENDENT_WINDOW),
    fee: computed({ kind: 'none' } as const, NO_FEE),
    signatures: computed(
      { kind: 'percent_of_registered', percent: 3 } as const,
      INDEPENDENT_SIGNATURES,
    ),
    alternatives: [],
    whereToFile: computed(COUNTY_ELECTIONS_OFFICER, INDEPENDENT_OFFICER),
    withdrawalDeadline: null,
  };
}

// The write-in nomination paper, by version of 16-312(B): from the 150th day before the election to
// 5:00 p.m. on its fortieth day, and from Laws 2025, ch. 18 (in force on the session's general
// effective date, September 26, 2025) to its sixtieth day.
const WRITE_IN_40 = law(
  'A.R.S. § 16-312(B), before Laws 2025, ch. 18',
  LAWS_2025_CH_18,
  'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election and not later than 5:00 p.m. on the fortieth',
  READ_FROM,
  '2025-09-25',
);
const WRITE_IN_60 = cite(
  '16-312',
  '(B)',
  'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election and not later than 5:00 p.m. on the sixtieth day before the election, except that:',
  '2025-09-26',
);
const WRITE_IN_MANNER = cite(
  '16-312',
  '(C)',
  'The write-in filing procedure shall be in the same manner as prescribed in section 16-311.',
  READ_FROM,
);

type WriteInRule = { readonly citation: Citation; readonly daysBefore: number };

const WRITE_IN_VERSIONS: readonly Versioned<WriteInRule>[] = [
  { validFrom: READ_FROM, validTo: '2025-09-25', rule: { citation: WRITE_IN_40, daysBefore: 40 } },
  { validFrom: '2025-09-26', validTo: null, rule: { citation: WRITE_IN_60, daysBefore: 60 } },
];

function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const { citation, daysBefore } = selectVersion(WRITE_IN_VERSIONS, contest.date);
  return {
    track: 'write_in',
    opensOn: firstDay(addDays(contest.date, -150), holidays, citation),
    closesOn: lastDay(addDays(contest.date, -daysBefore), holidays, citation),
    closesTime: computed('17:00', citation),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' } as const, NO_FEE),
    signatures: computed({ kind: 'none' } as const, citation),
    alternatives: [],
    whereToFile: computed(COUNTY_ELECTIONS_OFFICER, WRITE_IN_MANNER),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== AZ_COUNTY_PARTISAN) {
    throw new RangeError(`az counties: unknown track set ${office.trackSet}`);
  }
  assertServed(Number(contest.date.slice(0, 4)), FIRST_TRACK_YEAR);
  if (contest.kind === 'primary') {
    return [partyTrack(office, contest, holidays), writeInTrack(contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(contest, holidays), writeInTrack(contest, holidays)];
  }
  return [];
}

// The county canvass (16-642(A)(1), as Laws 2024, ch. 1 amended it, operative February 9, 2024).
const CANVASS_FROM: IsoDate = '2024-02-09';
const CANVASS_PRIMARY = cite(
  '16-642',
  '(A)(1)(a)',
  'For the primary election, not later than the second Monday after the election.',
  CANVASS_FROM,
);
const CANVASS_GENERAL = cite(
  '16-642',
  '(A)(1)(b)',
  'For the general election, not later than the third Thursday after the election.',
  CANVASS_FROM,
);

function certificationDate(contest: ContestRef, holidays: StateHolidays): Computed<IsoDate> | null {
  if (contest.date < CANVASS_FROM) {
    return null;
  }
  if (contest.kind === 'primary') {
    const due = addDays(firstWeekdayAfter(contest.date, MONDAY), 7);
    return lastDay(due, holidays, CANVASS_PRIMARY);
  }
  if (contest.kind === 'general') {
    const due = addDays(firstWeekdayAfter(contest.date, THURSDAY), 14);
    return lastDay(due, holidays, CANVASS_GENERAL);
  }
  return null;
}

// County officers' salaries (11-419, from January 1, 2025) and the clerk's (12-281, from January
// 1, 2023), by the population line of 500,000 persons. A.R.S. § 1-215(31) uses the most recent
// decennial census. A later listing crosses the line for Pinal County (513,862 vs 425,264).
// https://www.azleg.gov/ars/1/00215.htm
// Census Bureau Product Updates, p. 4, "2020 Census Data for Arizona Counties", 2020 column.
// https://oeo.az.gov/sites/default/files/data/sdc/10132021-census-bureau-product-updates.pdf#page=4
const COUNTY_CENSUS_2020: ReadonlyMap<string, number> = new Map([
  ['04001', 66_021], // Apache
  ['04003', 125_447], // Cochise
  ['04005', 145_101], // Coconino
  ['04007', 53_272], // Gila
  ['04009', 38_533], // Graham
  ['04011', 9_563], // Greenlee
  ['04012', 16_557], // La Paz
  ['04013', 4_420_568], // Maricopa
  ['04015', 213_267], // Mohave
  ['04017', 106_717], // Navajo
  ['04019', 1_043_433], // Pima
  ['04021', 425_264], // Pinal
  ['04023', 47_669], // Santa Cruz
  ['04025', 236_209], // Yavapai
  ['04027', 203_881], // Yuma
]);
const LARGE_COUNTY = 500_000;
const SALARY_FROM: IsoDate = '2025-01-01';
const CLERK_SALARY_FROM: IsoDate = '2023-01-01';
const SALARY_LARGE = cite(
  '11-419',
  '(A)',
  'In counties having a population of five hundred thousand or more persons, the following annual salaries shall be paid to county officers:',
  SALARY_FROM,
);
const SALARY_SMALL = cite(
  '11-419',
  '(B)',
  'In counties having a population of less than five hundred thousand persons, the following annual salaries shall be paid to county officers:',
  SALARY_FROM,
);
const CLERK_LARGE = cite(
  '12-281',
  '(B)',
  'Beginning January 1, 2023, in counties with a population of five hundred thousand or more persons, the annual salary of the clerk of the superior court is $96,600 until modified.',
  CLERK_SALARY_FROM,
);
const CLERK_SMALL = cite(
  '12-281',
  '(C)',
  'Beginning January 1, 2023, in counties with a population of less than five hundred thousand persons, the annual salary of the clerk of the superior court is $83,800 until modified.',
  CLERK_SALARY_FROM,
);

type Officer =
  'attorney' | 'assessor' | 'recorder' | 'sheriff' | 'superintendent' | 'supervisor' | 'treasurer';

/** The "Beginning January 1, 2025" column of 11-419(A) and (B), in dollars. */
const SALARIES: Readonly<Record<Officer, { readonly large: number; readonly small: number }>> = {
  attorney: { large: 143_678, small: 143_678 },
  assessor: { large: 96_600, small: 83_800 },
  recorder: { large: 96_600, small: 83_800 },
  sheriff: { large: 120_824, small: 120_824 },
  superintendent: { large: 96_600, small: 83_800 },
  supervisor: { large: 96_600, small: 83_800 },
  treasurer: { large: 96_600, small: 83_800 },
};

function officerOf(office: OfficeRef): Officer | 'clerk' | null {
  switch (office.officeTypeId) {
    case 'county-commission':
      return 'supervisor';
    case 'sheriff':
      return 'sheriff';
    case 'district-attorney':
      return 'attorney';
    case 'county-assessor':
      return 'assessor';
    case 'county-treasurer':
      return 'treasurer';
    case 'school-superintendent':
      return office.templateKey === 'county-school-superintendent' ? 'superintendent' : null;
    case 'county-row-other':
      return office.templateKey === 'county-recorder'
        ? 'recorder'
        : office.templateKey === 'clerk-of-superior-court'
          ? 'clerk'
          : null;
    default:
      return null;
  }
}

type CountyPayOut = ReturnType<StateRules['countyPay']>;

function countyPay(office: OfficeRef, year: number): CountyPayOut {
  const officer = officerOf(office);
  if (
    officer === null ||
    office.state !== STATE ||
    office.jurisdictionKind !== 'county' ||
    office.countyGeoid === null ||
    !Number.isInteger(year) ||
    year >= 2030
  ) {
    return null;
  }
  const population = COUNTY_CENSUS_2020.get(office.countyGeoid);
  if (population === undefined) {
    return null;
  }
  const large = population >= LARGE_COUNTY;
  if (officer === 'clerk') {
    if (year < Number(CLERK_SALARY_FROM.slice(0, 4))) {
      return null;
    }
    return computed(
      { amountCents: (large ? 96_600 : 83_800) * 100, period: 'year' as const },
      large ? CLERK_LARGE : CLERK_SMALL,
    );
  }
  if (year < Number(SALARY_FROM.slice(0, 4))) {
    return null;
  }
  const salary = SALARIES[officer];
  return computed(
    { amountCents: (large ? salary.large : salary.small) * 100, period: 'year' as const },
    large ? SALARY_LARGE : SALARY_SMALL,
  );
}

// The run plan (PIPE-runplan-format): the generic steps with the sections a county candidate reads.
// The nomination petition is filed with the nomination paper (16-314(A), 16-341(C)), so the
// signature step is anchored to the closing day with that rule.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const QUALIFIED = cite(
  '11-402',
  '',
  'A person shall not be eligible for a county office, whether elective or appointive, nor shall a certificate of election or commission issue to any person, unless he is, at the time of his election or appointment, eighteen years of age or over, a resident of the state, an elector of the county or precinct in which the duties of the office are to be exercised and able to read and write the English language.',
  READ_FROM,
);
const PARTY_NOMINATION = cite(
  '16-301',
  '(A)',
  'At a primary election, each political party entitled and intending to make nominations for the ensuing general or special election, if it desires to have the names of its candidates printed on the official ballot at that general or special election, shall nominate its candidates for all elective, senatorial, congressional, state, judicial, county and precinct offices to be filled at such election except as provided in section 16-344.',
  READ_FROM,
);
const INDEPENDENT_NOMINATION = cite(
  '16-341',
  '(A)',
  'Any qualified elector who is not a registered member of a political party that is recognized pursuant to this title may be nominated as a candidate for public office otherwise than by primary election or by party committee pursuant to this section.',
  READ_FROM,
);
const DECLARATION = cite(
  '16-311',
  '(D)',
  'All persons desiring to become a candidate shall file with the nomination paper provided for in subsection A of this section a declaration, which shall be printed in a form prescribed by the secretary of state.',
  READ_FROM,
);
const STATEMENT_OF_ORGANIZATION = cite(
  '16-906',
  '(A)',
  'A committee shall file a statement of organization with the filing officer within ten days after qualifying as a committee.',
  READ_FROM,
);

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

/** The run plans apply from the primary day of 16-201 as now in force (Laws 2026, ch. 1). */
const RUN_PLAN_VALID_FROM: IsoDate = '2026-02-06';

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  const ballotLine =
    filer === 'party_primary'
      ? note(PARTY_NOMINATION)
      : filer === 'independent'
        ? note(INDEPENDENT_NOMINATION)
        : null;
  const signatures =
    filer === 'party_primary'
      ? step('collect_signatures', 'signatures', 'closes_on', ['petition'], note(PARTY_PETITION))
      : filer === 'independent'
        ? step(
            'collect_signatures',
            'signatures',
            'closes_on',
            ['petition'],
            note(INDEPENDENT_WINDOW),
          )
        : step('collect_signatures', 'signatures', 'petition_due', ['petition'], null);
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], note(QUALIFIED)),
      step('choose_ballot_line', 'partisan', null, [], ballotLine),
      signatures,
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        note(filer === 'write_in' ? WRITE_IN_60 : DECLARATION),
      ),
      step(
        'register_committee',
        'always',
        null,
        ['finance_registration'],
        note(STATEMENT_OF_ORGANIZATION),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], note(COUNTY_FILING)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const AZ_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'sheriff',
  'district-attorney',
  'county-treasurer',
  'county-assessor',
  'county-row-other',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent', 'write_in']);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(AZ_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const azCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [AZ_COUNTY_QUADRENNIAL, AZ_COUNTY_CLERK],
  trackSets: [AZ_COUNTY_PARTISAN],
  runPlanOfficeTypes: AZ_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }, holidays) => certificationDate(contest, holidays),
  runPlan,
  countyPay: ({ office, year }) => countyPay(office, year),
};
