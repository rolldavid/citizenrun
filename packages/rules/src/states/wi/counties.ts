// Wisconsin's counties family part (D-950): the contests, filing tracks, certification and run plans
// of the county offices elected at the spring election (Wis. Stat. 5.02(21)) and at the partisan
// primary and general election of even-numbered years (5.02(12s), 5.02(5)).
//
// - wi_county_board: the county board supervisors, elected at the spring election of
//   even-numbered years (59.10(3)(d); Milwaukee County, 59.10(2)(b)). The spring primary is held
//   only when three or more candidates file (8.11(5)), so it is not a contest.
// - wi_county_executive: the county executives (59.17(1)), elected at the spring election in the
//   year the office's cycle gives. No section read gives each county's year, so an office gets
//   contests only through its result-derived cycle (D-942) and none without one (D-923).
// - wi_county_comptroller: the comptroller of a county of 750,000 or more, elected at the spring
//   election from 2012, every four years (59.20(2)(am)).
// - wi_county_officer_2006: the sheriff, the coroner and the clerk of circuit court, from 2006,
//   every four years (59.20(2)(b), (bm)).
// - wi_county_officer_2008: the county clerk, treasurer, register of deeds and surveyor, from 2008,
//   every four years (59.20(2)(a)).
// - wi_county_da: the district attorneys, from 2008, every four years (978.01(1)).
// - wi_county_spring: nomination papers for the spring election (8.10(2)(a)), with the signature
//   ranges of 8.10(3).
// - wi_county_partisan: party nomination papers (8.15(1)) and independent nomination papers
//   (8.20(8)(a)), with the signature ranges of 8.15(6).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { wiCountyCertification } from '../statutory-certification.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import type { KeyCycleLike } from '../../cycles.ts';
import {
  TUESDAY,
  WEDNESDAY,
  addDays,
  firstWeekdayAfter,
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { statutePage } from './statutes.ts';

export const WI_COUNTY_BOARD = 'wi_county_board';
export const WI_COUNTY_EXECUTIVE = 'wi_county_executive';
export const WI_COUNTY_COMPTROLLER = 'wi_county_comptroller';
export const WI_COUNTY_OFFICER_2006 = 'wi_county_officer_2006';
export const WI_COUNTY_OFFICER_2008 = 'wi_county_officer_2008';
export const WI_COUNTY_DA = 'wi_county_da';
export const WI_COUNTY_SPRING = 'wi_county_spring';
export const WI_COUNTY_PARTISAN = 'wi_county_partisan';

const STATE = 'WI';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

/** The Legislature's page of a section, such as `8.10`. */
function cite(section: string, quote: string, citation: string): Citation {
  return {
    citation,
    sourceUrl: statutePage(section),
    quote,
    validFrom: SERVED_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days.
const SPRING_DAY = cite(
  '5.02',
  '“Spring election” means the election held on the first Tuesday in April to elect judicial, educational and municipal officers, nonpartisan county officers and sewerage commissioners and to express preferences for the person to be the presidential candidate for each party in a year in which electors for president and vice president are to be elected.',
  'Wis. Stat. 5.02(21)',
);
const PRIMARY_DAY = cite(
  '5.02',
  '“Partisan primary” means the primary held the 2nd Tuesday in August to nominate candidates to be voted for at the general election.',
  'Wis. Stat. 5.02(12s)',
);
const GENERAL_DAY = cite(
  '5.02',
  '“General election” means the election held in even-numbered years on the Tuesday after the first Monday in November to elect United States senators, representatives in congress, presidential electors, state senators, representatives to the assembly, district attorneys, state officers other than the state superintendent and judicial officers, and county officers other than supervisors and county executives.',
  'Wis. Stat. 5.02(5)',
);
const SUPERVISORS_ELECTED = cite(
  '59.10',
  'Supervisors are county officers, shall be elected for 2-year terms at the election to be held on the first Tuesday in April in even-numbered years and shall take office on the 3rd Tuesday in April of that year.',
  'Wis. Stat. 59.10(3)(d)',
);
const MILWAUKEE_SUPERVISORS_ELECTED = cite(
  '59.10',
  'For an election that is held in 2016 and thereafter, supervisors shall be elected for 2-year terms at the election to be held on the first Tuesday in April next preceding the expiration of their respective terms, and shall take office on the 3rd Monday in April following their election.',
  'Wis. Stat. 59.10(2)(b)',
);
const EXECUTIVE_ELECTED = cite(
  '59.17',
  'In each county with a population of 750,000 or more, a county executive shall be elected for a 4-year term at the election to be held on the first Tuesday in April of each year in which county supervisors are elected, and shall take office on the first Monday in May following the election.',
  'Wis. Stat. 59.17(1)(a)',
);

/** The template key of Milwaukee County's board, which 59.10(2) governs. */
const MILWAUKEE_BOARD = 'board-of-supervisors-milwaukee';

function cycle(first: number, citation: Citation): KeyCycleLike {
  return { first, every: 4, citation };
}

const COMPTROLLER_CYCLE = cycle(
  2012,
  cite(
    '59.20',
    'Beginning in 2012 and quadrennially thereafter, a comptroller shall be chosen at the spring election by the electors of each county having a population of 750,000 or more for the term of 4 years.',
    'Wis. Stat. 59.20(2)(am)',
  ),
);
const OFFICER_2006_CYCLE = cycle(
  2006,
  cite(
    '59.20',
    'Beginning in 2006 and quadrennially thereafter, a sheriff shall be chosen at the general election by the electors of each county for the term of 4 years.',
    'Wis. Stat. 59.20(2)(b)',
  ),
);
const OFFICER_2008_CYCLE = cycle(
  2008,
  cite(
    '59.20',
    'Beginning in 2008 and quadrennially thereafter, a register of deeds, county clerk, and county treasurer shall be chosen at the general election by the electors of each county for the term of 4 years.',
    'Wis. Stat. 59.20(2)(a)',
  ),
);
const DA_CYCLE = cycle(
  2008,
  cite(
    '978.01',
    'There shall be 71 district attorneys elected for full terms at the general election held in 2008 and quadrennially thereafter.',
    'Wis. Stat. 978.01(1)',
  ),
);

/**
 * The parties whose partisan primary ballots carried county offices, as the Oneida County Clerk
 * published them: the sample ballots of the August 9, 2022 primary and the notices of the August
 * 13, 2024 and August 11, 2026 primaries ("Constitution Party Primary", "Democratic Party
 * Primary", "Libertarian Party Primary", "Republican Party Primary" and, in 2026, "Wisconsin
 * Green Party Primary"). A later year takes the last listed year's parties until a newer notice is
 * read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['constitution', 'democratic', 'libertarian', 'republican']],
  [2024, ['constitution', 'democratic', 'libertarian', 'republican']],
  [2026, ['constitution', 'democratic', 'green', 'libertarian', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`wi counties: no rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The first Tuesday in April (5.02(21)). */
function springDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 4, TUESDAY, 1);
}

/** The 2nd Tuesday in August (5.02(12s)). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

/** The spring election, the only contest: a spring primary is held only when enough file. */
function springContest(year: number, citation: Citation): readonly ContestOut[] {
  return [
    {
      date: springDate(year),
      kind: 'general',
      party: null,
      dateCitation: citation,
      electsOutright: false,
    },
  ];
}

function partisanContests(year: number): readonly ContestOut[] {
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primaryDate(year),
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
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

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case WI_COUNTY_BOARD:
      if (year % 2 !== 0) {
        return [];
      }
      return springContest(
        year,
        office.templateKey === MILWAUKEE_BOARD
          ? MILWAUKEE_SUPERVISORS_ELECTED
          : SUPERVISORS_ELECTED,
      );
    case WI_COUNTY_EXECUTIVE: {
      const derived = cycleOf(office, undefined);
      return derived !== undefined && inCycle(derived, year)
        ? springContest(year, EXECUTIVE_ELECTED)
        : [];
    }
    case WI_COUNTY_COMPTROLLER:
      return inCycle(COMPTROLLER_CYCLE, year) ? springContest(year, SPRING_DAY) : [];
    case WI_COUNTY_OFFICER_2006:
      return inCycle(OFFICER_2006_CYCLE, year) ? partisanContests(year) : [];
    case WI_COUNTY_OFFICER_2008:
      return inCycle(OFFICER_2008_CYCLE, year) ? partisanContests(year) : [];
    case WI_COUNTY_DA:
      return inCycle(DA_CYCLE, year) ? partisanContests(year) : [];
    default:
      return [];
  }
}

