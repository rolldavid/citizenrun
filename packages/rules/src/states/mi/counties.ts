// Michigan's counties family part (D-950): the boards of commissioners, the county executives and
// the county officers of MCL 168.200 (clerk, treasurer, register of deeds, prosecuting attorney,
// sheriff, drain commissioner and surveyor). The Democratic and Republican parties nominate at the
// August primary (MCL 168.192) and the November general election elects. The county officers and
// the executives are on one schedule that gives every even year; which years an office is elected
// in follows from its template's stagger group (PIPE-expand step 8). The commissioners are elected
// for four years from the 2024 general (MCL 46.410(2)), so their schedule gives 2024 and every
// fourth year after. A party candidate files a nominating petition, or the $100 fee in its place,
// with the county clerk by 4 p.m. of the fifteenth Tuesday before the August primary (MCL 168.193,
// 46.411); a candidate without party affiliation files a qualifying petition by 4 p.m. of the 110th
// day before the general (MCL 168.590c); a write-in candidate files a declaration of intent by
// 4 p.m. on the second Friday before the election (MCL 168.737a). The board of county canvassers
// concludes the canvass by the fourteenth day after the election (MCL 168.822(1)). Each county board
// or its compensation commission sets the officers' pay (MCL 46.415, 45.471), so the template's
// `county_pay` is local and this part gives no `countyPay` (D-317).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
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
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { writeInPlan } from './write-in-plan.ts';

const STATE = 'MI';

/** The county officers and the county executives: each party's August primary and the general of every even year. */
export const MI_COUNTY_PARTISAN = 'mi_county_partisan';
/** The county commissioners: the August primary and the general of 2024 and every fourth year after. */
export const MI_COUNTY_COMMISSION = 'mi_county_commission';

/** The parties that nominate at the August primary; the others nominate by caucus or convention. */
export const MI_COUNTY_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const MI_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-row-other',
] as const;

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The first general of the commissioners' four-year terms (MCL 46.410(2)). */
const COMMISSION_FIRST_YEAR = 2024;
const EVERY_FOURTH = 4;
const AUGUST = 8;
const FIFTEEN_TUESDAYS = 105;
const QUALIFYING_DAYS_BEFORE = 110;
const SECOND_FRIDAY_BEFORE = 11;
const WITHDRAWAL_DAYS_AFTER = 3;
const CANVASS_DAYS_AFTER = 14;
const FOUR_PM = '16:00';
const FEE_CENTS = 10_000;
const RULES_FROM: IsoDate = '2022-01-01';
/** 2021 PA 122, which gave the commissioners four-year terms, took effect on March 30, 2022. */
const PA_122_FROM: IsoDate = '2022-03-30';

const MCL = (section: string): string =>
  `https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-${section}`;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = RULES_FROM,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

const COUNTY_PRIMARY = cite(
  'MCL 168.192',
  MCL('168-192'),
  'A general primary election of all political parties shall be held in every county of this state on the Tuesday succeeding the first Monday in August preceding the general November election at which the officers named in section 191 of this act are to be elected',
);
const GENERAL = cite(
  'MCL 168.641(1)(c)',
  MCL('168-641'),
  '(c) The November regular election date, which is the first Tuesday after the first Monday in November.',
);
const COMMISSION_TERM = cite(
  'MCL 46.410(2)',
  MCL('46-410'),
  'The term of office of each commissioner elected at or after the 2024 general November election is 4 years.',
  PA_122_FROM,
);

// The county officers' papers (MCL 168.193, 168.194); the county executives file as they do
// (MCL 45.559(2); Wayne County Charter § 9.111(c); Macomb County Charter § 3.2).
const OFFICER_PETITION = cite(
  'MCL 168.193(1)',
  MCL('168-193'),
  'The county clerk shall receive nominating petitions up to 4 p.m. of the fifteenth Tuesday before the August primary.',
);
const OFFICER_SIGNATURES = cite(
  'MCL 168.193(1)',
  MCL('168-193'),
  'there must be filed with the county clerk nominating petitions signed by a number of qualified and registered electors residing within the county as determined under section 544f.',
);
const OFFICER_FEE = cite(
  'MCL 168.193(2)',
  MCL('168-193'),
  'there may be filed by the candidate, in lieu of filing nomination petitions, a nonrefundable filing fee of $100.00 to be paid to the county clerk.',
);
const OFFICER_WITHDRAWAL = cite(
  'MCL 168.194',
  MCL('168-194'),
  "not later than 4 o'clock, eastern standard time, in the afternoon of the third day after the last day for filing such petition or filing fee, as in this act provided, unless the third day falls on a Saturday, Sunday or legal holiday, in which case the notice of withdrawal may be served on the clerk up to 4 o'clock, eastern standard time, on the next secular day.",
);

