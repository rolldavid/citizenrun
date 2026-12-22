// Nevada's counties family part (D-950): the contests, filing tracks, certification, run plans and
// county pay of the county offices nominated at the June primary (NRS 293.175) and elected at the
// November general election of even-numbered years (NRS 293.12755), and of the officers NRS
// 281.010(1)(o) elects for Carson City.
//
// - nv_county_commission: a board elected at large, part of it at each general election (NRS
//   244.025 for the three-member board; the five-member boards a county adopts under NRS 244.011).
// - nv_county_commission_district: a board elected by district (NRS 244.014, 244.016), whose
//   districts' years no cited source gives: the result-derived cycle, else none (D-923, D-942).
// - nv_county_officer: the officers each elected every four years from the general election of
//   1922 (NRS 246.010, 247.010, 248.010, 249.010, 250.010, 252.020, 253.010).
// - nv_county_partisan: the declaration of candidacy in the March period (NRS 293.177) and the
//   independent declaration and petition (NRS 293.200). Write-in votes are not cast (NRS 293.270).
// - nv_county_nonpartisan: the declaration of candidacy for a nonpartisan office (NRS 293.195),
//   the sheriff and the Carson City officers.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  isBusinessDay,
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

export const NV_COUNTY_COMMISSION = 'nv_county_commission';
export const NV_COUNTY_COMMISSION_DISTRICT = 'nv_county_commission_district';
export const NV_COUNTY_OFFICER = 'nv_county_officer';
export const NV_COUNTY_PARTISAN = 'nv_county_partisan';
export const NV_COUNTY_NONPARTISAN = 'nv_county_nonpartisan';

const STATE = 'NV';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

const CODE = 'https://www.leg.state.nv.us/NRS/NRS-';

/** The Legislature's page of the chapter that holds an NRS section, such as `293.177`. */
function codeUrl(section: string): string {
  const [chapter = ''] = section.split('.');
  return `${CODE}${chapter}.html`;
}