// The spring nomination papers (8.10).
const SPRING_PAPERS = cite(
  '8.10',
  'Nomination papers for offices to be filled at the spring election may be circulated no sooner than December 1 preceding the election and may be filed no later than 5 p.m. on the first Tuesday in January preceding the election, or the next day if Tuesday is a holiday, except as authorized in this paragraph.',
  'Wis. Stat. 8.10(2)(a)',
);
const SPRING_FILED = cite(
  '8.10',
  'For county offices, in the office of the county clerk or board of election commissioners.',
  'Wis. Stat. 8.10(6)(b)',
);

// The partisan nomination papers (8.15) and independent nomination papers (8.20).
const PARTY_PAPERS = cite(
  '8.15',
  'Nomination papers may be circulated no sooner than April 15 preceding the general election and may be filed no later than 5 p.m. on June 1 preceding the partisan primary, except as authorized in this subsection.',
  'Wis. Stat. 8.15(1)',
);
const PARTY_FILED = cite(
  '8.15',
  'For county offices, in the office of the county clerk or board of election commissioners.',
  'Wis. Stat. 8.15(8)(b)',
);
const INDEPENDENT_PAPERS = cite(
  '8.20',
  'Nomination papers for independent candidates for any office to be voted upon at a general election, except president, vice president and presidential elector, may be circulated no sooner than April 15 preceding the election and may be filed no later than 5 p.m. on the June 1 preceding the partisan primary, except as authorized in this paragraph.',
  'Wis. Stat. 8.20(8)(a)',
);
const INDEPENDENT_FILED = cite(
  '8.20',
  'Nomination papers shall be filed in the office of the commission for all state offices and the offices of U.S. senator and representative in congress, and in the office of county clerk or board of election commissioners for all county offices.',
  'Wis. Stat. 8.20(7)',
);
const INDEPENDENT_SIGNATURES = cite(
  '8.20',
  'The number of required signatures on nomination papers for independent candidates shall be the same as the number specified in s. 8.15 (6).',
  'Wis. Stat. 8.20(4)',
);

