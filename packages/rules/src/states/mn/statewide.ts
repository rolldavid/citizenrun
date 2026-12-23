// Minnesota's statewide family part (D-950, D-951): the state primary and the state general
// election of the constitutional offices, the Legislature and Congress; the Senate's terms of two
// and four years in each decade (PIPE-template-schema); the affidavit, nominating-petition and
// write-in tracks of the partisan offices; the State Canvassing Board's canvass; the run plans of
// the family's office types; and the member-elected trustees of the statewide retirement systems,
// whose elections the systems hold themselves, with no public contest and no filing track.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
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
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'MN';

/** The state primary and the state general election of every even year (Minn. Stat. 204D.03). */
export const MN_STATE_PRIMARY_GENERAL = 'mn_state_primary_general';
/** The Senate's years: two-year terms from the year ending in 0, four-year terms after apportionment. */
export const MN_SENATE = 'mn_senate';
/** The retirement systems' own elections: no public contest. */
export const MN_PENSION_BOARD = 'mn_pension_board';
/** The partisan offices' tracks: affidavit, nominating petition and write-in request. */
export const MN_PARTISAN = 'mn_partisan';
/** The retirement systems' trustees file with the system, not an election official: no track. */
export const MN_PENSION_BOARD_TRACKS = 'mn_pension_board';

/** The office types whose run plan this part answers. */
export const MN_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-senate',
  'state-house',
] as const;

const STATUTE = 'https://www.revisor.mn.gov/statutes/cite';
const STATUTE_2024 = 'https://www.revisor.mn.gov/statutes/2024/cite';
const STATUTE_2022 = 'https://www.revisor.mn.gov/statutes/2022/cite';
const CONSTITUTION = 'https://www.revisor.mn.gov/constitution/';

/** The first and last contest years this part serves. */
export const MN_STATEWIDE_FIRST_YEAR = 2020;
export const MN_STATEWIDE_LAST_YEAR = 2100;

/** Texts read in the 2020, 2022 and later editions of the statutes: in force for every year served. */
const SERVED_FROM: IsoDate = `${String(MN_STATEWIDE_FIRST_YEAR)}-01-01`;
/** Laws 2024, chapter 112, article 2, section 31 (no effective date stated; Minn. Stat. 645.02). */
const SIXTEENTH_DAY_CANVASS_FROM: IsoDate = '2024-08-01';
/** Laws 2025, chapter 39, article 8, section 46: "effective on January 1, 2026". */
const NINETEENTH_DAY_WRITE_IN_FROM: IsoDate = '2026-01-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function statute(section: string, subdivision: string, quote: string): Citation {
  return cite(`Minn. Stat. ${section}${subdivision}`, `${STATUTE}/${section}`, quote);
}

const PRIMARY_DAY = statute(
  '204D.03',
  ', subd. 1',
  'The state primary shall be held on the second Tuesday in August in each even-numbered year to select the nominees of the major political parties for partisan offices and the nominees for nonpartisan offices to be filled at the state general election, other than presidential electors.',
);
const GENERAL_DAY = statute(
  '204D.03',
  ', subd. 2',
  'The state general election shall be held on the first Tuesday after the first Monday in November in each even-numbered year.',
);
const SENATE_TERMS = cite(
  'Minn. Const. art. IV, secs. 3 and 4; Minn. Stat. 204D.03',
  CONSTITUTION,
  'Senators shall be chosen for a term of four years, except to fill a vacancy and except there shall be an entire new election of all the senators at the first election of representatives after each new legislative apportionment provided for in this article.',
);
const FILING_PERIOD = statute(
  '204B.09',
  ', subd. 1(a)',
  '(a) Except as otherwise provided by this subdivision, affidavits of candidacy and nominating petitions for county, state, and federal offices filled at the state general election shall be filed not more than 84 days nor less than 70 days before the state primary.',
);
const FILING_HOUR = statute(
  '204B.09',
  ', subd. 1(c)',
  'No affidavit or petition shall be accepted later than 5:00 p.m. on the last day for filing.',
);
const WHERE_TO_FILE_TEXT =
  '(d) Affidavits and petitions for county offices must be filed with the county auditor of that county. Affidavits and petitions for federal offices must be filed with the secretary of state. Affidavits and petitions for state offices must be filed with the secretary of state or with the county auditor of the county in which the candidate maintains residence.';
const WHERE_TO_FILE = statute('204B.09', ', subd. 1(d)', WHERE_TO_FILE_TEXT);
const PETITION_SIGNING_TEXT =
  'Nominating petitions shall be signed during the period when petitions may be filed as provided in section 204B.09.';
