// New Hampshire's counties family part (D-950, D-951): the contests, filing tracks and run plans
// of the county officers the counties fragment writes: the commissioners of the ten counties and
// each county's sheriff, county attorney, county treasurer, register of deeds and register of
// probate (RSA 653:1, V and VI). Party candidates file a declaration of candidacy with the Secretary
// of State in the state primary's filing period (RSA 655:14, 655:15), paying the administrative
// assessment or filing primary petitions in its place (RSA 655:19-c); other candidates file a
// declaration of intent in the same period and nomination papers before the primary (RSA 655:14-a,
// 655:40 to 655:43). A last day that falls on a Saturday, Sunday or state holiday moves to the next
// business day (RSA 652:18, II).
//
// Three schedules. nh_county_biennial: every state general election (two-year terms, RSA 653:1).
// nh_county_four_year: the officers of Rockingham County, elected for four years from 2022, and of
// Coos County, from 2024 (RSA 653:1, V). nh_county_commission: the commissioner districts of the
// eight counties whose commissioners serve terms of four and two years in rotation, by template key
// (RSA 653:1, VI(b) and (d) to (j)).
//
// From 1 January 2028 the state primary moves to the second Tuesday in June and the filing period
// to March (Laws of 2026, chapter 44): contests on or after that day take the new sections.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  TUESDAY,
  WEDNESDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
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
  TrackKind,
  TrackOut,
} from '../../types.ts';

import { nominationDeadlines } from './statewide.ts';

export const NH_COUNTY_BIENNIAL = 'nh_county_biennial';
export const NH_COUNTY_FOUR_YEAR = 'nh_county_four_year';
export const NH_COUNTY_COMMISSION = 'nh_county_commission';
export const NH_COUNTY_PARTISAN = 'nh_county_partisan';

const STATE = 'NH';
const RSA_652 = 'https://gc.nh.gov/rsa/html/LXIII/652/652-mrg.htm';
const RSA_653 = 'https://gc.nh.gov/rsa/html/LXIII/653/653-mrg.htm';
const RSA_655 = 'https://gc.nh.gov/rsa/html/LXIII/655/655-mrg.htm';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';
/** Laws of 2026, chapter 44 takes effect: the June primary and the March filing period. */
const JUNE_PRIMARY_FROM: IsoDate = '2028-01-01';
const SEPTEMBER_PRIMARY_TO: IsoDate = '2027-12-31';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const GENERAL_DAY = cite(
  'RSA 653:7',
  RSA_653,
  'The state general election shall be held on the first Tuesday following the first Monday in November of every even-numbered year.',
);

/** One filing regime of the state primary: the sections in force for contests in its years. */
type Regime = {
  readonly primaryDay: Citation;
  /** The primary of an election year. */
  readonly primary: (year: number) => IsoDate;
  readonly window: Citation;
  /** The first and the last day of the declaration filing period, unrolled. */
  readonly opens: (year: number) => IsoDate;
  readonly closes: (year: number) => IsoDate;
  readonly independentWindow: Citation;
};

const SEPTEMBER_REGIME: Regime = {
  primaryDay: cite(
    'RSA 653:8',
    RSA_653,
    'The state primary election shall be held on the second Tuesday in September of every even-numbered year.',
    SERVED_FROM,
    SEPTEMBER_PRIMARY_TO,
  ),
  primary: (year) => nthWeekdayOfMonth(year, 9, TUESDAY, 2),
  window: cite(
    'RSA 655:14',
    RSA_655,
    'he or she shall file with the appropriate official between the first Wednesday in June and the Friday of the following week a declaration of candidacy as provided in RSA 655:17.',
    SERVED_FROM,
    SEPTEMBER_PRIMARY_TO,
  ),
  opens: (year) => nthWeekdayOfMonth(year, 6, WEDNESDAY, 1),
  // The Friday of the week after the first Wednesday in June: nine days later.
  closes: (year) => addDays(nthWeekdayOfMonth(year, 6, WEDNESDAY, 1), 9),
  independentWindow: cite(
    'RSA 655:14-a',
    RSA_655,
    'Every candidate for state or federal office who intends to have his name placed on the ballot for the state general election by means other than nomination by party primary shall file a declaration of intent with the secretary of state as provided in RSA 655:17-a or RSA 655:17-b during the same time period in which party candidates file a declaration under RSA 655:14.',
    SERVED_FROM,
    SEPTEMBER_PRIMARY_TO,
  ),
};