const FIVE_PM = '17:00';
const COUNTY_CLERK = 'the county clerk or board of election commissioners';

/** A signature range of a cited paragraph. */
type Range = { readonly min: number; readonly max: number; readonly citation: Citation };

function range(min: number, max: number, section: string, quote: string, citation: string): Range {
  return { min, max, citation: cite(section, quote, citation) };
}

const SUPERVISOR_OVER_750K = range(
  200,
  400,
  '8.10',
  'For supervisors in counties over 750,000 population, not less than 200 nor more than 400 electors.',
  'Wis. Stat. 8.10(3)(f)',
);
const SUPERVISOR_MIDDLE = range(
  100,
  200,
  '8.10',
  'For supervisors in counties between 100,000 and 750,000 population, not less than 100 nor more than 200 electors, except as provided in sub. (3m).',
  'Wis. Stat. 8.10(3)(g)',
);
const SUPERVISOR_UNDER_100K = range(
  20,
  100,
  '8.10',
  'For supervisors in counties under 100,000 population, not less than 20 nor more than 100 electors.',
  'Wis. Stat. 8.10(3)(h)',
);
const EXECUTIVE_OVER_750K = range(
  2000,
  4000,
  '8.10',
  'For county executives in counties over 750,000 population, not less than 2,000 nor more than 4,000 electors.',
  'Wis. Stat. 8.10(3)(cm)',
);
const EXECUTIVE_MIDDLE = range(
  500,
  1000,
  '8.10',
  'For county executives in counties between 100,000 and 750,000 population, not less than 500 nor more than 1,000 electors.',
  'Wis. Stat. 8.10(3)(d)',
);
const EXECUTIVE_UNDER_100K = range(
  200,
  400,
  '8.10',
  'For county executives in counties under 100,000 population, not less than 200 nor more than 400 electors.',
  'Wis. Stat. 8.10(3)(e)',
);
const COMPTROLLER_RANGE = range(
  500,
  1000,
  '8.10',
  'For comptrollers in counties with a population of at least 750,000, not less than 500 nor more than 1,000 electors.',
  'Wis. Stat. 8.10(3)(cs)',
);
const COUNTY_OFFICE_QUOTE =
  'For county offices, not less than 500 nor more than 1,000 electors in counties over 100,000 population and not less than 200 nor more than 400 electors in counties of 100,000 population or less.';