const PETITION_SIGNING = statute('204B.08', ', subd. 1', PETITION_SIGNING_TEXT);
const MANNER_OF_NOMINATION_TEXT =
  'Candidates for any partisan office who do not seek the nomination of a major political party shall be nominated by nominating petition as provided in sections 204B.07 and 204B.08, and, except for presidential elector candidates, shall file an affidavit of candidacy as provided in section 204B.06.';
const BY_PRIMARY = statute(
  '204B.03',
  '',
  'Candidates of a major political party for any partisan office except presidential elector and all candidates for nonpartisan office shall apply for a place on the primary ballot by filing an affidavit of candidacy as provided in section 204B.06,',
);
const WITHDRAWAL = statute(
  '204B.12',
  ', subd. 1',
  "The affidavit shall request that official to withdraw the candidate's name from the ballot and shall be filed no later than two days after the last day for filing for the office.",
);
const FEE_STATE_OFFICES = statute(
  '204B.11',
  ', subd. 1(a)(1)',
  '(1) for the office of governor, lieutenant governor, attorney general, state auditor, secretary of state, representative in Congress, judge of the supreme court, judge of the court of appeals, or judge of the district court, $300;',
);
const FEE_US_SENATE = statute(
  '204B.11',
  ', subd. 1(a)(2)',
  '(2) for the office of senator in Congress, $400;',
);
const FEE_LEGISLATURE = statute(
  '204B.11',
  ', subd. 1(a)(3)',
  '(3) for office of senator or representative in the legislature, $100;',
);
const PETITION_STATEWIDE = statute(
  '204B.11',
  ', subd. 2(a)',
  '(a) for a state office voted on statewide, or for president of the United States, or United States senator, 2,000;',
);
const PETITION_CONGRESS = statute(
  '204B.11',
  ', subd. 2(b)',
  '(b) for a congressional office, 1,000;',
);
const PETITION_LEGISLATURE = statute(
  '204B.11',
  ', subd. 2(c)',
  '(c) for a county or legislative office, or for the office of district judge, 500; and',
);
const WRITE_IN_OPENS = statute(
  '204B.09',
  ', subd. 3(a)',
  'must file a written request with the filing office for the office sought not more than 84 days before the primary',
);
const WRITE_IN_HOUR = statute(
  '204B.09',
  ', subd. 3(a)',
  'The filing officer shall not accept a written request later than 5:00 p.m. on the last day for filing a written request.',
);
const WRITE_IN_WHERE = statute(
  '204B.09',
  ', subd. 3(a)',
  'A candidate for county, state, or federal office who wants write-in votes for the candidate to be counted must file a written request with the filing office for the office sought',
);
const PRIMARY_CANVASS = statute(
  '204C.32',
  ', subd. 2',
  'The State Canvassing Board shall meet at a public meeting space located in the Capitol complex area seven days after the state primary to canvass the certified copies of the county canvassing board reports received from the county auditors.',
);

type WriteInClose = { readonly daysBeforeGeneral: number; readonly citation: Citation };

/** Minn. Stat. 204B.09, subd. 3(a): the seventh day before the general, then the 19th from 2026. */
const WRITE_IN_CLOSE: readonly Versioned<WriteInClose>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: '2025-12-31',
    rule: {
      daysBeforeGeneral: 7,
      citation: cite(
        'Minn. Stat. 204B.09, subd. 3(a) (2024)',
        `${STATUTE_2024}/204B.09`,
        '(a) A candidate for county, state, or federal office who wants write-in votes for the candidate to be counted must file a written request with the filing office for the office sought not more than 84 days before the primary and no later than the seventh day before the general election.',
        SERVED_FROM,
        '2025-12-31',
      ),
    },
  },
  {
    validFrom: NINETEENTH_DAY_WRITE_IN_FROM,
    validTo: null,
    rule: {
      daysBeforeGeneral: 19,
      citation: cite(
        'Minn. Stat. 204B.09, subd. 3(a)',
        `${STATUTE}/204B.09`,
        '(a) A candidate for county, state, or federal office who wants write-in votes for the candidate to be counted must file a written request with the filing office for the office sought not more than 84 days before the primary and no later than the 19th day before the general election.',
        NINETEENTH_DAY_WRITE_IN_FROM,
      ),
    },
  },
];

type GeneralCanvass = {
  readonly day: (general: IsoDate, holidays: StateHolidays) => IsoDate;
  readonly citation: Citation;
};