const JUNE_REGIME: Regime = {
  primaryDay: cite(
    'RSA 653:8 (eff. Jan. 1, 2028)',
    RSA_653,
    'The state primary election shall be held on the second Tuesday in June of every even-numbered year.',
    JUNE_PRIMARY_FROM,
  ),
  primary: (year) => nthWeekdayOfMonth(year, 6, TUESDAY, 2),
  window: cite(
    'RSA 655:14 (eff. Jan. 1, 2028)',
    RSA_655,
    'he or she shall file with the appropriate official between the first Friday in March and the Friday of the following week a declaration of candidacy as provided in RSA 655:17.',
    JUNE_PRIMARY_FROM,
  ),
  opens: (year) => nthWeekdayOfMonth(year, 3, FRIDAY, 1),
  closes: (year) => firstWeekdayAfter(nthWeekdayOfMonth(year, 3, FRIDAY, 1), FRIDAY),
  independentWindow: cite(
    'RSA 655:14-a',
    RSA_655,
    'Every candidate for state or federal office who intends to have his name placed on the ballot for the state general election by means other than nomination by party primary shall file a declaration of intent with the secretary of state as provided in RSA 655:17-a or RSA 655:17-b during the same time period in which party candidates file a declaration under RSA 655:14.',
    JUNE_PRIMARY_FROM,
  ),
};

const REGIMES: readonly Versioned<Regime>[] = [
  { validFrom: SERVED_FROM, validTo: SEPTEMBER_PRIMARY_TO, rule: SEPTEMBER_REGIME },
  { validFrom: JUNE_PRIMARY_FROM, validTo: null, rule: JUNE_REGIME },
];

function regimeOf(year: number): Regime {
  return selectVersion(REGIMES, `${String(year)}-07-01`);
}

/**
 * The parties whose state primaries the Secretary of State's election details pages report
 * (Democratic and Republican winners lists in 2022, 2024 and 2026); a later year takes 2026's until
 * its own page is published.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'republican']],
  [2024, ['democratic', 'republican']],
  [2026, ['democratic', 'republican']],
]);
const LAST_REPORTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_REPORTED_YEAR)) ?? [];
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`nh counties: no rules for ${String(year)}`);
  }
}

// The four-year officers (RSA 653:1, V): Rockingham from 2022; Coos from 2024, after the two-year
// term of its 2022 election.
const ROCKINGHAM = '33015';
const COOS = '33007';
const FOUR_YEAR_OFFICERS = cite(
  'RSA 653:1, V',
  RSA_653,
  'provided that, at the 2022 state general election, and at each subsequent state general election, any such officer in Rockingham county shall be chosen in the county by the voters for a 4-year term; and, provided that, at the 2024 state general election, and at each subsequent state general election, any such officer in Coos county shall be chosen in the county by the voters for a 4-year term;',
);

function fourYearElected(countyGeoid: string | null, year: number): boolean {
  if (countyGeoid === ROCKINGHAM) {
    return (year - 2022) % 4 === 0;
  }
  if (countyGeoid === COOS) {
    return year === 2022 || (year >= 2024 && (year - 2024) % 4 === 0);
  }
  // No other county's officers serve four years: a county the section does not name gets no
  // contest (D-923).
  return false;
}

/**
 * The rotation of RSA 653:1, VI: at `base` the districts of `baseElected` were elected (the first
 * named in `cycle` for four years); at each later general election the two districts whose terms
 * expire are elected, one for four years, in the order of `cycle`. A district is therefore elected
 * every time except the election after the one that gave it four years.
 */
