// West Virginia's counties family part (D-950, D-951): the contests, filing tracks, county pay and
// run plans of the county offices the constitution and W. Va. Code § 3-1-17(b) make elective: the
// county commission, the clerks of the county commission and of the circuit court, the sheriff,
// the prosecuting attorney, the assessor and the surveyor of lands. Every one of them is nominated
// at the party primary of the second Tuesday in May and elected at the November general of an even
// year; which even years an office is elected in follows from its template's stagger groups
// (PIPE-expand step 8). W. Va. Code § 7-7-4 fixes the salaries of every county office but the
// surveyor by the county's class, and § 7-7-3 sets the class from the county's assessed valuation
// of all property classes, published annually by the West Virginia Tax Division in Classified
// Assessed Valuations & Taxes Levied.
import { writeInRecipient, writeInPlan } from './write-in.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  SATURDAY,
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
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
  TrackKind,
  TrackOut,
} from '../../types.ts';

export const WV_COUNTY_PARTISAN = 'wv_county_partisan';

const STATE = 'WV';

// The Legislature's own copies of the West Virginia Code, one page per section, and the
// Secretary of State's candidate guides.
const code = (section: string): string => `https://code.wvlegislature.gov/${section}/`;
/** The Secretary of State's 2026 Running for Office Guide. */
const GUIDE_2026 = 'https://sos.wv.gov/media/468/download?inline=';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2018-01-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom = SERVED_FROM,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = cite(
  'W. Va. Code § 3-5-1',
  code('3-5-1'),
  'Primary elections shall be held at the voting place in each of the voting precincts in the state, for the purposes set forth in this article, on the second Tuesday in May 1986 and in each second year thereafter.',
);
const GENERAL_DAY = cite(
  'W. Va. Code § 3-1-31(a)',
  code('3-1-31'),
  'General elections shall be held in the several election precincts of the state on the Tuesday next after the first Monday in November of each even year.',
);
const FILING_PERIOD = cite(
  'W. Va. Code § 3-5-7(c)',
  code('3-5-7'),
  'The certificate of announcement shall be filed with the proper officer not earlier than the second Monday in January before the primary election day and not later than the last Saturday in January before the primary election day and must be received before midnight, eastern standard time, of that day or, if mailed, shall be postmarked by the United States Postal Service before that hour.',
);
const WHERE_ANNOUNCEMENT = cite(
  'W. Va. Code § 3-5-7(b)(2)',
  code('3-5-7'),
  'Candidates for an office or political position to be filled by the voters of a single county or a subdivision of a county, except for candidates for the House of Delegates, State Senate, circuit judge or family court judge, shall file a certificate of announcement with the clerk the county commission.',
);
const SALARY_FEE = cite(
  'W. Va. Code § 3-5-8(a)(4)',
  code('3-5-8'),
  'A candidate for sheriff, prosecuting attorney, circuit clerk, county clerk, assessor, member of the county commission and magistrate shall pay a fee equivalent to one percent of the annual salary, excluding any additional compensation or commission of the office for which the candidate announces.',
);
const OTHER_FEE = cite(
  'W. Va. Code § 3-5-8(a)(4)',
  code('3-5-8'),
  'A candidate for any other county office shall pay a fee of $10',
);
const PETITION_IN_LIEU = cite(
  'W. Va. Code § 3-5-8a',
  code('3-5-8a'),
  'The number of required signatures shall be four qualified voters for each whole dollar of the filing fee: Provided, That the filing fee shall be waived, in whole and not in part.',
);
const PRIMARY_WITHDRAWAL = cite(
  'W. Va. Code § 3-5-11(b)(1)',
  code('3-5-11'),
  'The notarized statement of withdrawal must be received by the same officer with whom the certificate of announcement was filed by the close of business of that officer not later than the third Tuesday following the close of the candidate filing period.',
);
const GENERAL_WITHDRAWAL = cite(
  'W. Va. Code § 3-5-11(b)(2)',
  code('3-5-11'),
  'The notarized statement of withdrawal must be received by the same officer with whom the certificate of announcement was filed by the close of business of that officer not later than 84 days before the general election.',
);
const NOMINATION_CERTIFICATE = cite(
  'W. Va. Code § 3-5-24(a)',
  code('3-5-24'),
  'All certificates nominating candidates for office under section twenty-three of this article shall be filed not later than August 1 preceding the November general election',
);
const NEXT_BUSINESS_DAY = cite(
  'W. Va. Code § 2-2-1(e)',
  code('2-2-1'),
  'If any applicable provision of this code or any legislative rule or other administrative rule or regulation promulgated pursuant to the provisions of this code designates a particular date on, before or after which an act, event, default or omission is required or allowed to occur, and if the particular date designated falls on a Saturday, Sunday, legal holiday, or designated day off, then the date on which the act, event, default or omission is required or allowed to occur is the next day that is not a Saturday, Sunday, legal holiday, or designated day off.',
);
const WHERE_CERTIFICATE = cite(
  'W. Va. Code § 3-5-24(b)(2)',
  code('3-5-24'),
  'In the case of all candidates for county and magisterial district offices, including all offices to be filled by the voters of a single county, with the clerk of the county commission',
);
const CERTIFICATE_SIGNATURES = cite(
  'W. Va. Code § 3-5-23(c)',
  code('3-5-23'),
  'The number of signatures shall be equal to not less than one percent of the entire vote cast at the last preceding general election for the office in the state, district, county, or other political division for which the nomination is to be made, but in no event shall the number be less than 25.',
);
const CERTIFICATE_FEE = cite(
  'W. Va. Code § 3-5-24(c)',
  code('3-5-24'),
  'Each candidate shall pay the filing fee required by section eight of this article, at the time of the filing of the nomination certificate.',
);
const WRITE_IN = cite(
  'W. Va. Code § 3-6-4a(c)(1)',
  code('3-6-4a'),
  'Except as provided in subdivision (2) of this subsection, the certificate of announcement for any office shall be received no later than the close of business on the forty-ninth day before the election at which the office is to be filled;',
);
const WRITE_IN_NO_FEE = cite(
  'W. Va. Code § 3-6-4a',
  GUIDE_2026,
  'Write-in candidates are not required to pay a filing fee or collect signatures.',
);
const WRITE_IN_DAYS = 49;
const GENERAL_WITHDRAWAL_DAYS = 84;

