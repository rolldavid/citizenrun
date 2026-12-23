// Maine's statewide family part (D-950, D-951): the June primary and the November general of the
// Governor, both chambers and the federal offices; the primary petition, the non-party nomination
// petition and the write-in declaration; certification; and the run plans of the family's office
// types. Every date rolls to the next business day under 21-A M.R.S. § 6 (D-330).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'ME';

/** The schedule of the June primary and the November general of even years. */
export const ME_PRIMARY_GENERAL = 'me_primary_general';
/** The tracks of an office nominated at the primary or by petition: party petition, non-party petition, write-in. */
export const ME_NOMINATION = 'me_nomination';

/** The office types whose run plan this part answers. */
export const ME_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'governor',
  'state-senate',
  'state-house',
];

const STATUTES = 'https://legislature.maine.gov/statutes';
const CONSTITUTION = 'https://legislature.maine.gov/doc/10674';

const PL_2015_C447 = 'https://lldc.mainelegislature.org/Open/Laws/2015/2015_PL_c447.pdf';

/**
 * Every section cited here was last amended before 2022 except the write-in section, which is
 * versioned; the part serves the elections of 2022 and later, so each text applies from the first
 * day of 2022.
 */
const SERVED_FROM: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
/** The write-in declaration's 60-day text took effect on 10 April 2016 (PL 2015, c. 447). */
const APRIL_2016_TEXT: IsoDate = '2016-04-10';
/** The 70-day text took effect on 26 June 2023 (PL 2023, c. 304, Pt. A, § 13). */
const JUNE_2023_TEXT: IsoDate = '2023-06-26';

function title21A(section: string, citation: string, quote: string, validFrom: IsoDate): Citation {
  return {
    citation: `21-A M.R.S. § ${citation}`,
    sourceUrl: `${STATUTES}/21-A/title21-Asec${section}.html`,
    quote,
    validFrom,
    validTo: null,
  };
}

const PRIMARY_DAY = title21A(
  '339',
  '339',
  'The primary election shall be held on the 2nd Tuesday of June of each general election year and is considered to be a separate election for each party which takes part in it.',
  SERVED_FROM,
);
const GENERAL_DAY: Citation = {
  citation: 'Me. Const. art. II, § 4',
  sourceUrl: CONSTITUTION,
  quote:
    'The election of Senators and Representatives shall be on the Tuesday following the first Monday of November biennially forever and the election of Governor shall be on the Tuesday following the first Monday of November every 4 years.',
  validFrom: SERVED_FROM,
  validTo: null,
};
const PRIMARY_PETITION_SIGNED = title21A(
  '335',
  '335(6)',
  'Except as provided in subchapter 8, a petition may not be signed before January 1st of the election year in which it is to be used.',
  SERVED_FROM,
);
const PRIMARY_PETITION_FILED = title21A(
  '335',
  '335(8)',
  'Except as provided in subchapter 8, a primary petition must be filed in the office of the Secretary of State before 5 p.m. on March 15th of the election year in which it is to be used.',
  SERVED_FROM,
);
const NOMINATION_PETITION_SIGNED = title21A(
  '354',
  '354(6)',
  'A nomination petition may not be signed before January 1st of the election year in which it is to be used.',
  SERVED_FROM,
);
const NOMINATION_PETITION_CERTIFIED = title21A(
  '354',
  '354(7)(B)',
  'Petitions must be delivered to the registrar, or clerk at the request or upon the absence of the registrar, for certification by 5 p.m. on May 25th in the election year in which the petitions are to be used',
  SERVED_FROM,
);
const NOMINATION_PETITION_FILED = title21A(
  '354',
  '354(8-A)',
  'A nomination petition must be filed in the office of the Secretary of State by 5 p.m. on June 1st in the election year in which it is to be used',
  SERVED_FROM,
);
/** The write-in declaration's day before the election, by the text in force on the contest date. */
const WRITE_IN_DUE: readonly Versioned<{ readonly days: number; readonly citation: Citation }>[] = [
  {
    validFrom: APRIL_2016_TEXT,
    validTo: '2023-06-25',
    rule: {
      days: 60,
      // The session law prints the struck word and the word it enacts side by side.
      citation: {
        citation: '21-A M.R.S. § 722-A (PL 2015, c. 447, § 26)',
        sourceUrl: PL_2015_C447,
        quote: 'on or before 5 p.m. on the 45th 60th day prior to the election.',
        validFrom: APRIL_2016_TEXT,
        validTo: '2023-06-25',
      },
    },
  },
  {
    validFrom: JUNE_2023_TEXT,
    validTo: null,
    rule: {
      days: 70,
      citation: title21A(
        '722-A',
        '722-A(1)',
        'To be considered a declared write-in candidate, a person must file a declaration of write-in candidacy with the Secretary of State, on a form approved by the Secretary of State, on or before 5 p.m. on the 70th day prior to the election.',
        JUNE_2023_TEXT,
      ),
    },
  },
];
const TABULATION = title21A(
  '722',
  '722',
  'Within 20 days after an election, the Secretary of State shall tabulate the election returns and submit a certified copy of the tabulation to the Governor.',
  SERVED_FROM,
);
const PRIMARY_WITHDRAWAL = title21A(
  '371',
  '371(4)',
  'The Secretary of State shall remove the name of a candidate for nomination from the primary election ballot but is not required to declare a vacancy if, 70 days or more before the primary election, the candidate dies, becomes disqualified or withdraws and another candidate from the same political party will appear on the ballot for that office.',
  SERVED_FROM,
);
const GENERAL_WITHDRAWAL = title21A(
  '374-A',
  '374-A(3)(A)',
  'A. The name of a candidate for an office on the general election ballot who withdraws for any reason 70 days or more before the general election must be removed from the ballot.',
  SERVED_FROM,
);