type Rotation = {
  readonly base: number;
  readonly baseElected: readonly number[];
  readonly cycle: readonly [number, number, number];
  readonly citation: Citation;
};

function rotation(
  letter: string,
  base: number,
  baseElected: readonly number[],
  cycle: readonly [number, number, number],
  quote: string,
): Rotation {
  return { base, baseElected, cycle, citation: cite(`RSA 653:1, VI(${letter})`, RSA_653, quote) };
}

const ROTATIONS: ReadonlyMap<string, Rotation> = new Map([
  [
    'carroll',
    rotation(
      'b',
      1994,
      [1, 2, 3],
      [1, 2, 3],
      'Carroll county-one county commissioner from each county commissioner district by all the voters of the county; provided that, at the 1994 state general election, the commissioner from district 1 shall be elected to a 4-year term and the commissioners from districts 2 and 3 shall each be elected to a 2-year term. At each subsequent state general election, 2 commissioners whose terms are expiring shall be elected by all the voters of the county; and, of the commissioners so chosen, one shall serve a 4-year term and one shall serve a 2-year term and both shall hold their offices until their successors are chosen and qualified. Following the 1994 state general election, the 4-year term shall be rotated in sequence starting with district 2.',
    ),
  ],
  [
    'cheshire',
    rotation(
      'd',
      1980,
      [2, 3],
      [2, 3, 1],
      "Cheshire county-one county commissioner by the voters in each county commissioner district; provided that, at the 1980 state general election, no commissioner from district 1 shall be elected, the commissioner from district 2 shall be elected to a 4-year term and the commissioner from district 3 shall be elected to a 2-year term. At each subsequent state general election, 2 commissioners shall be chosen in the county by the voters of the districts in which a commissioner's term is expiring; and, of the commissioners so chosen, one shall serve a 4-year term and one shall serve a 2-year term and both shall hold their offices until their successors are chosen and qualified. Following the 1980 state general election, the 4-year term shall be rotated in sequence starting with district 3.",
    ),
  ],
  [
    'sullivan',
    rotation(
      'e',
      1990,
      [1, 2, 3],
      [1, 2, 3],
      'Sullivan county-one county commissioner from each county commissioner district by all the voters of the county; provided that, at the 1990 state general election, the commissioner from district 1 shall be elected to a 4-year term and the commissioners from districts 2 and 3 shall each be elected to a 2-year term. At each subsequent state general election, 2 commissioners whose terms are expiring shall be elected by all the voters of the county; and, of the commissioners so chosen, one shall serve a 4-year term and one shall serve a 2-year term and both shall hold their offices until their successors are chosen and qualified. Following the 1990 state general election, the 4-year term shall be rotated in sequence starting with district 2.',
    ),
  ],
  [
    'belknap',
    rotation(
      'f',
      1992,
      [2, 3],
      [2, 3, 1],
      "Belknap county-one county commissioner by the voters in each county commissioner district; provided that, at the 1992 state general election, no commissioner from district 1 shall be elected, the commissioner from district 2 shall be elected to a 4-year term, and the commissioner from district 3 shall be elected to a 2-year term. At each subsequent state general election, 2 commissioners shall be chosen in the county by the voters of the districts in which a commissioner's term is expiring; and, of the commissioners so chosen, one shall serve a 4-year term and one shall serve a 2-year term and both shall hold their offices until their successors are chosen and qualified. Following the 1992 state general election, the 4-year term shall be rotated in sequence starting with district 3.",
    ),
  ],
  [
    'rockingham',
    rotation(
      'g',
      1992,
      [1, 2, 3],
      [1, 2, 3],
      "Rockingham county-one county commissioner by the voters in each county commissioner district; provided that, at the 1992 state general election, the commissioner from district 1 shall be elected to a 4-year term and the commissioners from districts 2 and 3 shall be elected to 2-year terms. At each subsequent state general election, 2 commissioners shall be chosen in the county by the voters of the districts in which a commissioner's term is expiring; and, of the commissioners so chosen, one shall serve a 4-year term and one shall serve a 2-year term and both shall hold their offices until their successors are chosen and qualified. Following the 1992 state general election, the 4-year term shall be rotated in sequence starting with district 2.",
    ),
  ],
  [
    'merrimack',
    rotation(
      'h',
      1996,
      [1, 2, 3],
      [1, 2, 3],
      "Merrimack county-one county commissioner by the voters in each county commissioner district in the county; provided that, at the 1996 state general election, the commissioner from district 1 shall be elected to a 4-year term and the commissioners from districts 2 and 3 shall be elected to 2-year terms. At each subsequent state general election, 2 commissioners shall be chosen in the county by the voters of the districts in the county in which a commissioner's term is expiring; and, of the commissioners so chosen, one shall serve a 4-year term and one shall serve a 2-year term and both shall hold their offices until their successors are chosen and qualified. Following the 1996 state general election, the 4-year term shall be rotated in sequence starting with district 2.",
    ),
  ],
  [
    'coos',
    rotation(
      'i',
      1996,
      [1, 2, 3],
      [3, 1, 2],
      "Coos county-one county commissioner by the voters in each county commissioner district; provided that, at the 1996 state general election, the commissioner from district 3 shall be elected to a 4-year term and the commissioners from districts 1 and 2 shall be elected to 2-year terms. At each subsequent state general election, 2 commissioners shall be chosen in the county by the voters of the districts in the county in which a commissioner's term is expiring; and, of the commissioners so chosen, one shall serve a 4-year term and one shall serve a 2-year term and both shall hold their offices until their successors are chosen and qualified. Following the 1996 state general election, the 4-year term shall be rotated in sequence starting with district 1.",
    ),
  ],
  [
    'grafton',
    rotation(
      'j',
      2022,
      [1, 2, 3],
      [1, 2, 3],
      "Grafton county-one county commissioner by the voters in each county commissioner district; provided that, at the 2022 state general election, the commissioner from district 3 shall be elected to a 2-year term, the commissioner from district 1 shall be elected to a 4-year term and the commissioner from district 2 shall be elected to a 2-year term. At each subsequent state general election, 2 commissioners shall be chosen in the county by the voters of the districts in which a commissioner's term is expiring; and, of the commissioners so chosen, one shall serve a 4-year term and one shall serve a 2-year term and both shall hold their offices until their successors are chosen and qualified. Following the 2022 state general election, the 4-year term shall be rotated in sequence starting with district 2.",
    ),
  ],
]);