/** Minn. Stat. 204C.33, subd. 3: the third Tuesday after the election, then its 16th day. */
const GENERAL_CANVASS: readonly Versioned<GeneralCanvass>[] = [
  {
    validFrom: SERVED_FROM,
    validTo: '2024-07-31',
    rule: {
      day: (general) => addDays(general, 21),
      citation: cite(
        'Minn. Stat. 204C.33, subd. 3 (2022)',
        `${STATUTE_2022}/204C.33`,
        'The State Canvassing Board shall meet at a public meeting space located in the Capitol complex area on the third Tuesday following the state general election to canvass the certified copies of the county canvassing board reports received from the county auditors',
        SERVED_FROM,
        '2024-07-31',
      ),
    },
  },
  {
    validFrom: SIXTEENTH_DAY_CANVASS_FROM,
    validTo: null,
    rule: {
      day: (general, holidays) => rollForward(addDays(general, 16), holidays),
      citation: cite(
        'Minn. Stat. 204C.33, subd. 3',
        `${STATUTE}/204C.33`,
        'The State Canvassing Board shall meet at a public meeting space located in the Capitol complex area on the 16th day following the state general election to canvass the certified copies of the county canvassing board reports received from the county auditors … If the 16th day falls on a state holiday, the canvassing board shall meet on the next business day.',
        SIXTEENTH_DAY_CANVASS_FROM,
      ),
    },
  },
];

/** The parties holding a primary in every year: the major parties of the 2024 and 2026 calendars. */
const PRIMARY_PARTIES = ['democratic_farmer_labor', 'republican'] as const;

/**
 * The other major parties of a year, as the Secretary of State's calendar for that year names them
 * ("2024 major parties are Legal Marijuana Now, Democratic-Farmer-Labor and Republican").
 */
const OTHER_MAJOR_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2024, ['legal_marijuana_now']],
]);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < MN_STATEWIDE_FIRST_YEAR || year > MN_STATEWIDE_LAST_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The second Tuesday in August of an even year (Minn. Stat. 204D.03, subd. 1). */
export function mnStatePrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

/** Minn. Stat. 645.15: a period's last day on a Saturday, Sunday or legal holiday is omitted. */
function rollForward(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', holidays(yearOf(d)));
}

/**
 * The Senate's election years. Art. IV, sec. 4: four-year terms, and an entire new election at the
 * first election of representatives after each apportionment, which art. IV, sec. 3 has the
 * legislature make at its first session after each federal census (the census of a year ending in
 * 0, the session of the year ending in 1). So senators are elected in the years ending in 2 and 6
 * for four years, and in the years ending in 0 for the two years until the next apportionment.
 */
export function isSenateYear(year: number): boolean {
  const digit = year % 10;
  return digit === 0 || digit === 2 || digit === 6;
}

function primaryParties(year: number): readonly string[] {
  return [...PRIMARY_PARTIES, ...(OTHER_MAJOR_PARTIES.get(year) ?? [])].sort();
}