function cite(section: string, quote: string, citation: string): Citation {
  return { citation, sourceUrl: codeUrl(section), quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// The election days (NRS 293.175(1), 293.12755).
const PRIMARY_DAY = cite(
  '293.175',
  '1. The primary election must be held on the second Tuesday in June of each even-numbered year.',
  'NRS 293.175(1)',
);
const GENERAL_DAY = cite(
  '293.12755',
  'A general election must be held throughout the State on the first Tuesday after the first Monday of November in each even-numbered year.',
  'NRS 293.12755',
);
const COMMISSION_TWO = cite(
  '244.025',
  '2. At the general election held in 1968 and at the general election every 4 years thereafter, two persons must be elected to serve on the board of county commissioners for terms of 4 years.',
  'NRS 244.025(2)',
);
const COMMISSION_ONE = cite(
  '244.025',
  '3. At the general election held in 1970 and at the general election held every 4 years thereafter, one person must be elected to serve on the board of county commissioners for a term of 4 years.',
  'NRS 244.025(3)',
);
// A nonpartisan candidate with a majority at the primary is elected (NRS 293.260(5)(b); Carson
// City Charter, Sec. 5.010(5)).
const NONPARTISAN_PRIMARY_ELECTS = true;

type Officer = {
  /** The general election from which the section elects the office every four years. */
  readonly first: number;
  readonly elected: Citation;
};

function officer(section: string, citation: string, quote: string): Officer {
  return { first: 1922, elected: cite(section, quote, citation) };
}

const CLERK = officer(
  '246.010',
  'NRS 246.010(3)',
  '3. County clerks shall be chosen by the electors of their respective counties at the general election in 1922, and at the general election every 4 years thereafter, and shall enter upon the duties of their respective offices on the first Monday of January subsequent to their election.',
);
const TREASURER = officer(
  '249.010',
  'NRS 249.010(2)',
  '2. County treasurers must be chosen by the electors of their respective counties at the general election in 1922, and at the general election every 4 years thereafter, and shall enter upon the duties of their respective offices on the first Monday of January subsequent to their election.',
);
const ASSESSOR = officer(
  '250.010',
  'NRS 250.010(3)',
  '3. County assessors shall be chosen by the electors of their respective counties at the general election in 1922, and at the general election every 4 years thereafter, and shall enter upon the duties of their offices on the first Monday of January subsequent to their election.',
);
const RECORDER = officer(
  '247.010',
  'NRS 247.010(2)',
  '2. County recorders must be chosen by the electors of their respective counties at the general election in 1922, and at the general election every 4 years thereafter, and shall enter upon the duties of their respective offices on the first Monday of January subsequent to their election.',
);
const SHERIFF = officer(
  '248.010',
  'NRS 248.010(2)',
  '2. Sheriffs must be chosen by the electors of their respective counties at the general election in 1922, and at the general election every 4 years thereafter, and shall enter upon the duties of their respective offices on the first Monday of January subsequent to their election.',
);
const DISTRICT_ATTORNEY = officer(
  '252.020',
  'NRS 252.020(2)',
  '2. District attorneys shall be chosen by the electors of their respective counties at the general election in 1922, and at the general election every 4 years thereafter, and shall enter upon the duties of their offices on the first Monday of January subsequent to their election.',
);
const PUBLIC_ADMINISTRATOR = officer(
  '253.010',
  'NRS 253.010(2)',
  '2. Public administrators must be chosen by the electors of their respective counties at the general election in 1922 and at the general election every 4 years thereafter, and shall enter upon the duties of their office on the first Monday of January after their election.',
);

/**
 * The officers by the fragment's office keys, each with the section that elects it; Carson City's
 * officers by the chapters its Charter applies to them (Sec. 3.030 to 3.070).
 */
const OFFICERS: ReadonlyMap<string, Officer> = new Map([
  ['county-clerk', CLERK],
  ['county-clerk-treasurer', CLERK],
  ['county-treasurer', TREASURER],
  ['county-assessor', ASSESSOR],
  ['county-recorder', RECORDER],
  ['county-sheriff', SHERIFF],
  ['county-district-attorney', DISTRICT_ATTORNEY],
  ['county-public-administrator', PUBLIC_ADMINISTRATOR],
  ['carson-city-clerk-recorder', CLERK],
  ['carson-city-treasurer', TREASURER],
  ['carson-city-assessor', ASSESSOR],
  ['carson-city-sheriff', SHERIFF],
  ['carson-city-district-attorney', DISTRICT_ATTORNEY],
]);

/** The Carson City officers, whose filing fee no section read names (NRS 293.193 names county offices). */
const CARSON_CITY_KEYS: ReadonlySet<string> = new Set([
  'carson-city-clerk-recorder',
  'carson-city-treasurer',
  'carson-city-assessor',
  'carson-city-sheriff',
  'carson-city-district-attorney',
]);

/**
 * The major parties whose primaries carry partisan county offices: Clark County's calendars of 2022
 * ("Democratic, Republican, and nonpartisan candidates"), 2024 and 2026 ("changed political
 * affiliation to Democratic or Republican"). A later year takes the last listed year's parties
 * until a newer list is read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'republican']],
  [2024, ['democratic', 'republican']],
  [2026, ['democratic', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`nv counties: no rules for ${String(year)}`);
  }
}

/** The second Tuesday in June (NRS 293.175(1)). */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

/** The general election's citation, or null when the office is not elected in `year`. */
function electedBy(office: OfficeRef, year: number): Citation | null {
  if (year % 2 !== 0) {
    return null;
  }
  switch (office.schedule) {
    case NV_COUNTY_COMMISSION:
      // Every general election elects part of the board: two seats in 1968 and every fourth
      // year, one in 1970 and every fourth year (244.025); a five-member board's terms overlap.
      if (office.templateKey === 'county-commission') {
        return (year - 1968) % 4 === 0 ? COMMISSION_TWO : COMMISSION_ONE;
      }
      return GENERAL_DAY;
    case NV_COUNTY_COMMISSION_DISTRICT: {
      // No cited source gives a district's years: the result-derived cycle, else none (D-923).
      const cycle = cycleOf(office, undefined);
      return cycle !== undefined && inCycle(cycle, year) ? GENERAL_DAY : null;
    }
    case NV_COUNTY_OFFICER: {
      const found = OFFICERS.get(office.templateKey);
      return found !== undefined && (year - found.first) % 4 === 0 ? found.elected : null;
    }
    default:
      return null;
  }
}

function isNonpartisan(office: OfficeRef): boolean {
  return office.trackSet === NV_COUNTY_NONPARTISAN;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  const general = electedBy(office, year);
  if (general === null) {
    return [];
  }
  const primary = primaryDate(year);
  const primaries: readonly ContestOut[] = isNonpartisan(office)
    ? [
        {
          date: primary,
          kind: 'primary',
          party: null,
          dateCitation: PRIMARY_DAY,
          electsOutright: NONPARTISAN_PRIMARY_ELECTS,
        },
      ]
    : partiesOf(year).map((party) => ({
        date: primary,
        kind: 'primary',
        party,
        dateCitation: PRIMARY_DAY,
        electsOutright: false,
      }));
  return [
    ...primaries,
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: general,
      electsOutright: false,
    },
  ];
}

// The declaration of candidacy: from the first Monday in March to 5 p.m. on the second Friday
// after it (NRS 293.177(1)(b)); an independent's declaration in the same days (293.200(11)).
const DECLARATION = cite(
  '293.177',
  '(b) For all other candidates, the first Monday in March of the year in which the election is to be held and not later than 5 p.m. on the second Friday after the first Monday in March.',
  'NRS 293.177(1)(b)',
);
const NO_PETITION = cite(
  '293.177',
  'a name may not be printed on a ballot to be used at a primary election unless the person named has filed a declaration of candidacy with the appropriate filing officer and paid the filing fee required by NRS 293.193',
  'NRS 293.177(1)',
);
const INDEPENDENT_DECLARATION = cite(
  '293.200',
  '11. An independent candidate for partisan office must file a declaration of candidacy with the appropriate filing officer and pay the filing fee required by NRS 293.193 not earlier than the first Monday in March of the year in which the election is held and not later than 5 p.m. on the second Friday after the first Monday in March.',
  'NRS 293.200(11)',
);
// 293.1275(2) moves the last day for filing a paper that falls on a Saturday, Sunday or legal
// holiday to the next business day.
const PETITION_DUE = cite(
  '293.200',
  '4. Petitions of candidacy must be filed not earlier than the first Monday in March preceding the general election and not later than 5 p.m. on the third Friday in June.',
  'NRS 293.200(4); NRS 293.1275(2)',
);
const PETITION_SIGNATURES = cite(
  '293.200',
  '(2) A petition of candidacy signed by 250 registered voters if the candidate is a candidate for statewide office, or signed by 100 registered voters if the candidate is a candidate for any office other than a statewide office.',
  'NRS 293.200(1)(b)(2)',
);
const FEE = cite('293.193', 'Any county office', 'NRS 293.193(1)');
const WHERE = cite(
  '293.185',
  '2. For Representative in Congress and district offices voted for wholly within one county, State Senators, Assemblymen and Assemblywomen to be elected from districts comprising but one or part of one county, county and township officers, with the county clerk.',
  'NRS 293.185(2)',
);
const WITHDRAWAL = cite(
  '293.202',
  '1. A withdrawal of candidacy for office must be in writing and must be presented by the candidate in person, within 7 days, excluding Saturdays, Sundays and holidays, after the last day for filing, to the officer whose duty it is to receive filings for candidacy for that office.',
  'NRS 293.202(1)',
);
const FIVE_PM = '17:00';
const COUNTY_CLERK = 'the county clerk';
const COUNTY_OFFICE_FEE_CENTS = 10_000;
const WITHDRAWAL_DAYS = 7;
const INDEPENDENT_SIGNATURES = 100;

/** The first Monday in March and the second Friday after it (NRS 293.177(1)(b)). */
function filingPeriod(year: number): { opens: IsoDate; closes: IsoDate } {
  const opens = nthWeekdayOfMonth(year, 3, MONDAY, 1);
  return { opens, closes: addDays(opens, 11) };
}

/** The `n`th day after `from` that is not a Saturday, a Sunday or a holiday of the state's list. */
function businessDaysAfter(from: IsoDate, n: number, holidays: StateHolidays): IsoDate {
  let d = from;
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    if (isBusinessDay(d, holidays(Number(d.slice(0, 4))))) {
      left -= 1;
    }
  }
  return d;
}