const COMMISSION_KEY = /^([a-z]+)-commissioner-district-([1-3])$/;
const COMMISSION_SLUG = /^nh-([a-z]+)-county-commissioner-district-([1-3])$/;
const COMMISSION_TITLE = /^([A-Za-z]+)\s+County\s+Commissioner,\s*District\s+([1-3])$/i;

/** The district given the four-year term at the general election of `year` (year >= base). */
function fourYearDistrict(r: Rotation, year: number): number {
  return r.cycle[((year - r.base) / 2) % 3] ?? 0;
}

/** Whether a rotation district is elected in `year`, with the section; null for an unknown key. */
function commissionElected(
  templateKey: string,
  year: number,
): { readonly elected: boolean; readonly citation: Citation } | null {
  const match = COMMISSION_KEY.exec(templateKey);
  const r = match?.[1] === undefined ? undefined : ROTATIONS.get(match[1]);
  if (match === null || r === undefined) {
    return null;
  }
  const district = Number(match[2]);
  if (year < r.base) {
    return { elected: false, citation: r.citation };
  }
  const elected =
    year === r.base ? r.baseElected.includes(district) : fourYearDistrict(r, year - 2) !== district;
  return { elected, citation: r.citation };
}

/**
 * Statutory term length (2 or 4 years) for a rotating New Hampshire county commissioner district
 * elected at the general election of `year` under RSA 653:1, VI(b) and (d)-(j). Returns null when
 * the key/slug does not identify a rotating commissioner seat or that district was not elected in
 * `year`.
 */