function contestsOf(year: number, citation: Citation | null): readonly ContestOut[] {
  if (year % 2 !== 0) {
    return [];
  }
  const primary = mnStatePrimary(year);
  return [
    ...primaryParties(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: citation ?? PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: citation ?? GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case MN_STATE_PRIMARY_GENERAL:
      assertServed(year);
      return contestsOf(year, null);
    case MN_SENATE:
      assertServed(year);
      return isSenateYear(year) ? contestsOf(year, SENATE_TERMS) : [];
    default:
      return [];
  }
}

const computed = <T>(value: T, citation: Citation): Computed<T> => ({ value, citation });

function feeFor(officeTypeId: string): Computed<FeeRule> | null {
  const fixed = (dollars: number, citation: Citation): Computed<FeeRule> =>
    computed({ kind: 'fixed', cents: dollars * 100 }, citation);
  switch (officeTypeId) {
    case 'governor':
    case 'statewide-executive-other':
    case 'attorney-general':
    case 'secretary-of-state':
    case 'us-house':
      return fixed(300, FEE_STATE_OFFICES);
    case 'us-senate':
      return fixed(400, FEE_US_SENATE);
    case 'state-senate':
    case 'state-house':
      return fixed(100, FEE_LEGISLATURE);
    default:
      return null;
  }
}

function petitionInPlace(officeTypeId: string): TrackOut['alternatives'] {
  const signatures = (count: number, citation: Citation) => [
    {
      kind: 'petition_in_lieu_of_fee' as const,
      signatures: computed<SignatureRule>({ kind: 'fixed', count }, citation),
    },
  ];
  switch (officeTypeId) {
    case 'governor':
    case 'statewide-executive-other':
    case 'attorney-general':
    case 'secretary-of-state':
    case 'us-senate':
      return signatures(2000, PETITION_STATEWIDE);
    case 'us-house':
      return signatures(1000, PETITION_CONGRESS);
    case 'state-senate':
    case 'state-house':
      return signatures(500, PETITION_LEGISLATURE);
    default:
      return [];
  }
}

function whereToFile(officeTypeId: string): Computed<string> {
  const federal = officeTypeId === 'us-house' || officeTypeId === 'us-senate';
  return computed(
    federal
      ? 'the Secretary of State'
      : 'the Secretary of State, or the county auditor of the county where the candidate lives',
    WHERE_TO_FILE,
  );
}

type Window = { readonly opens: IsoDate; readonly closes: IsoDate };

/** The 84th to the 70th day before the state primary, the last day moved off a non-business day. */
function filingWindow(year: number, holidays: StateHolidays): Window {
  const primary = mnStatePrimary(year);
  return {
    opens: daysBefore(primary, 84),
    closes: rollForward(daysBefore(primary, 70), holidays),
  };
}

function partyPrimaryTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const window = filingWindow(year, holidays);
  return {
    track: 'party_primary',
    opensOn: computed(window.opens, FILING_PERIOD),
    closesOn: computed(window.closes, FILING_PERIOD),
    closesTime: computed('17:00', FILING_HOUR),
    petitionOpens: null,
    petitionDue: null,
    fee: feeFor(office.officeTypeId),
    signatures: computed<SignatureRule>({ kind: 'none' }, BY_PRIMARY),
    alternatives: petitionInPlace(office.officeTypeId),
    whereToFile: whereToFile(office.officeTypeId),
    withdrawalDeadline: computed(rollForward(addDays(window.closes, 2), holidays), WITHDRAWAL),
  };
}

function independentTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const window = filingWindow(year, holidays);
  return {
    track: 'independent',
    opensOn: computed(window.opens, FILING_PERIOD),
    closesOn: computed(window.closes, FILING_PERIOD),
    closesTime: computed('17:00', FILING_HOUR),
    petitionOpens: computed(window.opens, PETITION_SIGNING),
    petitionDue: computed(window.closes, FILING_PERIOD),
    fee: feeFor(office.officeTypeId),
    // Minn. Stat. 204B.08, subd. 3 asks for the lesser of a share of the last general election's
    // voters and a fixed number, which no SignatureRule expresses: not known yet.
    signatures: null,
    alternatives: petitionInPlace(office.officeTypeId),
    whereToFile: whereToFile(office.officeTypeId),
    withdrawalDeadline: null,
  };
}

function writeInTrack(general: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(general);
  const close = selectVersion(WRITE_IN_CLOSE, general);
  return {
    track: 'write_in',
    opensOn: computed(daysBefore(mnStatePrimary(year), 84), WRITE_IN_OPENS),
    closesOn: computed(
      rollForward(daysBefore(general, close.daysBeforeGeneral), holidays),
      close.citation,
    ),
    closesTime: computed('17:00', WRITE_IN_HOUR),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, close.citation),
    signatures: computed<SignatureRule>({ kind: 'none' }, close.citation),
    alternatives: [],
    whereToFile: computed('the filing office for the office sought', WRITE_IN_WHERE),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== MN_PARTISAN) {
    return [];
  }
  const year = yearOf(contest.date);
  assertServed(year);
  switch (contest.kind) {
    case 'primary':
      return [partyPrimaryTrack(office, year, holidays)];
    case 'general':
      return [independentTrack(office, year, holidays), writeInTrack(contest.date, holidays)];
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

/**
 * The State Canvassing Board's day after a state general election (Minn. Stat. 204C.33, subd. 3),
 * for every office it declares: federal offices and state offices voted on in more than one county.
 */
export function mnStateGeneralCanvass(
  general: IsoDate,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const canvass = selectVersion(GENERAL_CANVASS, general);
  return computed(canvass.day(general, holidays), canvass.citation);
}

function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (office.schedule !== MN_STATE_PRIMARY_GENERAL && office.schedule !== MN_SENATE) {
    return null;
  }
  if (contest.kind === 'primary') {
    return computed(addDays(contest.date, 7), PRIMARY_CANVASS);
  }
  if (contest.kind === 'general') {
    return mnStateGeneralCanvass(contest.date, holidays);
  }
  return null;
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, subdivision: string, quote: string): Note {
  return {
    quote,
    sourceUrl: `${STATUTE}/${section}`,
    ruleCitation: `Minn. Stat. ${section}${subdivision}`,
  };
}

