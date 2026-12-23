// Idaho's special districts (D-950, D-951). Every elected district board of the fragment is chosen
// at one of the two dates of 34-106(1): the third Tuesday in May (water and sewer, hospital,
// highway, library and auditorium districts, in odd years) or the Tuesday after the first Monday in
// November (fire protection, soil and water conservation, cemetery maintenance and recreation
// districts in odd years; the countywide highway districts at the even-year general election).
// Candidates are nominated by petition under the uniform district election law (34-1404), write-in
// candidates file a declaration of intent (34-1407), and withdrawal closes under 34-1405A. Chapter
// 113 of 2025 (effective 1 July 2025) replaced the ninth-Friday deadline with a window from the
// twelfth Monday to the tenth Friday, moved the write-in deadline from the eighth to the ninth Friday
// and the withdrawal deadline from 46 days to the ninth Friday; chapter 235 of 2026 (effective 1 July
// 2026) sends petitions to the county clerk. Each rule is versioned (D-330). Every deadline falls on
// a fixed weekday that no holiday reaches, so none is rolled.
import {
  TUESDAY,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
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
import { subdivisionIntentPlan } from './write-in-plan.ts';

const STATE = 'ID';
const CODE = 'https://legislature.idaho.gov/statutesrules/idstat/';
/** The enrolled bill of chapter 113 of 2025, which shows the text it replaced. */
const H278 =
  'https://legislature.idaho.gov/wp-content/uploads/sessioninfo/2025/legislation/H0278.pdf';

/** The third Tuesday in May of odd years. */
export const ID_DISTRICT_MAY_ODD = 'id_district_may_odd';
/** The Tuesday after the first Monday in November of odd years. */
export const ID_DISTRICT_NOVEMBER_ODD = 'id_district_november_odd';
/** The general election of even years (countywide highway districts, 40-1404). */
export const ID_DISTRICT_GENERAL_EVEN = 'id_district_general_even';
/** The Ada County Highway District's general election of even years (40-1404A). */
export const ID_DISTRICT_ADA_HIGHWAY = 'id_district_ada_highway';
/** The nominating petition and the write-in declaration of the uniform district election law. */
export const ID_DISTRICT_NONPARTISAN = 'id_district_nonpartisan';

/** Chapter 305 of 2022, the last amendment of 34-1404 before chapter 113 of 2025, took effect on approval. */
const VALID_FROM: IsoDate = '2022-03-28';
/** Chapter 113 of 2025, section 29: "in full force and effect on and after July 1, 2025". */
const CH113_FROM: IsoDate = '2025-07-01';
const BEFORE_CH113: IsoDate = '2025-06-30';
/** Chapter 235 of 2026 (S 1376), effective 1 July 2026: petitions are filed with the county clerk. */
const CH235_FROM: IsoDate = '2026-07-01';
const BEFORE_CH235: IsoDate = '2026-06-30';
/** 40-1404A(3): from the elections of 2028 the Ada County Highway District holds primaries. */
const ADA_PRIMARIES_FROM_YEAR = 2028;

function cite(
  url: string,
  citation: string,
  quote: string,
  validFrom: IsoDate = VALID_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl: url, quote, validFrom, validTo };
}