export function nhCountyCommissionerTermYears(
  templateKeyOrSlug: string,
  year: number,
): 2 | 4 | null {
  if (!Number.isInteger(year) || year % 2 !== 0) return null;
  const match = COMMISSION_KEY.exec(templateKeyOrSlug) ?? COMMISSION_SLUG.exec(templateKeyOrSlug);
  const county = match?.[1];
  const r = county === undefined ? undefined : ROTATIONS.get(county);
  if (match === null || r === undefined || year < r.base) return null;
  const district = Number(match[2]);
  const elected =
    year === r.base ? r.baseElected.includes(district) : fourYearDistrict(r, year - 2) !== district;
  if (!elected) return null;
  return fourYearDistrict(r, year) === district ? 4 : 2;
}

/**
 * Resolves the statutory term length (2 or 4 years) for a New Hampshire county commissioner
 * office elected in `cycleYear`, falling back to `fallback` for non-rotating seats (Hillsborough
 * and Strafford) or other offices.
 */
export function nhCountyCommissionerTermYearsForOffice(
  office: {
    readonly state: string;
    readonly officeTypeId: string;
    readonly slug: string;
    readonly title: string;
  },
  cycleYear: number,
  fallback: number | null,
): number | null {
  if (office.state !== STATE || office.officeTypeId !== 'county-commission') {
    return fallback;
  }
  const fromSlug = nhCountyCommissionerTermYears(office.slug, cycleYear);
  if (fromSlug !== null) return fromSlug;
  const titleMatch = COMMISSION_TITLE.exec(office.title.trim());
  if (titleMatch?.[1] !== undefined && titleMatch[2] !== undefined) {
    const key = `${titleMatch[1].toLowerCase()}-commissioner-district-${titleMatch[2]}`;
    const fromTitle = nhCountyCommissionerTermYears(key, cycleYear);
    if (fromTitle !== null) return fromTitle;
  }
  return fallback;
}

/** The general election's citation and whether the office is elected in `year` (an even year). */
function electedIn(office: OfficeRef, year: number): Citation | null {
  if (office.schedule === NH_COUNTY_BIENNIAL) {
    return GENERAL_DAY;
  }
  if (office.schedule === NH_COUNTY_FOUR_YEAR) {
    return fourYearElected(office.countyGeoid, year) ? FOUR_YEAR_OFFICERS : null;
  }
  if (office.schedule === NH_COUNTY_COMMISSION) {
    // A key the rotation does not name gets no contest (D-923).
    const rotated = commissionElected(office.templateKey, year);
    return rotated?.elected === true ? GENERAL_DAY : null;
  }
  throw new RangeError(`nh counties: unknown schedule ${office.schedule}`);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0 || electedIn(office, year) === null) {
    return [];
  }
  const regime = regimeOf(year);
  const primary = regime.primary(year);
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: regime.primaryDay,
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

/** `date`, moved past a Saturday, Sunday or state holiday (RSA 652:18, II). */
function lastDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(Number(date.slice(0, 4))));
}

