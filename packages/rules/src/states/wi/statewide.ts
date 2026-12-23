// Wisconsin's statewide family part (D-950, D-951): the partisan primary and the general election
// of the constitutional officers, the Legislature and Congress; the Senate's odd- and even-numbered
// districts in alternate general elections; the nomination-paper tracks of the party and
// independent candidates; the Elections Commission's state canvass; the run plans of the family's
// office types; and the participant-elected members of the retirement boards, whose elections the
// Department of Employee Trust Funds holds, with no public contest and no filing track.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import {
  TUESDAY,
  addDays,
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
import { statutePage } from './statutes.ts';

const STATE = 'WI';

/** The constitutional officers: elected in 1970 and every 4 years after (Wis. Const. art. VI, sec. 1). */
export const WI_STATEWIDE = 'wi_statewide';
/** The Senate: the odd- and even-numbered districts in alternate general elections (art. IV, sec. 5). */
export const WI_SENATE = 'wi_senate';
/** The offices filled at every general election: the Assembly and Congress (Wis. Stat. 5.02 (5)). */
export const WI_GENERAL = 'wi_general';
/** The retirement boards' own elections: no public contest. */
export const WI_PENSION_BOARD = 'wi_pension_board';
/** The partisan offices' tracks: party and independent nomination papers. */
export const WI_PARTISAN = 'wi_partisan';
/** The retirement boards' members file with the department, not an election official: no track. */
export const WI_PENSION_BOARD_TRACKS = 'wi_pension_board';

/** The office types whose run plan this part answers. */
export const WI_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
] as const;

const STATUTE = 'https://docs.legis.wisconsin.gov/statutes/statutes';
const CONSTITUTION = 'https://docs.legis.wisconsin.gov/document/wisconsinconstitution/top.pdf';

/** The first and last contest years this part serves. */
export const WI_STATEWIDE_FIRST_YEAR = 2022;
export const WI_STATEWIDE_LAST_YEAR = 2100;

/** Texts read in the edition published December 4, 2026: in force for every year served. */
const SERVED_FROM: IsoDate = `${String(WI_STATEWIDE_FIRST_YEAR)}-01-01`;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

/** `Wis. Stat. 8.15 (6) (d)` from section `8.15` and the rest ` (6) (d)`. */
function statute(section: string, rest: string, quote: string): Citation {
  return cite(
    `Wis. Stat. ${section}${rest}`,
    statutePage(section, `${STATUTE}/${section.replace('.', '/')}`),
    quote,
  );
}

const PRIMARY_DAY = statute(
  '5.02',
  ' (12s)',
  '“Partisan primary” means the primary held the 2nd Tuesday in August to nominate candidates to be voted for at the general election.',
);
const GENERAL_DAY = statute(
  '5.02',
  ' (5)',
  '“General election” means the election held in even-numbered years on the Tuesday after the first Monday in November to elect United States senators, representatives in congress, presidential electors, state senators, representatives to the assembly, district attorneys, state officers other than the state superintendent and judicial officers, and county officers other than supervisors and county executives.',
);
const STATE_OFFICERS_CYCLE = cite(
  'Wis. Const. art. VI, sec. 1; art. V, secs. 1 and 3',
  CONSTITUTION,
  'The qualified electors of this state, at the times and places of choosing the members of the legislature, shall in 1970 and every 4 years thereafter elect a secretary of state, treasurer and attorney general who shall hold their offices for 4 years.',
);
const SENATE_CYCLE = cite(
  'Wis. Const. art. IV, sec. 5',
  CONSTITUTION,
  'The senate districts shall be numbered in the regular series, and the senators shall be chosen alternately from the odd and even-numbered districts for the term of 4 years.',
);
const PARTY_PAPERS = statute(
  '8.15',
  ' (1)',
  'Nomination papers may be circulated no sooner than April 15 preceding the general election and may be filed no later than 5 p.m. on June 1 preceding the partisan primary, except as authorized in this subsection.',
);
const INDEPENDENT_PAPERS = statute(
  '8.20',
  ' (8) (a)',
  'Nomination papers for independent candidates for any office to be voted upon at a general election, except president, vice president and presidential elector, may be circulated no sooner than April 15 preceding the election and may be filed no later than 5 p.m. on the June 1 preceding the partisan primary, except as authorized in this paragraph.',
);
const PARTY_WHERE = statute(
  '8.15',
  ' (8) (a)',
  'For state offices and the offices of U.S. senator and representative in congress, in the office of the commission.',
);
const INDEPENDENT_WHERE = statute(
  '8.20',
  ' (7)',
  'Nomination papers shall be filed in the office of the commission for all state offices and the offices of U.S. senator and representative in congress',
);
const PRIMARY_CANVASS = statute(
  '7.70',
  ' (3) (a)',
  'Except for a presidential election, the chairperson of the commission or a designee of the chairperson appointed by the chairperson to canvass a specific election shall publicly canvass the returns and make his or her certifications and determinations on or before the 2nd Tuesday following a spring primary; the 15th day of May following a spring election; the 3rd Wednesday following a partisan primary; the first day of December following a general election; the 2nd Thursday following a special primary; or within 18 days after any special election.',
);
const PRESIDENTIAL_CANVASS = statute(
  '7.70',
  ' (3) (cm)',
  'For a presidential election, the chairperson of the commission or the chairperson’s designee shall conclude the state canvass and make his or her certifications and determinations no later than 21 days after the date of the presidential election.',
);