/** The statewide political parties whose primary ballots carry the county offices. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The template key of the surveyor of lands, whose filing fee is the $10 of "any other county office". */
const SURVEYOR_KEY = 'surveyor';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`wv counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, kind: 'schedule' | 'track set'): void {
  if (id !== WV_COUNTY_PARTISAN) {
    throw new RangeError(`wv counties: unknown ${kind} ${id}`);
  }
}

/** The primary: the second Tuesday in May of an even year (§ 3-5-1). */
function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 2);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(office.schedule, 'schedule');
  if (year % 2 !== 0) {
    return [];
  }
  const primary = primaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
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
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

/** The filing fee of § 3-5-8(a)(4): one percent of the salary, or $10 for the surveyor. */
function fee(office: OfficeRef, citation: 'announcement' | 'certificate'): Computed<FeeRule> {
  if (office.templateKey === SURVEYOR_KEY) {
    return computed({ kind: 'fixed', cents: 1000 } as const, OTHER_FEE);
  }
  return computed(
    { kind: 'percent_of_annual_pay', percent: 1 } as const,
    citation === 'announcement' ? SALARY_FEE : CERTIFICATE_FEE,
  );
}

function feeAlternatives(office: OfficeRef): TrackOut['alternatives'] {
  if (office.templateKey === SURVEYOR_KEY) {
    return [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed<SignatureRule>({ kind: 'fixed', count: 40 }, PETITION_IN_LIEU),
      },
    ];
  }
  return [];
}

/**
 * The certificate of announcement for the primary (§ 3-5-7(c)): from the second Monday in January to
 * midnight on the last Saturday in January. The section names the Saturday itself and keeps the
 * county clerk's office open on it, so the closing day is not moved off the weekend; the opening
 * Monday falls from January 8 to 14, on which no legal holiday of § 2-2-1 falls.
 */
function partyPrimaryTrack(office: OfficeRef, year: number): TrackOut {
  const closesOn = nthWeekdayOfMonth(year, 1, SATURDAY, -1);
  // The third Tuesday after the Saturday the filing period closes on (§ 3-5-11(b)(1)).
  const withdrawal = addDays(closesOn, 3 + 14);
  return {
    track: 'party_primary',
    opensOn: computed(nthWeekdayOfMonth(year, 1, MONDAY, 2), FILING_PERIOD),
    closesOn: computed(closesOn, FILING_PERIOD),
    closesTime: computed('23:59', FILING_PERIOD),
    petitionOpens: null,
    petitionDue: null,
    fee: fee(office, 'announcement'),
    signatures: computed({ kind: 'none' } as const, FILING_PERIOD),
    alternatives: feeAlternatives(office),
    whereToFile: computed('the clerk of the county commission', WHERE_ANNOUNCEMENT),
    withdrawalDeadline: computed(withdrawal, PRIMARY_WITHDRAWAL),
  };
}

/**
 * The nomination certificate of a candidate with no party organization (§§ 3-5-23, 3-5-24), due
 * August 1 before the general and moved to the next day that is not a Saturday, Sunday or legal
 * holiday by § 2-2-1(e).
 */
function independentTrack(office: OfficeRef, general: IsoDate, holidays: StateHolidays): TrackOut {
  const year = Number(general.slice(0, 4));
  const unrolled: IsoDate = `${String(year)}-08-01`;
  const closesOn = roll(unrolled, 'next_business_day', holidays(year));
  const due = computed(
    closesOn,
    closesOn === unrolled ? NOMINATION_CERTIFICATE : NEXT_BUSINESS_DAY,
  );
  return {
    track: 'independent',
    opensOn: null,
    closesOn: due,
    closesTime: null,
    petitionOpens: null,
    petitionDue: due,
    fee: fee(office, 'certificate'),
    signatures: computed(
      { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' } as const,
      CERTIFICATE_SIGNATURES,
    ),
    alternatives: feeAlternatives(office),
    whereToFile: computed('the clerk of the county commission', WHERE_CERTIFICATE),
    withdrawalDeadline: computed(daysBefore(general, GENERAL_WITHDRAWAL_DAYS), GENERAL_WITHDRAWAL),
  };
}

/**
 * The write-in candidate's certificate of announcement for the general (§ 3-6-4a(c)(1)), due by the
 * close of business on the forty-ninth day before it: always a Tuesday from September 14 to 20, on
 * which no legal holiday of § 2-2-1 falls. § 3-6-4a admits no write-in candidate for a party
 * nomination, so the primary has none.
 */
function writeInTrack(office: OfficeRef, general: IsoDate): TrackOut {
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(daysBefore(general, WRITE_IN_DAYS), WRITE_IN),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' } as const, WRITE_IN_NO_FEE),
    signatures: computed({ kind: 'none' } as const, WRITE_IN_NO_FEE),
    alternatives: [],
    whereToFile: (WV_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(office.officeTypeId)
      ? writeInRecipient(general, 'the clerk of the county commission', WHERE_ANNOUNCEMENT)
      : null,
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
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(office, year)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(office, contest.date, holidays), writeInTrack(office, contest.date)];
  }
  return [];
}

// County pay (D-317). § 7-7-4(2) and (4) fix the salaries of the county commissioners, sheriff,
// county clerk, circuit clerk, assessor and prosecuting attorney for each class of county; the
// schedule in force on July 1 of the year is the year's. § 7-7-4a pays a full-time prosecuting
// attorney of a Class VI to X county at the Class V rate, so a prosecuting attorney there is given
// no amount.
type CountyClass = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

/** Salary columns of § 7-7-4, by the template key of the office. */
const PAY_COLUMNS = {
  'county-commission': 0,
  'berkeley-county-commission': 0,
  'jefferson-county-commission': 0,
  sheriff: 1,
  'county-clerk': 2,
  'circuit-clerk': 3,
  assessor: 4,
  'prosecuting-attorney': 5,
} as const;

type PayColumn = (typeof PAY_COLUMNS)[keyof typeof PAY_COLUMNS];

/** One schedule: for each class I to X, the commissioner's, sheriff's, county clerk's, circuit clerk's, assessor's and prosecuting attorney's salaries in dollars. */
type Schedule = {
  readonly from: IsoDate;
  readonly citation: Citation;
  readonly rows: readonly (readonly [number, number, number, number, number, number])[];
};

const SALARY_SCHEDULES =
  '(1) The increased salaries to be paid to the county commissioners and the other elected county officials described in this section on and after July 1, 2014, on and after July 1, 2022, and on and after July 1, 2026, are set out in subsections (2) and (4) of this section.';

const SALARIES_2022: Schedule = {
  from: '2022-07-01',
  citation: cite('W. Va. Code § 7-7-4(2), (4)', code('7-7-4'), SALARY_SCHEDULES, '2022-07-01'),
  rows: [
    [45535, 56793, 68302, 68302, 56793, 119011],
    [44722, 55979, 67489, 67489, 55979, 116301],
    [43909, 55573, 65863, 65863, 55573, 113590],
    [43096, 55166, 65485, 65485, 55166, 110880],
    [42282, 54760, 65050, 65050, 54760, 108170],
    [34965, 54353, 60984, 60984, 53853, 73181],
    [34151, 53946, 60171, 60171, 53446, 69928],
    [30899, 53540, 59358, 59358, 52940, 66675],
    [30085, 53133, 58544, 58544, 52533, 61797],
    [24394, 48661, 52040, 52040, 47811, 56918],
  ],
};

const SALARIES_2026: Schedule = {
  from: '2026-07-01',
  citation: cite('W. Va. Code § 7-7-4(2), (4)', code('7-7-4'), SALARY_SCHEDULES, '2026-07-01'),
  rows: [
    [47812, 59633, 71717, 71717, 59633, 124962],
    [46958, 58778, 70863, 70863, 58778, 122116],
    [46104, 58352, 69156, 69156, 58352, 119270],
    [45251, 57924, 68759, 68759, 57924, 116424],
    [44396, 57498, 68303, 68303, 57498, 113579],
    [36713, 57071, 64033, 64033, 56546, 76840],
    [35859, 56643, 63180, 63180, 56118, 73424],
    [32444, 55167, 62326, 62326, 55587, 70009],
    [31589, 55790, 61471, 61471, 55160, 64887],
    [25614, 51094, 54642, 54642, 50202, 59764],
  ],
};

const SCHEDULES: readonly Schedule[] = [SALARIES_2022, SALARIES_2026];

/** The West Virginia Tax Division's 2026 Tax Year / FY 2026-2027 Classified Assessed Valuations PDF. */
const TAX_VALUATIONS_2026 =
  'https://tax.wv.gov/Documents/PropertyTax/Classified-Assessed-Valuations-Taxes-Levied-2026.pdf';

/**
 * Each county's statutory class under W. Va. Code § 7-7-3(a), keyed by 5-digit county FIPS GEOID,
 * derived from the West Virginia Tax Division's 2026 Tax Year Classified Assessed Valuations
 * (All Property, Total Assessed Valuations, pp. 15-16; state total $132,412,116,689).
 */
const COUNTY_VALUATION_ROWS: readonly (readonly [string, string, CountyClass, string])[] = [
  ['54001', 'Barbour', 3, '$1,282,021,906'],
  ['54003', 'Berkeley', 1, '$10,193,946,527'],
  ['54005', 'Boone', 3, '$1,030,487,557'],
  ['54007', 'Braxton', 4, '$988,017,408'],
  ['54009', 'Brooke', 2, '$1,574,006,144'],
  ['54011', 'Cabell', 1, '$5,110,824,556'],
  ['54013', 'Calhoun', 6, '$549,831,228'],
  ['54015', 'Clay', 8, '$362,687,908'],
  ['54017', 'Doddridge', 3, '$1,470,257,383'],
  ['54019', 'Fayette', 1, '$2,022,208,607'],
  ['54021', 'Gilmer', 7, '$454,418,774'],
  ['54023', 'Grant', 3, '$1,315,676,669'],
  ['54025', 'Greenbrier', 1, '$2,744,241,528'],
  ['54027', 'Hampshire', 2, '$1,797,010,517'],
  ['54029', 'Hancock', 3, '$1,420,509,525'],
  ['54031', 'Hardy', 3, '$1,265,339,273'],
  ['54033', 'Harrison', 1, '$5,466,916,538'],
  ['54035', 'Jackson', 1, '$2,035,559,292'],
  ['54037', 'Jefferson', 1, '$6,476,524,292'],
  ['54039', 'Kanawha', 1, '$11,533,786,759'],
  ['54041', 'Lewis', 3, '$1,490,455,355'],
  ['54043', 'Lincoln', 6, '$583,180,232'],
  ['54045', 'Logan', 2, '$1,549,005,917'],
  ['54047', 'McDowell', 5, '$689,310,726'],
  ['54049', 'Marion', 1, '$3,436,326,205'],
  ['54051', 'Marshall', 1, '$7,038,307,820'],
  ['54053', 'Mason', 2, '$1,561,444,592'],
  ['54055', 'Mercer', 1, '$2,902,114,605'],
  ['54057', 'Mineral', 3, '$1,399,297,345'],
  ['54059', 'Mingo', 4, '$929,150,317'],
  ['54061', 'Monongalia', 1, '$7,856,023,056'],
  ['54063', 'Monroe', 4, '$859,476,965'],
  ['54065', 'Morgan', 2, '$1,558,398,970'],
  ['54067', 'Nicholas', 3, '$1,406,288,044'],
  ['54069', 'Ohio', 1, '$3,490,127,493'],
  ['54071', 'Pendleton', 4, '$791,791,808'],
  ['54073', 'Pleasants', 5, '$661,683,605'],
  ['54075', 'Pocahontas', 3, '$1,082,340,415'],
  ['54077', 'Preston', 2, '$1,997,256,330'],
  ['54079', 'Putnam', 1, '$4,809,014,789'],
  ['54081', 'Raleigh', 1, '$4,146,254,175'],
  ['54083', 'Randolph', 2, '$1,780,384,786'],
  ['54085', 'Ritchie', 3, '$1,151,512,752'],
  ['54087', 'Roane', 4, '$795,873,730'],
  ['54089', 'Summers', 4, '$883,109,142'],
  ['54091', 'Taylor', 3, '$1,257,617,717'],
  ['54093', 'Tucker', 3, '$1,095,858,782'],
  ['54095', 'Tyler', 1, '$2,420,377,570'],
  ['54097', 'Upshur', 3, '$1,342,614,088'],
  ['54099', 'Wayne', 2, '$1,722,252,826'],
  ['54101', 'Webster', 6, '$518,784,989'],
  ['54103', 'Wetzel', 1, '$3,566,347,262'],
  ['54105', 'Wirt', 8, '$324,759,729'],
  ['54107', 'Wood', 1, '$5,176,638,418'],
  ['54109', 'Wyoming', 3, '$1,044,463,743'],
];

const COUNTY_CLASSES: ReadonlyMap<
  string,
  { readonly class: CountyClass; readonly citation: Citation }
> = new Map(
  COUNTY_VALUATION_ROWS.map(([geoid, county, countyClass, assessed]) => [
    geoid,
    {
      class: countyClass,
      citation: cite(
        `W. Va. Code § 7-7-3(a); WV Tax Division, Classified Assessed Valuations 2026 (${county} County: ${assessed})`,
        TAX_VALUATIONS_2026,
        `${county.toUpperCase()} Total Assessed Valuations ${assessed}`,
        '2026-07-01',
      ),
    },
  ]),
);

/** The § 7-7-4 salary of an office in a county of `countyClass` in `year`, in dollars, or null. */
export function wvClassSalary(
  templateKey: string,
  countyClass: CountyClass,
  year: number,
): { readonly dollars: number; readonly citation: Citation } | null {
  const column: PayColumn | undefined = (PAY_COLUMNS as Record<string, PayColumn>)[templateKey];
  if (column === undefined) {
    return null;
  }
  if (column === PAY_COLUMNS['prosecuting-attorney'] && countyClass > 5) {
    return null;
  }
  const julyFirst: IsoDate = `${String(year)}-07-01`;
  const schedule = SCHEDULES.filter((s) => s.from <= julyFirst).at(-1);
  const dollars = schedule?.rows[countyClass - 1]?.[column];
  if (schedule === undefined || dollars === undefined) {
    return null;
  }
  return { dollars, citation: schedule.citation };
}

function countyPay(
  office: OfficeRef,
  year: number,
): ReturnType<NonNullable<StateRulesPart['countyPay']>> {
  if (office.countyGeoid === null) {
    return null;
  }
  const known = COUNTY_CLASSES.get(office.countyGeoid);
  if (known === undefined) {
    return null;
  }
  const julyFirst: IsoDate = `${String(year)}-07-01`;
  if (julyFirst < known.citation.validFrom) {
    return null;
  }
  const salary = wvClassSalary(office.templateKey, known.class, year);
  if (salary === null) {
    return null;
  }
  return computed({ amountCents: salary.dollars * 100, period: 'year' as const }, salary.citation);
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when` and form kinds.
// A candidate with no party organization files the nomination certificate, with its signatures, with
// the certificate of announcement by August 1, so the signature step is anchored to closes_on with
// the rule that sets it. No section read gives the campaign committee's registration a deadline, so
// the plan has no register_committee step.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const PARTY_NOMINATION = cite(
  'W. Va. Code § 3-5-4(a)',
  code('3-5-4'),
  'At each primary election, the candidate or candidates of each political party for all offices to be filled at the ensuing general election by the voters of the entire state, of each congressional district, of each state senatorial district, of each delegate district, and of each county in the state shall be nominated by the voters of the different political parties, except that no presidential elector shall be nominated at a primary election.',
);
const FEE_WITH_FILING = cite(
  'W. Va. Code § 3-5-8(b)',
  code('3-5-8'),
  'Candidates shall pay the filing fee to the election official with whom the certificate of announcement is filed according to the provisions of section seven of this article at the time of filing their certificates of announcement and no certificate of announcement shall be received until the filing fee is paid.',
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

const RUN_PLAN_VALID_FROM: IsoDate = SERVED_FROM;

function runPlanFor(filer: TrackKind): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step(
        'choose_ballot_line',
        'partisan',
        null,
        [],
        filer === 'party_primary' ? note(PARTY_NOMINATION) : null,
      ),
      step(
        'collect_signatures',
        'signatures',
        'closes_on',
        ['petition'],
        note(NOMINATION_CERTIFICATE),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], note(FEE_WITH_FILING)),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        note(filer === 'party_primary' ? WHERE_ANNOUNCEMENT : WHERE_CERTIFICATE),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const WV_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-clerk',
  'county-row-other',
  'sheriff',
  'district-attorney',
  'county-assessor',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent']);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === 'write_in' &&
    (WV_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)
  )
    return writeInPlan(on);
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(WV_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < RUN_PLAN_VALID_FROM
  ) {
    return null;
  }
  return runPlanFor(filer);
}

export const wvCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [WV_COUNTY_PARTISAN],
  trackSets: [WV_COUNTY_PARTISAN],
  runPlanOfficeTypes: WV_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // The canvass begins on the fifth day after the election, excluding Sundays, and the results are
  // declared when it ends, which no rule read dates (D-322).
  certificationDate: () => null,
  runPlan,
  countyPay: ({ office, year }) => countyPay(office, year),
};