function feeOf(
  office: OfficeRef,
): Computed<{ readonly kind: 'fixed'; readonly cents: number }> | null {
  return CARSON_CITY_KEYS.has(office.templateKey)
    ? null
    : computed({ kind: 'fixed', cents: COUNTY_OFFICE_FEE_CENTS } as const, FEE);
}

type Shared = Pick<
  TrackOut,
  'opensOn' | 'closesOn' | 'closesTime' | 'fee' | 'whereToFile' | 'withdrawalDeadline'
>;

function sharedFields(
  office: OfficeRef,
  year: number,
  citation: Citation,
  holidays: StateHolidays,
): Shared {
  const { opens, closes } = filingPeriod(year);
  return {
    opensOn: computed(opens, citation),
    closesOn: computed(closes, citation),
    closesTime: computed(FIVE_PM, citation),
    fee: feeOf(office),
    whereToFile: computed(COUNTY_CLERK, WHERE),
    withdrawalDeadline: computed(businessDaysAfter(closes, WITHDRAWAL_DAYS, holidays), WITHDRAWAL),
  };
}

function declarationTrack(
  track: 'party_primary' | 'nonpartisan',
  office: OfficeRef,
  year: number,
  holidays: StateHolidays,
): TrackOut {
  return {
    track,
    ...sharedFields(office, year, DECLARATION, holidays),
    petitionOpens: null,
    petitionDue: null,
    signatures: computed({ kind: 'none' } as const, NO_PETITION),
    alternatives: [],
  };
}