// The commissioners' papers (MCL 46.411): the state representatives' deadline (MCL 168.163(1)).
const COMMISSIONER_FILING = cite(
  'MCL 46.411',
  MCL('46-411'),
  'In order for the name of a candidate for nomination for the office of county commissioner to appear on the official primary ballot, a nominating petition or a nonrefundable filing fee of $100.00 must be filed with the county clerk.',
);
const COMMISSIONER_DEADLINE = cite(
  'MCL 46.411',
  MCL('46-411'),
  'The deadline for filing nomination petitions or filing fees is the same as for a candidate for state representative.',
);
const REPRESENTATIVE_HOUR = cite(
  'MCL 168.163(1)',
  MCL('168-163'),
  'The secretary of state and the various county clerks shall receive nominating petitions for filing in accordance with this act up to 4 p.m. of the fifteenth Tuesday before the August primary.',
);

const SIGNATURE_TABLE = cite(
  'MCL 168.544f',
  MCL('168-544f'),
  'The number of signatures of qualified and registered electors necessary for nominating petitions under this act, based upon the population of the district involved according to the most recent federal census, is as follows:',
);
const QUALIFYING_NO_FEE = cite(
  'MCL 168.590(2)',
  MCL('168-590'),
  'A person may file a qualifying petition for a partisan office or office of justice of the supreme court. A filing fee shall not be tendered instead of a qualifying petition.',
);
const QUALIFYING_DEADLINE = cite(
  'MCL 168.590c(2)',
  MCL('168-590c'),
  'A qualifying petition for an office elected at the general November election shall be filed not later than 4 p.m. of the one hundred-tenth day before the general election.',
);
const QUALIFYING_WITHDRAWAL = cite(
  'MCL 168.590c(3)',
  MCL('168-590c'),
  'The notice shall be filed not later than 4 p.m. of the third day after the last day for filing a qualifying petition.',
);
const QUALIFYING_WHERE = cite(
  'MCL 168.590c(1)',
  MCL('168-590c'),
  'A qualifying petition for an office shall be filed with the filing officer authorized to receive a partisan nominating petition or a certificate of nomination for that office.',
);
const WRITE_IN = cite(
  'MCL 168.737a(1)',
  MCL('168-737a'),
  'The write-in candidate shall file the declaration of intent to be a write-in candidate with the filing official for that elective office on or before 4 p.m. on the second Friday immediately before the election.',
);
const COUNTY_CANVASS = cite(
  'MCL 168.822(1)',
  MCL('168-822'),
  'must conclude the canvass at the earliest possible time and, except as otherwise provided in section 842(2), in every case no later than the fourteenth day after the election.',
);

/**
 * The rows of MCL 168.544f by population: the partisan petition's and the qualifying petition's
 * least and most signatures.
 */
const SIGNATURE_ROWS: readonly {
  readonly below: number;
  readonly partisan: readonly [number, number];
  readonly qualifying: readonly [number, number];
}[] = [
  { below: 10_000, partisan: [3, 10], qualifying: [9, 30] },
  { below: 25_000, partisan: [20, 50], qualifying: [60, 150] },
  { below: 50_000, partisan: [50, 100], qualifying: [150, 300] },
  { below: 75_000, partisan: [100, 200], qualifying: [300, 600] },
  { below: 100_000, partisan: [200, 400], qualifying: [600, 1_200] },
  { below: 200_000, partisan: [300, 500], qualifying: [900, 1_500] },
  { below: 500_000, partisan: [500, 1_000], qualifying: [1_500, 3_000] },
  { below: 1_000_000, partisan: [1_000, 2_000], qualifying: [3_000, 6_000] },
  { below: 2_000_000, partisan: [2_000, 4_000], qualifying: [6_000, 12_000] },
  { below: 5_000_000, partisan: [4_000, 8_000], qualifying: [12_000, 24_000] },
];