const CAUCUS_STATEMENT = note(
  '204B.06',
  ', subd. 2',
  "A candidate who seeks the nomination of a major political party for a partisan office shall state on the affidavit of candidacy that the candidate either participated in that party's most recent precinct caucus or intends to vote for a majority of that party's candidates at the next ensuing general election.",
);
const BY_PETITION = note('204B.03', '', MANNER_OF_NOMINATION_TEXT);
const SIGNING_PERIOD = note('204B.08', ', subd. 1', PETITION_SIGNING_TEXT);
const NOTARIAL_OFFICER = note(
  '204B.09',
  ', subd. 1(b)',
  '(b) Notwithstanding other law to the contrary, the affidavit of candidacy must be signed in the presence of a notarial officer or an individual authorized to administer oaths under section 358.10.',
);
const FEE_OR_PETITION = note(
  '204B.11',
  ', subd. 2',
  'At the time of filing an affidavit of candidacy, a candidate may present a petition in place of the filing fee.',
);
const FILING_OFFICE = note('204B.09', ', subd. 1(d)', WHERE_TO_FILE_TEXT);
const WRITE_IN_REQUEST = note(
  '204B.09',
  ', subd. 3(a)',
  'A candidate for county, state, or federal office who wants write-in votes for the candidate to be counted must file a written request with the filing office for the office sought',
);
// A candidate forms the committee before accepting more than $750, a date the data does not
// hold: no anchor (D-330).
const PRINCIPAL_COMMITTEE = note(
  '10A.105',
  ', subd. 1',
  'A candidate must not accept contributions from a source, other than self, in aggregate in excess of $750 or accept a public subsidy unless the candidate designates and causes to be formed a single principal campaign committee for each office sought.',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;

/** The generic steps in their order with `register_committee` after `prepare_declaration`. */
function steps(notes: StepNotes): RunPlanTemplateStep[] {
  const out: RunPlanTemplateStep[] = [];
  for (const step of GENERIC_RUN_PLAN_STEPS) {
    out.push({ ...step, formKinds: [...step.formKinds], note: notes[step.id] ?? null });
    if (step.id === 'prepare_declaration') {
      out.push({
        id: 'register_committee',
        when: 'always',
        anchor: null,
        offsetDays: 0,
        ruleCitation: null,
        formKinds: ['finance_registration'],
        note: PRINCIPAL_COMMITTEE,
      });
    }
  }
  return out;
}

function template(notes: StepNotes): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: steps({
      prepare_declaration: NOTARIAL_OFFICER,
      file_paperwork: FILING_OFFICE,
      ...notes,
    }),
    // The notarial officer's fee, a paid notice and campaign funds for child care: no section read
    // states them.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function only(t: RunPlanTemplate): readonly Versioned<RunPlanTemplate>[] {
  return [{ validFrom: t.validFrom, validTo: null, rule: t }];
}

/** One template per track this part's offices file on; each in force from the first year served. */
const RUN_PLANS: ReadonlyMap<TrackKind, readonly Versioned<RunPlanTemplate>[]> = new Map([
  [
    'party_primary',
    only(template({ choose_ballot_line: CAUCUS_STATEMENT, pay_filing_fee: FEE_OR_PETITION })),
  ],
  [
    'independent',
    only(
      template({
        choose_ballot_line: BY_PETITION,
        collect_signatures: SIGNING_PERIOD,
        pay_filing_fee: FEE_OR_PETITION,
      }),
    ),
  ],
  [
    'write_in',
    only(template({ prepare_declaration: WRITE_IN_REQUEST, file_paperwork: WRITE_IN_REQUEST })),
  ],
]);

const RUN_PLAN_TYPES: ReadonlySet<string> = new Set(MN_STATEWIDE_RUN_PLAN_TYPES);

/** The template for an office type of this family and a track it files on, or null. */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  const versions = track === null ? undefined : RUN_PLANS.get(track);
  if (!RUN_PLAN_TYPES.has(officeTypeId) || versions === undefined || on < SERVED_FROM) {
    return null;
  }
  return selectVersion(versions, on);
}

export const mnStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [MN_STATE_PRIMARY_GENERAL, MN_SENATE, MN_PENSION_BOARD],
  trackSets: [MN_PARTISAN, MN_PENSION_BOARD_TRACKS],
  runPlanOfficeTypes: MN_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan,
};