/** The third Friday in June, moved to the next business day when it is a holiday (293.1275(2)). */
function petitionDue(year: number, holidays: StateHolidays): IsoDate {
  return roll(nthWeekdayOfMonth(year, 6, FRIDAY, 3), 'next_business_day', holidays(year));
}

function independentTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  return {
    track: 'independent',
    ...sharedFields(office, year, INDEPENDENT_DECLARATION, holidays),
    petitionOpens: computed(filingPeriod(year).opens, PETITION_DUE),
    petitionDue: computed(petitionDue(year, holidays), PETITION_DUE),
    signatures: computed(
      { kind: 'fixed', count: INDEPENDENT_SIGNATURES } as const,
      PETITION_SIGNATURES,
    ),
    alternatives: [],
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (office.trackSet === NV_COUNTY_PARTISAN) {
    if (contest.kind === 'primary') {
      return [declarationTrack('party_primary', office, year, holidays)];
    }
    // Independent candidates appear only on the general election ballot (293.200(7)).
    return contest.kind === 'general' ? [independentTrack(office, year, holidays)] : [];
  }
  if (office.trackSet === NV_COUNTY_NONPARTISAN && contest.kind === 'primary') {
    return [declarationTrack('nonpartisan', office, year, holidays)];
  }
  return [];
}

// 293.387(1): the county canvass on or before the 10th day after the election; no section read
// moves it (the 2026 primary's tenth day, June 19, was the Juneteenth holiday and stood).
const CANVASS = cite(
  '293.387',
  'The canvass must be completed on or before the 10th day following the election.',
  'NRS 293.387(1)',
);
const CANVASS_DAYS = 10;

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return null;
  }
  return computed(addDays(contest.date, CANVASS_DAYS), CANVASS);
}

// County pay (D-317, D-902): the commissioners' salaries for Fiscal Year 2025-2026 that NRS
// 245.043(6) names county by county ("County commissioner" includes the supervisors of Carson
// City, 245.043(1)(b)). The elected officers' salaries follow a formula on the county's own
// salaries (245.043(2) and (3)), and the 3 percent yearly increases may be withheld (245.043(8)),
// so neither is computed.
const PAY_URL = codeUrl('245.043');
const PAY_FROM: IsoDate = '2025-07-01';
const PAY_TO: IsoDate = '2026-06-30';
const PAY_YEARS: ReadonlySet<number> = new Set([2025, 2026]);

type PayClass = { readonly dollars: number; readonly quote: string; readonly citation: string };

function payClass(dollars: number, quote: string, item: string): PayClass {
  return { dollars, quote, citation: `NRS 245.043(6)(${item})` };
}

const CLARK = payClass(121_000, '(a) For Clark County, $121,000;', 'a');
const WASHOE = payClass(116_000, '(b) For Washoe County, $116,000;', 'b');
const C39 = payClass(
  39_000,
  '(c) For Lyon County, Carson City, Elko County, Nye County, Douglas County, and Storey County, $39,000;',
  'c',
);
const C36 = payClass(36_000, '(d) For Churchill County and Humboldt County, $36,000;', 'd');
const C33 = payClass(33_000, '(e) For White Pine County and Pershing County, $33,000; and', 'e');
const C30 = payClass(
  30_000,
  '(f) For Lander County, Mineral County, Lincoln County, Eureka County and Esmeralda County, $30,000.',
  'f',
);