function section(path: string): string {
  return `${CODE}${path}/`;
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const SECT_34_106 = section('Title34/T34CH1/SECT34-106');
const SECT_34_1404 = section('Title34/T34CH14/SECT34-1404');
const SECT_34_1405A = section('Title34/T34CH14/SECT34-1405A');
const SECT_34_1407 = section('Title34/T34CH14/SECT34-1407');

const MAY_DATE = cite(
  SECT_34_106,
  'Idaho Code § 34-106(1)(a)',
  '(a) The third Tuesday in May of each year',
);
const NOVEMBER_DATE = cite(
  SECT_34_106,
  'Idaho Code § 34-106(1)(b)',
  '(b) The Tuesday following the first Monday in November of each year',
);
const COUNTYWIDE_DATE = cite(
  section('Title40/T40CH14/SECT40-1404'),
  'Idaho Code § 40-1404',
  'The originally appointed commissioners shall serve until the next general election when two (2) members shall be elected for two (2) years and one (1) member shall be elected for a term of four (4) years, the commissioner from subdistrict number one being elected for a term of four (4) years.',
);
const ADA_DATE = cite(
  section('Title40/T40CH14/SECT40-1404A'),
  'Idaho Code § 40-1404A(2)',
  '(2) A qualified voter of the countywide highway district shall be eligible to vote for each of the countywide highway district commissioner offices, and the election shall be conducted as provided by Idaho statutes relating to holding general elections at the county level.',
);

const SIGNATURES = cite(
  SECT_34_1404,
  'Idaho Code § 34-1404(1)',
  'the signature of not less than five (5) electors of the candidate’s specific zone or district of the political subdivision',
);

/** The rules of 34-1404, 34-1405A and 34-1407 in one version. */
type FilingRule = {
  /** The Monday before the election on which filing opens (counted back), or null when none. */
  readonly opensMondaysBefore: number | null;
  /** The Friday before the election on which petitions close. */
  readonly closesFridaysBefore: number;
  /** The write-in declaration's Friday. */
  readonly writeInFridaysBefore: number;
  /** The withdrawal deadline: a Friday counted back, or a number of days. */
  readonly withdrawal: { readonly fridays: number } | { readonly days: number };
  /** Even-year elections: the old text's rules for them are not written here. */
  readonly evenYears: boolean;
  readonly window: Citation;
  readonly writeIn: Citation;
  readonly withdrawalCitation: Citation;
};

const FILING: readonly Versioned<FilingRule>[] = [
  {
    validFrom: VALID_FROM,
    validTo: BEFORE_CH113,
    rule: {
      opensMondaysBefore: null,
      closesFridaysBefore: 9,
      writeInFridaysBefore: 8,
      withdrawal: { days: 46 },
      evenYears: false,
      window: cite(
        H278,
        'Idaho Code § 34-1404(3) (before 2025 Idaho Sess. Laws ch. 113)',
        'For all other elections, the nomination shall be filed not later than 5:00 p.m. on the ninth Friday preceding the election for which the nomination is made.',
        VALID_FROM,
        BEFORE_CH113,
      ),
      writeIn: cite(
        H278,
        'Idaho Code § 34-1407(1) (before 2025 Idaho Sess. Laws ch. 113)',
        'The declaration of intent shall be filed with the clerk of the political subdivision by no later than 5:00 p.m. on the eighth',
        VALID_FROM,
        BEFORE_CH113,
      ),
      withdrawalCitation: cite(
        H278,
        'Idaho Code § 34-1405A (before 2025 Idaho Sess. Laws ch. 113)',
        'A candidate may not withdraw later than forty-six (46) days',
        VALID_FROM,
        BEFORE_CH113,
      ),
    },
  },
  {
    validFrom: CH113_FROM,
    validTo: null,
    rule: {
      opensMondaysBefore: 12,
      closesFridaysBefore: 10,
      writeInFridaysBefore: 9,
      withdrawal: { fridays: 9 },
      evenYears: true,
      window: cite(
        SECT_34_1404,
        'Idaho Code § 34-1404',
        '(4) The nomination petition shall be filed beginning at 8:00 a.m. on the twelfth Monday before the election and no later than 5:00 p.m. on the tenth Friday before such election.',
        CH113_FROM,
      ),
      writeIn: cite(
        SECT_34_1407,
        'Idaho Code § 34-1407(1)',
        'The declaration of intent shall be filed with the clerk of the political subdivision by no later than 5:00 p.m. on the ninth Friday before the date of the election.',
        CH113_FROM,
      ),
      withdrawalCitation: cite(
        SECT_34_1405A,
        'Idaho Code § 34-1405A',
        'A candidate may not withdraw later than 5:00 p.m. on the ninth Friday before an election.',
        CH113_FROM,
      ),
    },
  },
];

/** Where the nominating petition is filed (34-1404(1)), by the version in force. */
const WHERE_TO_FILE: readonly Versioned<Computed<string>>[] = [
  {
    validFrom: VALID_FROM,
    validTo: BEFORE_CH235,
    rule: computed(
      'the clerk of the political subdivision',
      cite(
        H278,
        'Idaho Code § 34-1404(1) (before 2026 Idaho Sess. Laws ch. 235)',
        'and shall be filed with the clerk of the political',
        VALID_FROM,
        BEFORE_CH235,
      ),
    ),
  },
  {
    validFrom: CH235_FROM,
    validTo: null,
    rule: computed(
      'the county clerk',
      cite(
        SECT_34_1404,
        'Idaho Code § 34-1404(1)',
        'of the political subdivision and shall be filed with the county clerk.',
        CH235_FROM,
      ),
    ),
  },
];

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The nth Friday before a Tuesday election: the first is four days before it. */
function fridayBefore(election: IsoDate, n: number): IsoDate {
  return daysBefore(election, 4 + 7 * (n - 1));
}

/** The nth Monday before a Tuesday election: the first is the day before it. */
function mondayBefore(election: IsoDate, n: number): IsoDate {
  return daysBefore(election, 1 + 7 * (n - 1));
}

/** The third Tuesday in May (34-106(1)(a)). */
function mayElectionDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

function general(date: IsoDate, dateCitation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation, electsOutright: false };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  const odd = year % 2 === 1;
  switch (office.schedule) {
    case ID_DISTRICT_MAY_ODD:
      return odd ? [general(mayElectionDay(year), MAY_DATE)] : [];
    case ID_DISTRICT_NOVEMBER_ODD:
      return odd ? [general(novemberElectionDay(year), NOVEMBER_DATE)] : [];
    case ID_DISTRICT_GENERAL_EVEN:
      return odd ? [] : [general(novemberElectionDay(year), COUNTYWIDE_DATE)];
    case ID_DISTRICT_ADA_HIGHWAY:
      // From 2028 the election includes a primary under chapter 7 of title 34 (40-1404A(3)), which
      // this part does not write: those years read "not known yet" (D-923).
      return odd || year >= ADA_PRIMARIES_FROM_YEAR
        ? []
        : [general(novemberElectionDay(year), ADA_DATE)];
    default:
      throw new RangeError(`id special districts: unknown schedule ${office.schedule}`);
  }
}