/** The signature ranges of 21-A M.R.S. § 335(5) (party) and § 354(5) (non-party), by office type. */
type Range = { readonly min: number; readonly max: number; readonly citation: Citation };

function range(
  section: '335' | '354',
  paragraph: string,
  quote: string,
  min: number,
  max: number,
): Range {
  return {
    min,
    max,
    citation: title21A(section, `${section}(5)(${paragraph})`, quote, SERVED_FROM),
  };
}

const PARTY_SIGNATURES: ReadonlyMap<string, Range> = new Map([
  [
    'governor',
    range(
      '335',
      'A',
      'For a candidate for Governor, at least 2,000 and not more than 2,500 voters;',
      2000,
      2500,
    ),
  ],
  [
    'us-senate',
    range(
      '335',
      'B',
      'For a candidate for United States Senator, at least 2,000 and not more than 2,500 voters;',
      2000,
      2500,
    ),
  ],
  [
    'us-house',
    range(
      '335',
      'C',
      'For a candidate for Representative to Congress, at least 1,000 and not more than 1,250 voters;',
      1000,
      1250,
    ),
  ],
  [
    'state-senate',
    range(
      '335',
      'F',
      'For a candidate for State Senator, at least 100 and not more than 150 voters; and',
      100,
      150,
    ),
  ],
  [
    'state-house',
    range(
      '335',
      'G',
      'For a candidate for State Representative, at least 25 and not more than 40 voters.',
      25,
      40,
    ),
  ],
]);

const NON_PARTY_SIGNATURES: ReadonlyMap<string, Range> = new Map([
  [
    'governor',
    range(
      '354',
      'B',
      'For a candidate for Governor, at least 4,000 and not more than 5,000 voters;',
      4000,
      5000,
    ),
  ],
  [
    'us-senate',
    range(
      '354',
      'C',
      'For a candidate for United States Senator, at least 4,000 and not more than 5,000 voters;',
      4000,
      5000,
    ),
  ],
  [
    'us-house',
    range(
      '354',
      'D',
      'For a candidate for United States Representative, at least 2,000 and not more than 2,500 voters;',
      2000,
      2500,
    ),
  ],
  [
    'state-senate',
    range(
      '354',
      'F',
      'For a candidate for State Senator, at least 200 and not more than 300 voters;',
      200,
      300,
    ),
  ],
  [
    'state-house',
    range(
      '354',
      'G',
      'For a candidate for State Representative, at least 50 and not more than 80 voters; and',
      50,
      80,
    ),
  ],
]);

/**
 * The parties qualified for each year's primary (21-A M.R.S. § 301), as the Secretary of State's
 * candidate's guide of that year lists them; a later year keeps the last list published.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2022, ['democratic', 'green_independent', 'libertarian', 'republican']],
  [2024, ['democratic', 'green_independent', 'republican']],
  [2026, ['democratic', 'green_independent', 'libertarian', 'republican']],
]);
const LAST_PARTY_YEAR = 2026;

function primaryParties(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_PARTY_YEAR)) ?? [];
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no ${ME_PRIMARY_GENERAL} rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const dateIn = (year: number, month: number, day: number): IsoDate =>
  `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

/** The 2nd Tuesday of June. */
function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