const CLOSING_HOUR = cite(
  'RSA 652:20',
  RSA_652,
  "Whenever the election laws require a filing with or an action by an official, such filing or action shall be performed before 5 o'clock in the afternoon of the stipulated day.",
);
const FEE = cite('RSA 655:19-c, I(e)', RSA_655, 'For county officer, $10.');
const PRIMARY_PETITIONS = cite(
  'RSA 655:19-c, III',
  RSA_655,
  'The number of primary petitions to be filed for each office shall be as follows: for governor and United States senator, 200; for representative in Congress, 100; for executive councilor and county officer, 50; for state senator, 20; for state representative, 5.',
);
const WHERE = cite(
  'RSA 655:15, I',
  RSA_655,
  'For the offices of governor, United States senator, representative in Congress, councilor, state senator and county office, the secretary of state.',
);
const WITHDRAWAL = cite(
  'RSA 655:30',
  RSA_655,
  'When a party candidate has duly filed according to law for nomination at a primary election, or other candidate has submitted nomination papers, no withdrawal or declination of the candidate shall be accepted by the secretary of state subsequent to the last dates for filing a declaration of candidacy or the filing of nomination papers except as provided in RSA 655:31 and 655:34.',
);
const PAPERS_SIGNATURES = cite(
  'RSA 655:42, II',
  RSA_655,
  'It shall require the names of 1,500 voters registered in the district to nominate by nomination papers a candidate for United States representative; 750 to nominate a candidate for councilor or state senator; and 150 to nominate a candidate for state representative or county officer.',
);
const INDEPENDENT_FEE = cite(
  'RSA 655:19-c, I',
  RSA_655,
  'Candidates for governor, United States senator, representative to Congress, executive councilor, state senator, county officer, and state representative who file declarations of intent shall pay the administrative assessment in paragraph I and shall meet the requirements of RSA 655:40 through 655:45 for nomination by nomination papers.',
);

function rolledWindowClose(regime: Regime, year: number, holidays: StateHolidays): IsoDate {
  return lastDay(regime.closes(year), holidays);
}

function partyPrimaryTrack(year: number, holidays: StateHolidays): TrackOut {
  const regime = regimeOf(year);
  const closes = computed(rolledWindowClose(regime, year, holidays), {
    ...regime.window,
    citation: `${regime.window.citation}; RSA 652:18, II`,
  });
  return {
    track: 'party_primary',
    opensOn: computed(regime.opens(year), regime.window),
    closesOn: closes,
    closesTime: computed('17:00', CLOSING_HOUR),
    // The primary petitions are filed with the declaration, in place of the assessment.
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: 1000 }, FEE),
    signatures: computed({ kind: 'none' }, FEE),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'fixed', count: 50 }, PRIMARY_PETITIONS),
      },
    ],
    whereToFile: computed('the Secretary of State', WHERE),
    withdrawalDeadline: computed(closes.value, WITHDRAWAL),
  };
}