type Signatures = { readonly min: number; readonly max: number; readonly citation: Citation };

const STATEWIDE_SIGNATURES: Signatures = {
  min: 2000,
  max: 4000,
  citation: statute(
    '8.15',
    ' (6) (a)',
    '(a) For statewide offices, not less than 2,000 nor more than 4,000 electors.',
  ),
};
const CONGRESS_SIGNATURES: Signatures = {
  min: 1000,
  max: 2000,
  citation: statute(
    '8.15',
    ' (6) (b)',
    '(b) For representatives in congress, not less than 1,000 nor more than 2,000 electors.',
  ),
};
const SENATE_SIGNATURES: Signatures = {
  min: 400,
  max: 800,
  citation: statute(
    '8.15',
    ' (6) (c)',
    '(c) For state senators, not less than 400 nor more than 800 electors.',
  ),
};
const ASSEMBLY_SIGNATURES: Signatures = {
  min: 200,
  max: 400,
  citation: statute(
    '8.15',
    ' (6) (d)',
    '(d) For representatives to the assembly, not less than 200 nor more than 400 electors.',
  ),
};
const INDEPENDENT_COUNT = statute(
  '8.20',
  ' (4)',
  'The number of required signatures on nomination papers for independent candidates shall be the same as the number specified in s. 8.15 (6).',
);

/**
 * The parties holding a partisan primary: the five parties of the Clark County Clerk's notice of
 * the August 11, 2026 partisan primary, the template's `parties_with_primaries`.
 */
const PRIMARY_PARTIES = [
  'constitution',
  'democratic',
  'libertarian',
  'republican',
  'wisconsin_green',
] as const;

/** Senate group A holds the odd-numbered districts (2022, 2026), group B the even (2024, 2028). */
const SENATE_GROUP_YEAR_MOD_4: ReadonlyMap<string, number> = new Map([
  ['A', 2],
  ['B', 0],
]);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < WI_STATEWIDE_FIRST_YEAR || year > WI_STATEWIDE_LAST_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