/** The June primary (one contest per party of the year's table) and the November general. */
function primaryGeneralContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const primaries: ContestOut[] = primaryParties(year).map((party) => ({
    date: primaryDate(year),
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
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** A statute date of the election year, moved to the next business day (21-A M.R.S. § 6). */
function rolled(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  return computed(roll(date, 'next_business_day', holidays(yearOf(date))), citation);
}

const FIVE_PM = '17:00';
const SECRETARY_OF_STATE = 'Secretary of State';

function signatures(
  table: ReadonlyMap<string, Range>,
  office: OfficeRef,
): Computed<SignatureRule> | null {
  const row = table.get(office.officeTypeId);
  return row === undefined
    ? null
    : computed({ kind: 'range', min: row.min, max: row.max }, row.citation);
}

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  rest: Pick<TrackOut, 'signatures'> & Partial<Omit<TrackOut, 'track' | 'closesOn'>>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(FIVE_PM, closesOn.citation),
    petitionOpens: null,
    petitionDue: null,
    // Petition/declaration filing; Maine Title 21-A charges no filing fee.
    fee: computed({ kind: 'none' }, closesOn.citation),
    alternatives: [],
    whereToFile: computed(SECRETARY_OF_STATE, closesOn.citation),
    withdrawalDeadline: null,
    ...rest,
  };
}

/** The declaration of write-in candidacy: the 60th, from 26 June 2023 the 70th, day before. */
function writeIn(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const { days, citation } = selectVersion(WRITE_IN_DUE, contest.date);
  return [
    track('write_in', rolled(daysBefore(contest.date, days), holidays, citation), {
      signatures: computed({ kind: 'none' }, citation),
    }),
  ];
}

function partyTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (contest.kind === 'primary') {
    const filed = rolled(dateIn(year, 3, 15), holidays, PRIMARY_PETITION_FILED);
    return [
      track('party_primary', filed, {
        petitionOpens: computed(dateIn(year, 1, 1), PRIMARY_PETITION_SIGNED),
        petitionDue: filed,
        signatures: signatures(PARTY_SIGNATURES, office),
        withdrawalDeadline: rolled(daysBefore(contest.date, 70), holidays, PRIMARY_WITHDRAWAL),
      }),
      ...writeIn(contest, holidays),
    ];
  }
  if (contest.kind === 'general') {
    return [
      track('independent', rolled(dateIn(year, 6, 1), holidays, NOMINATION_PETITION_FILED), {
        petitionOpens: computed(dateIn(year, 1, 1), NOMINATION_PETITION_SIGNED),
        petitionDue: rolled(dateIn(year, 5, 25), holidays, NOMINATION_PETITION_CERTIFIED),
        signatures: signatures(NON_PARTY_SIGNATURES, office),
        withdrawalDeadline: rolled(daysBefore(contest.date, 70), holidays, GENERAL_WITHDRAWAL),
      }),
      ...writeIn(contest, holidays),
    ];
  }
  return [];
}

function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (
    office.schedule !== ME_PRIMARY_GENERAL ||
    (contest.kind !== 'primary' && contest.kind !== 'general')
  ) {
    return null;
  }
  return rolled(addDays(contest.date, 20), holidays, TABULATION);
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const REGISTRATION: Note = {
  quote:
    'No later than 10 days after becoming a candidate and before accepting contributions, making expenditures or incurring obligations, a candidate for state or county office or a candidate for municipal office who has not filed a written notice in accordance with section 1011, subsection 4, paragraph A shall appoint a treasurer.',
  sourceUrl: `${STATUTES}/21-A/title21-Asec1013-A.html`,
  ruleCitation: '21-A M.R.S. § 1013-A(1)(A)',
};

/** The generic steps in the generic order, with the registration step after the declaration. */
function steps(): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
    note: Note | null = null,
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // Ten days from the day the person becomes a candidate, a date the data does not hold: no anchor.
    step('register_committee', 'always', null, ['finance_registration'], REGISTRATION),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly (TrackKind | null)[] = ['party_primary', 'independent', 'write_in'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !ME_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: steps(),
    // No statute read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

export const meStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [ME_PRIMARY_GENERAL],
  trackSets: [ME_NOMINATION],
  runPlanOfficeTypes: ME_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) =>
    office.schedule === ME_PRIMARY_GENERAL ? primaryGeneralContests(year) : [],
  filingTracks: ({ office, contest }, holidays) =>
    office.trackSet === ME_NOMINATION ? partyTracks(office, contest, holidays) : [],
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan,
};

/** Exported for the family test: the June primary's date of `year`. */
export const mePrimaryDate = (year: number): IsoDate => {
  assertServed(year);
  return primaryDate(year);
};