const DA_QUOTE =
  'For district attorneys, not less than 500 nor more than 1,000 electors in prosecutorial units over 100,000 population and not less than 200 nor more than 400 electors in prosecutorial units of 100,000 population or less.';

const HUNDRED_THOUSAND = 100_000;
const SEVEN_FIFTY_THOUSAND = 750_000;

/**
 * The range of 8.10(3) for a spring office, by its schedule and its county's population; null when
 * the population is not known or sits on a bound the paragraphs leave open (exactly 100,000 or
 * 750,000 for supervisors and executives).
 */
function springRange(office: OfficeRef): Range | null {
  const population = office.population;
  if (population === null) {
    return null;
  }
  switch (office.schedule) {
    case WI_COUNTY_BOARD:
      // 8.10(3m) lets a county of 100,000 to 750,000 lower the range by ordinance (D-330).
      return population > SEVEN_FIFTY_THOUSAND
        ? SUPERVISOR_OVER_750K
        : population > HUNDRED_THOUSAND && population < SEVEN_FIFTY_THOUSAND
          ? SUPERVISOR_MIDDLE
          : population < HUNDRED_THOUSAND
            ? SUPERVISOR_UNDER_100K
            : null;
    case WI_COUNTY_EXECUTIVE:
      return population > SEVEN_FIFTY_THOUSAND
        ? EXECUTIVE_OVER_750K
        : population > HUNDRED_THOUSAND && population < SEVEN_FIFTY_THOUSAND
          ? EXECUTIVE_MIDDLE
          : population < HUNDRED_THOUSAND
            ? EXECUTIVE_UNDER_100K
            : null;
    case WI_COUNTY_COMPTROLLER:
      return population >= SEVEN_FIFTY_THOUSAND ? COMPTROLLER_RANGE : null;
    default:
      return null;
  }
}

/** The range of 8.15(6)(dm) or (e), by the county's (or prosecutorial unit's) population. */
function partisanRange(office: OfficeRef): Range | null {
  const population = office.population;
  if (population === null) {
    return null;
  }
  const da = office.officeTypeId === 'district-attorney';
  const over = population > HUNDRED_THOUSAND;
  return range(
    over ? 500 : 200,
    over ? 1000 : 400,
    '8.15',
    da ? DA_QUOTE : COUNTY_OFFICE_QUOTE,
    da ? 'Wis. Stat. 8.15(6)(dm)' : 'Wis. Stat. 8.15(6)(e)',
  );
}

function signaturesOf(found: Range | null, citation?: Citation): Computed<SignatureRule> | null {
  if (found === null) {
    return null;
  }
  return computed(
    { kind: 'range', min: found.min, max: found.max } as const,
    citation ?? found.citation,
  );
}