/** The 2nd Tuesday in August (Wis. Stat. 5.02 (12s)). */
export function wiPartisanPrimary(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

/** Whether a Senate office's group is elected in `year`; an office with no known group is refused. */
export function isSenateYear(office: OfficeRef, year: number): boolean {
  const remainder =
    office.staggerGroup === null ? undefined : SENATE_GROUP_YEAR_MOD_4.get(office.staggerGroup);
  if (remainder === undefined) {
    throw new RangeError(
      `${STATE}: no Senate group ${String(office.staggerGroup)} for ${office.templateKey}`,
    );
  }
  return mod(year, 4) === remainder;
}

/** One primary per party on the 2nd Tuesday in August and the general in November. */
function partisanContests(year: number, cycle: Citation | null): readonly ContestOut[] {
  const primary = wiPartisanPrimary(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: cycle ?? PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: cycle ?? GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case WI_STATEWIDE:
      assertServed(year);
      // 1970 and every 4 years after: 2022, 2026, 2030.
      return mod(year - 1970, 4) === 0 ? partisanContests(year, STATE_OFFICERS_CYCLE) : [];
    case WI_SENATE:
      assertServed(year);
      return isSenateYear(office, year) ? partisanContests(year, SENATE_CYCLE) : [];
    case WI_GENERAL:
      assertServed(year);
      return mod(year, 2) === 0 ? partisanContests(year, null) : [];
    case WI_PENSION_BOARD:
      // The Department of Employee Trust Funds conducts the boards' elections among the
      // participants (Wis. Stat. 15.16 (1), 15.165 (3) (a)): no public election.
      return [];
    default:
      return [];
  }
}

const computed = <T>(value: T, citation: Citation): Computed<T> => ({ value, citation });

function signaturesFor(officeTypeId: string): Signatures | null {
  switch (officeTypeId) {
    case 'governor':
    case 'statewide-executive-other':
    case 'attorney-general':
    case 'secretary-of-state':
    case 'state-treasurer':
    case 'us-senate':
      return STATEWIDE_SIGNATURES;
    case 'us-house':
      return CONGRESS_SIGNATURES;
    case 'state-senate':
      return SENATE_SIGNATURES;
    case 'state-house':
      return ASSEMBLY_SIGNATURES;
    default:
      return null;
  }
}

function range(signatures: Signatures | null, citation?: Citation): Computed<SignatureRule> | null {
  return signatures === null
    ? null
    : computed<SignatureRule>(
        { kind: 'range', min: signatures.min, max: signatures.max },
        citation ?? signatures.citation,
      );
}

/**
 * June 1, moved to the next business day when it falls on a Saturday, a Sunday or a legal holiday:
 * Wis. Stat. 990.001 (4) (b) for a Sunday or holiday and (c) for a Saturday when the filing office
 * is closed, as the 2024 notices show (June 1, 2024, a Saturday; filed by Monday, June 3).
 */
function june1(year: number, holidays: StateHolidays): IsoDate {
  const d: IsoDate = `${String(year)}-06-01`;
  return roll(d, 'next_business_day', holidays(year));
}

function partyTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const closes = june1(year, holidays);
  return {
    track: 'party_primary',
    opensOn: null,
    closesOn: computed(closes, PARTY_PAPERS),
    closesTime: computed('17:00', PARTY_PAPERS),
    petitionOpens: computed(`${String(year)}-04-15`, PARTY_PAPERS),
    petitionDue: computed(closes, PARTY_PAPERS),
    // Petition-only filing; Wisconsin charges no filing fee for nomination papers.
    fee: computed({ kind: 'none' }, PARTY_PAPERS),
    signatures: range(signaturesFor(office.officeTypeId)),
    alternatives: [],
    whereToFile: computed('the Wisconsin Elections Commission', PARTY_WHERE),
    withdrawalDeadline: null,
  };
}