/** Each county's (and Carson City's) GEOID to its commissioners' salary class. */
export const NV_COMMISSIONER_PAY: Readonly<Record<string, PayClass>> = {
  '32003': CLARK,
  '32031': WASHOE,
  '32019': C39,
  '32510': C39,
  '32007': C39,
  '32023': C39,
  '32005': C39,
  '32029': C39,
  '32001': C36,
  '32013': C36,
  '32033': C33,
  '32027': C33,
  '32015': C30,
  '32021': C30,
  '32017': C30,
  '32011': C30,
  '32009': C30,
};

const CARSON_CITY_GEOID = '32510';

function countyPay(
  office: OfficeRef,
  year: number,
): ReturnType<NonNullable<StateRulesPart['countyPay']>> {
  const commissioner =
    office.officeTypeId === 'county-commission' ||
    (office.officeTypeId === 'city-council' && office.countyGeoid === CARSON_CITY_GEOID);
  if (!commissioner || office.countyGeoid === null || !PAY_YEARS.has(year)) {
    return null;
  }
  const found = NV_COMMISSIONER_PAY[office.countyGeoid];
  if (found === undefined) {
    return null;
  }
  return computed(
    { amountCents: found.dollars * 100, period: 'year' as const },
    {
      citation: found.citation,
      sourceUrl: PAY_URL,
      quote: found.quote,
      validFrom: PAY_FROM,
      validTo: PAY_TO,
    },
  );
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, and the sections a county candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const ELIGIBLE = noteOf(
  cite('244.020', '(a) Be qualified electors of their respective counties;', 'NRS 244.020(1)(a)'),
);
const PARTY_LINE = noteOf(
  cite(
    '293.257',
    'The names of candidates for partisan offices who have designated a major political party in the declaration of candidacy must appear on the primary ballot of the major political party designated.',
    'NRS 293.257(1)',
  ),
);
const INDEPENDENT_LINE = noteOf(
  cite(
    '293.200',
    '7. The names of independent candidates must be placed on the general election ballot and must not appear on the primary election ballot.',
    'NRS 293.200(7)',
  ),
);
const NONPARTISAN_LINE = noteOf(
  cite(
    '293.195',
    '2. No words designating the party affiliation of a candidate for nonpartisan offices may be printed upon the ballot.',
    'NRS 293.195(2)',
  ),
);
const FEE_NOTE = noteOf(
  cite(
    '293.193',
    '1. Fees as listed in this section for filing declarations of candidacy must be paid to the filing officer by cash, cashier’s check or certified check.',
    'NRS 293.193(1)',
  ),
);
const FILE_NOTE = noteOf(WHERE);

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplate['steps'][number] {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function lineNote(filer: 'party_primary' | 'independent' | 'nonpartisan'): Note {
  switch (filer) {
    case 'party_primary':
      return PARTY_LINE;
    case 'independent':
      return INDEPENDENT_LINE;
    case 'nonpartisan':
      return NONPARTISAN_LINE;
  }
}

function runPlanFor(filer: 'party_primary' | 'independent' | 'nonpartisan'): RunPlanTemplate {
  const declaration = filer === 'independent' ? INDEPENDENT_DECLARATION : DECLARATION;
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBLE),
      step('choose_ballot_line', 'partisan', null, [], lineNote(filer)),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        filer === 'independent' ? noteOf(PETITION_DUE) : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(declaration)),
      step('pay_filing_fee', 'fee', 'closes_on', [], FEE_NOTE),
      step('file_paperwork', 'always', 'closes_on', [], FILE_NOTE),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee, a required paid notice or childcare spending.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const NV_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'county-row-other',
  'district-attorney',
  'sheriff',
] as const;

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(NV_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) || on < SERVED_FROM) {
    return null;
  }
  // The sheriff is a nonpartisan office in every county (293.195(1)); the Carson City officers of
  // the other types are too (Charter, Sec. 5.005), so every type has a nonpartisan filer.
  if (filer === 'nonpartisan') {
    return runPlanFor('nonpartisan');
  }
  if ((filer === 'party_primary' || filer === 'independent') && officeTypeId !== 'sheriff') {
    return runPlanFor(filer);
  }
  return null;
}

export const nvCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [NV_COUNTY_COMMISSION, NV_COUNTY_COMMISSION_DISTRICT, NV_COUNTY_OFFICER],
  trackSets: [NV_COUNTY_PARTISAN, NV_COUNTY_NONPARTISAN],
  runPlanOfficeTypes: NV_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan,
  countyPay: ({ office, year }) => countyPay(office, year),
};