/** 34-1404, 34-1405A and 34-1407: the nominating petition and the write-in declaration. */
function nonpartisanTracks(contestRef: ContestRef): readonly TrackOut[] {
  if (contestRef.kind !== 'general' || contestRef.date < VALID_FROM) {
    return [];
  }
  const rule = selectVersion(FILING, contestRef.date);
  // Before chapter 113, even-year elections had their own deadlines (the 34-704 period in May, 1
  // September in November), which no office of this part used; they are not written.
  if (!rule.evenYears && yearOf(contestRef.date) % 2 === 0) {
    return [];
  }
  const election = contestRef.date;
  const closes = computed(fridayBefore(election, rule.closesFridaysBefore), rule.window);
  const withdrawal =
    'fridays' in rule.withdrawal
      ? fridayBefore(election, rule.withdrawal.fridays)
      : daysBefore(election, rule.withdrawal.days);
  const petition: TrackOut = {
    track: 'nonpartisan',
    opensOn:
      rule.opensMondaysBefore === null
        ? null
        : computed(mondayBefore(election, rule.opensMondaysBefore), rule.window),
    closesOn: closes,
    closesTime: computed('17:00', rule.window),
    petitionOpens: null,
    // The nominating petition is itself the filing (PIPE-rules-api).
    petitionDue: closes,
    // Petition-only filing under Idaho Code § 34-1404; no statutory fee.
    fee: computed({ kind: 'none' }, rule.window),
    signatures: computed({ kind: 'fixed', count: 5 }, SIGNATURES),
    alternatives: [],
    whereToFile: selectVersion(WHERE_TO_FILE, election),
    withdrawalDeadline: computed(withdrawal, rule.withdrawalCitation),
  };
  const writeIn: TrackOut = {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(fridayBefore(election, rule.writeInFridaysBefore), rule.writeIn),
    closesTime: computed('17:00', rule.writeIn),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, rule.writeIn),
    signatures: computed({ kind: 'none' }, rule.writeIn),
    alternatives: [],
    whereToFile: computed('the clerk of the political subdivision', rule.writeIn),
    withdrawalDeadline: computed(withdrawal, rule.withdrawalCitation),
  };
  return [petition, writeIn];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// anchors; the declaration step quotes the 34-1404 deadline in force. No registration step: the
// campaign-finance chapter was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

function steps(window: Citation): readonly Generic[] {
  const declaration: Note = {
    quote: window.quote,
    sourceUrl: window.sourceUrl,
    ruleCitation: window.citation,
  };
  return [
    { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: null },
    { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
    {
      id: 'collect_signatures',
      when: 'signatures',
      anchor: 'petition_due',
      formKinds: ['petition'],
      note: null,
    },
    {
      id: 'prepare_declaration',
      when: 'always',
      anchor: 'closes_on',
      formKinds: ['declaration'],
      note: declaration,
    },
    { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
    { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: null },
    { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
  ];
}

function plan(validFrom: IsoDate, window: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps(window).map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      offsetDays: 0,
      ruleCitation: null,
    })),
    // No section read states a notarization cost, a required advertisement or childcare use.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLANS: readonly Versioned<RunPlanTemplate>[] = FILING.map((version) => ({
  validFrom: version.validFrom,
  validTo: version.validTo,
  rule: plan(version.validFrom, version.rule.window),
}));

const RUN_PLAN_TYPES = [
  'fire-district-board',
  'water-district-board',
  'hospital-district-board',
  'soil-water-conservation-board',
  'special-district-other',
] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  // The catch-all includes highway districts. Office type alone cannot
  // distinguish the 40-1404A exception in 34-702A(3).
  if (track === 'write_in' && officeTypeId !== 'special-district-other')
    return subdivisionIntentPlan(on);
  return track === null || track === 'nonpartisan' ? selectVersion(PLANS, on) : null;
}

export const idSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [
    ID_DISTRICT_MAY_ODD,
    ID_DISTRICT_NOVEMBER_ODD,
    ID_DISTRICT_GENERAL_EVEN,
    ID_DISTRICT_ADA_HIGHWAY,
  ],
  trackSets: [ID_DISTRICT_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }) => {
    if (office.trackSet !== ID_DISTRICT_NONPARTISAN) {
      throw new RangeError(`id special districts: unknown track set ${office.trackSet}`);
    }
    return nonpartisanTracks(contestRef);
  },
  // The canvass sections were not read for this family: no date is computed (D-322).
  certificationDate: () => null,
  runPlan,
};