function independentTrack(office: OfficeRef, year: number, holidays: StateHolidays): TrackOut {
  const closes = june1(year, holidays);
  const signatures = signaturesFor(office.officeTypeId);
  return {
    track: 'independent',
    opensOn: null,
    closesOn: computed(closes, INDEPENDENT_PAPERS),
    closesTime: computed('17:00', INDEPENDENT_PAPERS),
    petitionOpens: computed(`${String(year)}-04-15`, INDEPENDENT_PAPERS),
    petitionDue: computed(closes, INDEPENDENT_PAPERS),
    fee: computed({ kind: 'none' }, INDEPENDENT_PAPERS),
    signatures:
      signatures === null
        ? null
        : range(signatures, {
            ...signatures.citation,
            citation: `Wis. Stat. 8.20 (4); ${signatures.citation.citation}`,
            quote: `${INDEPENDENT_COUNT.quote} … ${signatures.citation.quote}`,
          }),
    alternatives: [],
    whereToFile: computed('the Wisconsin Elections Commission', INDEPENDENT_WHERE),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== WI_PARTISAN) {
    return [];
  }
  const year = yearOf(contest.date);
  assertServed(year);
  switch (contest.kind) {
    case 'primary':
      return [partyTrack(office, year, holidays)];
    case 'general':
      return [independentTrack(office, year, holidays)];
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

/** A presidential election: the general election of a year divisible by 4 (U.S. Const. art. II). */
function isPresidential(general: IsoDate): boolean {
  return mod(yearOf(general), 4) === 0;
}

/**
 * The Elections Commission's canvass deadline (Wis. Stat. 7.70 (3)): the 3rd Wednesday after a
 * partisan primary, December 1 after a general election, and 21 days after a presidential election.
 */
export function wiStateCanvass(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind === 'primary') {
    // The Wednesday after the Tuesday primary is the 1st, so the 3rd is 15 days on.
    return computed(addDays(contest.date, 15), PRIMARY_CANVASS);
  }
  if (contest.kind === 'general') {
    return isPresidential(contest.date)
      ? computed(addDays(contest.date, 21), PRESIDENTIAL_CANVASS)
      : computed(`${contest.date.slice(0, 4)}-12-01`, PRIMARY_CANVASS);
  }
  return null;
}

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (
    office.schedule !== WI_STATEWIDE &&
    office.schedule !== WI_SENATE &&
    office.schedule !== WI_GENERAL
  ) {
    return null;
  }
  return wiStateCanvass(contest);
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, rest: string, quote: string): Note {
  return {
    quote,
    sourceUrl: statutePage(section, `${STATUTE}/${section.replace('.', '/')}`),
    ruleCitation: `Wis. Stat. ${section}${rest}`,
  };
}

const PARTY_LINE = note(
  '8.15',
  ' (7)',
  'A candidate may not run in more than one party primary at the same time.',
);
const INDEPENDENT_LINE = note(
  '8.20',
  ' (9)',
  'Persons nominated by nomination papers without a recognized political party designation shall be placed on the official ballot at the general election and at any partisan election to the right or below the recognized political party candidates in their own column or row designated “Independent”.',
);
const DECLARATION = note(
  '8.21',
  ' (1)',
  'Each candidate, except a candidate for presidential elector under s. 8.20 (2) (d), shall file a declaration of candidacy, no later than the latest time provided for filing nomination papers under s. 8.10 (2) (a), 8.15 (1), 8.20 (8) (a) or 8.50 (3) (a), or the time provided under s. 8.16 (2) or 8.35 (2) (c).',
);
const PARTY_FILING_OFFICE = note(
  '8.15',
  ' (8) (a)',
  'For state offices and the offices of U.S. senator and representative in congress, in the office of the commission.',
);
const INDEPENDENT_FILING_OFFICE = note(
  '8.20',
  ' (7)',
  'Nomination papers shall be filed in the office of the commission for all state offices and the offices of U.S. senator and representative in congress',
);
// The registration statement goes with the nomination papers when it was not filed before; the
// committee registers as soon as practicable after the person becomes a candidate, a date the data
// does not hold: no anchor (D-330).
const REGISTRATION = note(
  '8.15',
  ' (4) (b)',
  'If a candidate for state or local office has not filed a registration statement under s. 11.0202 (1) (a) at the time he or she files nomination papers, the candidate shall file the statement with the papers.',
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
        note: REGISTRATION,
      });
    }
  }
  return out;
}

function template(notes: StepNotes): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: steps({ prepare_declaration: DECLARATION, ...notes }),
    // A notary's fee, a paid notice and campaign funds for child care: no section read states them.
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
    only(template({ choose_ballot_line: PARTY_LINE, file_paperwork: PARTY_FILING_OFFICE })),
  ],
  [
    'independent',
    only(
      template({ choose_ballot_line: INDEPENDENT_LINE, file_paperwork: INDEPENDENT_FILING_OFFICE }),
    ),
  ],
]);

const RUN_PLAN_TYPES: ReadonlySet<string> = new Set(WI_STATEWIDE_RUN_PLAN_TYPES);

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

export const wiStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [WI_STATEWIDE, WI_SENATE, WI_GENERAL, WI_PENSION_BOARD],
  trackSets: [WI_PARTISAN, WI_PENSION_BOARD_TRACKS],
  runPlanOfficeTypes: WI_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