function independentTrack(year: number, holidays: StateHolidays): TrackOut {
  const regime = regimeOf(year);
  const { supervisors, secretary } = nominationDeadlines(year, holidays);
  return {
    track: 'independent',
    opensOn: computed(regime.opens(year), regime.independentWindow),
    closesOn: computed(rolledWindowClose(regime, year, holidays), regime.independentWindow),
    closesTime: computed('17:00', CLOSING_HOUR),
    petitionOpens: null,
    petitionDue: supervisors,
    fee: computed({ kind: 'fixed', cents: 1000 }, INDEPENDENT_FEE),
    signatures: computed({ kind: 'fixed', count: 150 }, PAPERS_SIGNATURES),
    alternatives: [],
    whereToFile: computed(
      'File the declaration of intent with the Secretary of State. Submit nomination papers to the supervisors of the checklist by 5 p.m. on ' +
        supervisors.value +
        '. File the certified papers with the Secretary of State by 5 p.m. on ' +
        secretary.value +
        '.',
      cite(
        [
          regime.independentWindow.citation,
          supervisors.citation.citation,
          secretary.citation.citation,
        ].join('; '),
        RSA_655,
        [regime.independentWindow.quote, supervisors.citation.quote, secretary.citation.quote].join(
          ' … ',
        ),
        regime.independentWindow.validFrom,
        regime.independentWindow.validTo,
      ),
    ),
    withdrawalDeadline: computed(secretary.value, WITHDRAWAL),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== NH_COUNTY_PARTISAN) {
    throw new RangeError(`nh counties: unknown track set ${office.trackSet}`);
  }
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  // A write-in candidate files nothing before the election, so no write-in track is returned.
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(year, holidays)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(year, holidays)];
  }
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps in the generic order, each with its
// generic `when` and form kinds. A party filer's primary petitions go in with the declaration, so
// their step is anchored to the last filing day with the section that says so. No campaign finance
// registration step: its section was not read (no `register_committee`).
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const PRIMARY_NOMINATES = note(
  cite(
    'RSA 652:5',
    RSA_652,
    '"State primary election" shall mean an election to nominate a candidate for federal, state, or county office or to choose a delegate to a state party convention.',
  ),
);
const PETITIONS_WITH_DECLARATION = note(
  cite(
    'RSA 655:19-c, III',
    RSA_655,
    'Any person otherwise qualified to run for office who chooses not to pay the administrative assessment as prescribed in paragraph I may have his name printed on the primary ballot of any party by filing with the appropriate official the requisite number of primary petitions made by members of the party, together with one written assent to candidacy.',
  ),
);
const PAPERS_SIGNERS = note(
  cite(
    'RSA 655:40',
    RSA_655,
    'Nomination papers shall be signed by such persons only as are registered to vote at the state general election. No voter shall sign more than one nomination paper for each office to be voted for, and no nomination paper shall contain the names of more candidates than there are offices to be filled.',
  ),
);
const DECLARATION = note(
  cite(
    'RSA 655:14',
    RSA_655,
    'The name of any person shall not be printed upon the ballot of any party for a primary unless he or she is a registered member of that party, he or she shall have met the age and domicile qualifications for the office he or she seeks at the time of the general election, he or she meets all the other qualifications at the time of filing, and he or she shall file with the appropriate official between the first Wednesday in June and the Friday of the following week a declaration of candidacy as provided in RSA 655:17.',
  ),
);
const INTENT = note(
  cite(
    'RSA 655:43, II',
    RSA_655,
    'No candidate who intends to run for any state or federal office in the state general election by means of nomination papers shall have his or her name placed on the ballot unless the candidate files a declaration of intent, as provided in RSA 655:17-a or 655:17-b, within the filing deadline required by RSA 655:14-a.',
  ),
);
const LAST_DAY_IN_PERSON = note(
  cite(
    'RSA 655:16',
    RSA_655,
    'Except for those who must file with a town or city clerk, any person who files on the last day of the filing period must do so in person before the secretary of state',
  ),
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

/** The run plans apply from the first filing day of the earliest cycle the fixtures reproduce. */
const RUN_PLAN_VALID_FROM: IsoDate = SERVED_FROM;

function runPlanFor(filer: 'party_primary' | 'independent'): RunPlanTemplate {
  const primary = filer === 'party_primary';
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], primary ? PRIMARY_NOMINATES : null),
      primary
        ? step(
            'collect_signatures',
            'signatures',
            'closes_on',
            ['petition'],
            PETITIONS_WITH_DECLARATION,
          )
        : step('collect_signatures', 'signatures', 'petition_due', ['petition'], PAPERS_SIGNERS),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        primary ? DECLARATION : INTENT,
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], LAST_DAY_IN_PERSON),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read requires a notarized form or a paid notice of candidacy.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const NH_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'sheriff',
  'district-attorney',
  'county-treasurer',
  'county-row-other',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    (filer !== 'party_primary' && filer !== 'independent') ||
    !(NH_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const nhCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [NH_COUNTY_BIENNIAL, NH_COUNTY_FOUR_YEAR, NH_COUNTY_COMMISSION],
  trackSets: [NH_COUNTY_PARTISAN],
  runPlanOfficeTypes: NH_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The state canvass and recount sections were not read: no day results are final is computed
  // (D-322).
  certificationDate: () => null,
  runPlan,
};