function assertServed(year: number, first: number = FIRST_SERVED_YEAR): void {
  if (!Number.isInteger(year) || year < first || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no county rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** The August primary of a year: the Tuesday after the first Monday in August (MCL 168.192). */
export function miCountyPrimary(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, AUGUST, MONDAY, 1), TUESDAY);
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/** An even year's contests: each party's August primary, then the general. */
function primaryCycle(year: number, general: Citation): readonly ContestOut[] {
  const primary = miCountyPrimary(year);
  return [
    ...MI_COUNTY_PRIMARY_PARTIES.map((party) => contest(primary, 'primary', party, COUNTY_PRIMARY)),
    contest(novemberElectionDay(year), 'general', null, general),
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case MI_COUNTY_PARTISAN:
      assertServed(year);
      return mod(year, 2) === 0 ? primaryCycle(year, GENERAL) : [];
    case MI_COUNTY_COMMISSION:
      assertServed(year, COMMISSION_FIRST_YEAR);
      return mod(year - COMMISSION_FIRST_YEAR, EVERY_FOURTH) === 0
        ? primaryCycle(year, COMMISSION_TERM)
        : [];
    default:
      return [];
  }
}

/** A day the act fixes, moved off a Saturday, Sunday or legal holiday (MCL 168.13, 168.194). */
function moved(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(yearOf(date)));
}

function isCommissioner(office: OfficeRef): boolean {
  return office.officeTypeId === 'county-commission';
}

/**
 * The MCL 168.544f row of the county's population for a countywide office; null for a
 * commissioner, whose district's population the office does not carry, and when it is not known.
 */
function signatures(
  office: OfficeRef,
  column: 'partisan' | 'qualifying',
): Computed<SignatureRule> | null {
  const population = office.population;
  if (isCommissioner(office) || population === null) {
    return null;
  }
  const row = SIGNATURE_ROWS.find((candidate) => population < candidate.below);
  return row === undefined
    ? null
    : {
        value: { kind: 'range', min: row[column][0], max: row[column][1] },
        citation: SIGNATURE_TABLE,
      };
}

/** A party's nominating petition for the August primary, or the $100 fee in its place. */
function nominatingPetition(
  office: OfficeRef,
  primary: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const commissioner = isCommissioner(office);
  const closesOn = moved(daysBefore(primary, FIFTEEN_TUESDAYS), holidays);
  const petition = signatures(office, 'partisan');
  const fee: Computed<FeeRule> = {
    value: { kind: 'fixed', cents: FEE_CENTS },
    citation: commissioner ? COMMISSIONER_FILING : OFFICER_FEE,
  };
  const deadline = commissioner ? COMMISSIONER_DEADLINE : OFFICER_PETITION;
  return {
    track: 'party_primary',
    opensOn: openingNotSet(deadline, '2026-12-24', [deadline.citation]),
    closesOn: {
      value: closesOn,
      citation: deadline,
    },
    closesTime: { value: FOUR_PM, citation: commissioner ? REPRESENTATIVE_HOUR : OFFICER_PETITION },
    petitionOpens: null,
    petitionDue: null,
    fee,
    signatures: { value: { kind: 'none' }, citation: fee.citation },
    alternatives:
      petition === null
        ? []
        : [
            {
              kind: 'petition_in_lieu_of_fee',
              signatures: { value: petition.value, citation: OFFICER_SIGNATURES },
            },
          ],
    whereToFile: {
      value: 'the county clerk',
      citation: commissioner ? COMMISSIONER_FILING : OFFICER_PETITION,
    },
    // No section read sets a commissioner's withdrawal day, so it is not known yet.
    withdrawalDeadline: commissioner
      ? null
      : {
          value: moved(addDays(closesOn, WITHDRAWAL_DAYS_AFTER), holidays),
          citation: OFFICER_WITHDRAWAL,
        },
  };
}