/** A deadline moved by 990.001(4)(b) and (c), or by 8.10(2)(a)'s "the next day". */
function rolled(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(yearOf(date)));
}

function springTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const closes = rolled(nthWeekdayOfMonth(year, 1, TUESDAY, 1), holidays);
  return {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: computed(closes, SPRING_PAPERS),
    closesTime: computed(FIVE_PM, SPRING_PAPERS),
    petitionOpens: computed(`${String(year - 1)}-12-01`, SPRING_PAPERS),
    petitionDue: computed(closes, SPRING_PAPERS),
    // Nomination-paper filing; no filing fee is required for a county office.
    fee: computed({ kind: 'none' }, SPRING_PAPERS),
    signatures: signaturesOf(springRange(office)),
    alternatives: [],
    whereToFile: computed(COUNTY_CLERK, SPRING_FILED),
    withdrawalDeadline: null,
  };
}

function partisanTrack(
  kind: 'party_primary' | 'independent',
  office: OfficeRef,
  year: number,
  holidays: StateHolidays,
): TrackOut {
  const independent = kind === 'independent';
  const papers = independent ? INDEPENDENT_PAPERS : PARTY_PAPERS;
  const closes = rolled(`${String(year)}-06-01`, holidays);
  return {
    track: kind,
    opensOn: null,
    closesOn: computed(closes, papers),
    closesTime: computed(FIVE_PM, papers),
    petitionOpens: computed(`${String(year)}-04-15`, papers),
    petitionDue: computed(closes, papers),
    fee: computed({ kind: 'none' }, papers),
    signatures: signaturesOf(
      partisanRange(office),
      independent ? INDEPENDENT_SIGNATURES : undefined,
    ),
    alternatives: [],
    whereToFile: computed(COUNTY_CLERK, independent ? INDEPENDENT_FILED : PARTY_FILED),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  if (office.trackSet === WI_COUNTY_SPRING) {
    return contest.kind === 'general' ? [springTrack(office, year, holidays)] : [];
  }
  if (office.trackSet === WI_COUNTY_PARTISAN) {
    if (contest.kind === 'primary') {
      return [partisanTrack('party_primary', office, year, holidays)];
    }
    if (contest.kind === 'general') {
      return [partisanTrack('independent', office, year, holidays)];
    }
  }
  return [];
}

// 7.70(3)(a): the Elections Commission canvasses the state offices (5.02(23) names the district
// attorney) by the 3rd Wednesday after a partisan primary and by December 1 after a general
// election. 7.60 gives the county board of canvassers no day by which it certifies county offices.
const STATE_CANVASS = cite(
  '7.70',
  'Except for a presidential election, the chairperson of the commission or a designee of the chairperson appointed by the chairperson to canvass a specific election shall publicly canvass the returns and make his or her certifications and determinations on or before the 2nd Tuesday following a spring primary; the 15th day of May following a spring election; the 3rd Wednesday following a partisan primary; the first day of December following a general election; the 2nd Thursday following a special primary; or within 18 days after any special election.',
  'Wis. Stat. 7.70(3)(a)',
);

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.officeTypeId !== 'district-attorney') {
    return wiCountyCertification(contest);
  }
  if (contest.kind === 'primary') {
    return computed(addDays(firstWeekdayAfter(contest.date, WEDNESDAY), 14), STATE_CANVASS);
  }
  if (contest.kind === 'general') {
    return computed(`${String(yearOf(contest.date))}-12-01`, STATE_CANVASS);
  }
  return null;
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, and the sections a county candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const ELIGIBLE = noteOf(
  cite(
    '59.20',
    'No person may file nomination papers as a candidate for, have his or her name placed on a ballot for election to, or hold a county elective office who is not an elector of the county.',
    'Wis. Stat. 59.20(1)',
  ),
);
const SUPERVISOR_ELIGIBLE = noteOf(
  cite(
    '59.20',
    'No person may file nomination papers as a candidate for, have his or her name placed on a ballot for election to, or hold the office of county supervisor who is not an elector of the supervisory district from which he or she is chosen.',
    'Wis. Stat. 59.20(1)',
  ),
);
const DA_ELIGIBLE = noteOf(
  cite(
    '978.02',
    'No person is eligible to hold the office of district attorney unless he or she is licensed to practice law in this state and resides in the prosecutorial unit from which he or she was elected.',
    'Wis. Stat. 978.02',
  ),
);
const PARTY_LINE = noteOf(
  cite(
    '8.15',
    'A candidate may not run in more than one party primary at the same time.',
    'Wis. Stat. 8.15(7)',
  ),
);
const INDEPENDENT_LINE = noteOf(
  cite(
    '8.20',
    'Independent nominations may be made for any office to be voted for at any general or partisan special election.',
    'Wis. Stat. 8.20(1)',
  ),
);
const DECLARATION = noteOf(
  cite(
    '8.21',
    'Each candidate, except a candidate for presidential elector under s. 8.20 (2) (d), shall file a declaration of candidacy, no later than the latest time provided for filing nomination papers under s. 8.10 (2) (a), 8.15 (1), 8.20 (8) (a) or 8.50 (3) (a), or the time provided under s. 8.16 (2) or 8.35 (2) (c).',
    'Wis. Stat. 8.21(1)',
  ),
);
const REGISTRATION = noteOf(
  cite(
    '11.0202',
    'Each candidate, through his or her candidate committee, shall file a registration statement with the commission giving the information required under s. 11.0203 as soon as practicable after the individual qualifies as a candidate under s. 11.0101 (1).',
    'Wis. Stat. 11.0202(1)(a)',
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

type Filer = 'party_primary' | 'independent' | 'nonpartisan';

function eligibilityOf(officeTypeId: string): Note {
  return officeTypeId === 'district-attorney'
    ? DA_ELIGIBLE
    : officeTypeId === 'county-commission'
      ? SUPERVISOR_ELIGIBLE
      : ELIGIBLE;
}

function runPlanFor(officeTypeId: string, filer: Filer): RunPlanTemplate {
  const papers =
    filer === 'nonpartisan'
      ? SPRING_PAPERS
      : filer === 'independent'
        ? INDEPENDENT_PAPERS
        : PARTY_PAPERS;
  const filed =
    filer === 'nonpartisan'
      ? SPRING_FILED
      : filer === 'independent'
        ? INDEPENDENT_FILED
        : PARTY_FILED;
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], eligibilityOf(officeTypeId)),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'nonpartisan' ? null : filer === 'independent' ? INDEPENDENT_LINE : PARTY_LINE,
      ),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], noteOf(papers)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], DECLARATION),
      step('register_committee', 'always', null, ['finance_registration'], REGISTRATION),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], noteOf(filed)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const WI_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-row-other',
] as const;

/**
 * The filers each office type's offices have: supervisors and executives file for the spring
 * election; the other offices for the partisan primary or as independents, and the comptroller
 * (`county-row-other`) for the spring election.
 */
function filersOf(officeTypeId: string): readonly Filer[] {
  switch (officeTypeId) {
    case 'county-commission':
    case 'county-executive':
      return ['nonpartisan'];
    case 'county-row-other':
      return ['party_primary', 'independent', 'nonpartisan'];
    default:
      return ['party_primary', 'independent'];
  }
}

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !(WI_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    !(filersOf(officeTypeId) as readonly string[]).includes(filer) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return runPlanFor(officeTypeId, filer as Filer);
}

export const wiCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [
    WI_COUNTY_BOARD,
    WI_COUNTY_EXECUTIVE,
    WI_COUNTY_COMPTROLLER,
    WI_COUNTY_OFFICER_2006,
    WI_COUNTY_OFFICER_2008,
    WI_COUNTY_DA,
  ],
  trackSets: [WI_COUNTY_SPRING, WI_COUNTY_PARTISAN],
  runPlanOfficeTypes: WI_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