/** A candidate without party affiliation's qualifying petition for the general (MCL 168.590c). */
function qualifyingPetition(
  office: OfficeRef,
  general: IsoDate,
  holidays: StateHolidays,
): TrackOut {
  const closesOn = moved(daysBefore(general, QUALIFYING_DAYS_BEFORE), holidays);
  return {
    track: 'independent',
    opensOn: openingNotSet(QUALIFYING_DEADLINE, '2026-12-24', [QUALIFYING_DEADLINE.citation]),
    closesOn: { value: closesOn, citation: QUALIFYING_DEADLINE },
    closesTime: { value: FOUR_PM, citation: QUALIFYING_DEADLINE },
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: QUALIFYING_NO_FEE },
    signatures: signatures(office, 'qualifying'),
    alternatives: [],
    whereToFile: { value: 'the county clerk', citation: QUALIFYING_WHERE },
    withdrawalDeadline: {
      value: moved(addDays(closesOn, WITHDRAWAL_DAYS_AFTER), holidays),
      citation: QUALIFYING_WITHDRAWAL,
    },
  };
}

/** A write-in candidate's declaration of intent for one election (MCL 168.737a(1)). */
function writeIn(election: IsoDate, holidays: StateHolidays): TrackOut {
  return {
    track: 'write_in',
    opensOn: openingNotSet(WRITE_IN, '2026-12-24', [WRITE_IN.citation]),
    closesOn: {
      value: moved(daysBefore(election, SECOND_FRIDAY_BEFORE), holidays),
      citation: WRITE_IN,
    },
    closesTime: { value: FOUR_PM, citation: WRITE_IN },
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: WRITE_IN },
    signatures: { value: { kind: 'none' }, citation: WRITE_IN },
    alternatives: [],
    whereToFile: { value: 'the filing official for the elective office', citation: WRITE_IN },
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== MI_COUNTY_PARTISAN) {
    return [];
  }
  assertServed(yearOf(c.date));
  if (c.kind === 'primary') {
    return [nominatingPetition(office, c.date, holidays), writeIn(c.date, holidays)];
  }
  if (c.kind === 'general') {
    return [qualifyingPetition(office, c.date, holidays), writeIn(c.date, holidays)];
  }
  return [];
}

/** The board of county canvassers' canvass of a county office's contest (MCL 168.822(1)). */
function certificationDate(office: OfficeRef, c: ContestRef): Computed<IsoDate> | null {
  if (
    (office.schedule !== MI_COUNTY_PARTISAN && office.schedule !== MI_COUNTY_COMMISSION) ||
    (c.kind !== 'primary' && c.kind !== 'general')
  ) {
    return null;
  }
  assertServed(yearOf(c.date));
  // The fourteenth day after a Tuesday election is a Tuesday in mid-August or mid-November, which
  // no legal holiday reaches, so the day is given as the section counts it.
  return { value: addDays(c.date, CANVASS_DAYS_AFTER), citation: COUNTY_CANVASS };
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/**
 * A filer's plan: the petition is the filing, so collecting signatures runs to the filing deadline
 * with the petition's section as its note.
 */
function filerPlan(petition: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], noteOf(petition)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      // No registration deadline relative to the filing deadline was read, so the step has no anchor.
      step('register_committee', 'always', null, ['finance_registration']),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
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
  if (!(MI_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) || on < RULES_FROM) {
    return null;
  }
  if (kind === 'write_in') {
    return writeInPlan(WRITE_IN);
  }
  if (kind === 'party_primary') {
    return filerPlan(officeTypeId === 'county-commission' ? COMMISSIONER_FILING : OFFICER_PETITION);
  }
  if (kind === 'independent') {
    return filerPlan(QUALIFYING_DEADLINE);
  }
  return null;
}

export const miCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [MI_COUNTY_PARTISAN, MI_COUNTY_COMMISSION],
  trackSets: [MI_COUNTY_PARTISAN],
  runPlanOfficeTypes: [...MI_COUNTY_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  certificationDate: ({ office, contest: c }) => certificationDate(office, c),
  runPlan,
};
