// Oregon's statewide family part (PIPE-rules-api; D-950): the Governor, the Secretary of State, the
// State Treasurer, the Attorney General, the Commissioner of the Bureau of Labor and Industries,
// the Legislative Assembly and the federal offices. The primary and general elections (ORS
// 254.056), the declaration of candidacy or nominating petition of 249.037 with its fees (249.056),
// the incumbent's earlier deadline of 260.034 (from January 1, 2026), the certificate of nomination
// of a nonaffiliated or minor-party candidate (249.722), the withdrawal deadlines (249.170,
// 249.830), the next business day of 246.021, the canvass of 254.555 and the run plans. The
// holidays are those of `holidays.ts`, which the composition passes in.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'OR';
const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The Governor: elected in 2022 and every four years (Or. Const. art. V, § 1). */
export const OR_GOVERNOR = 'or_governor';
/** The Secretary of State, the State Treasurer and the Attorney General: 2024 and every four years. */
export const OR_EXECUTIVE = 'or_executive';
/** The Commissioner of the Bureau of Labor and Industries: 2022 and every four years, nonpartisan. */
export const OR_LABOR_COMMISSIONER = 'or_labor_commissioner';
/** The Senate and the House of Representatives: every even year; the Senate's classes by stagger. */
export const OR_LEGISLATURE = 'or_legislature';
/** The members of Congress: every even year. */
export const OR_FEDERAL = 'or_federal';

/** A major party's primary; a nonaffiliated or minor-party certificate for the general. */
export const OR_PARTISAN = 'or_partisan';
/** A nonpartisan state office's declaration or petition for the primary. */
export const OR_NONPARTISAN = 'or_nonpartisan';

const OWN_SCHEDULES: readonly string[] = [
  OR_GOVERNOR,
  OR_EXECUTIVE,
  OR_LABOR_COMMISSIONER,
  OR_LEGISLATURE,
  OR_FEDERAL,
];
const OWN_TRACK_SETS: readonly string[] = [OR_PARTISAN, OR_NONPARTISAN];

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2018;
const LAST_SERVED_YEAR = 2100;
/** The first day of the earliest election year the part serves. */
const TEXT_FROM: IsoDate = '2018-01-01';
/** ORS 260.034 (2024 Or. Laws ch. 9, § 17b) "becomes operative on January 1, 2026". */
const INCUMBENT_FROM: IsoDate = '2026-01-01';
/** The first contests whose canvass the 37-day text of ORS 254.555 serves (the 2022 calendar). */
const CANVASS_FROM: IsoDate = '2022-01-01';
/** The first election year whose primary's parties an official page names (PRIMARY_PARTIES). */
const FIRST_PARTY_LIST_YEAR = 2026;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

/** A section of the Oregon Revised Statutes, on its chapter's page. */
function statute(section: string, quote: string, validFrom: IsoDate = TEXT_FROM): Citation {
  const chapter = section.split('.')[0] ?? '';
  return {
    citation: `ORS ${section}`,
    sourceUrl: `${ORS}ors${chapter}.html`,
    quote,
    validFrom,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------
// Election days (ORS 254.056).

const PRIMARY_DAY = statute(
  '254.056(2)',
  '(2) The primary election shall be held on the third Tuesday in May of each even-numbered year.',
);
const GENERAL_DAY = statute(
  '254.056(1)',
  '(1) The general election shall be held on the first Tuesday after the first Monday in November of each even-numbered year.',
);
/** ORS 249.088 (1)(b): a nonpartisan candidate with a majority at the primary is elected. */
const ELECTED_AT_PRIMARY = statute(
  '249.088(1)(b)',
  '(b) If a candidate for nonpartisan office receives a majority of votes cast for the office, that candidate is elected.',
);

/** The third Tuesday in May (ORS 254.056 (2)). */
export function orPrimaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

/**
 * The major parties, as the Secretary of State's Blue Book page "Political Parties" lists them under
 * "Major Parties": the Democratic Party and the Republican Party. A major party nominates at the
 * primary (ORS 254.056 (2)). No official page read names the major parties of an earlier primary,
 * so a primary before 2026 is not given.
 */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function general(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

/** Each major party's primary and the general (D-322). */
function partisanContests(year: number): readonly ContestOut[] {
  if (year < FIRST_PARTY_LIST_YEAR) {
    return [general(year)];
  }
  const primary = orPrimaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    general(year),
  ];
}

/**
 * The nonpartisan primary, which elects a candidate with a majority (ORS 249.088 (1)(b)), and the
 * general, where the two leading candidates meet when none has one (249.088 (1)(a)).
 */
function nonpartisanContests(year: number): readonly ContestOut[] {
  return [
    {
      date: orPrimaryDay(year),
      kind: 'primary',
      party: null,
      dateCitation: ELECTED_AT_PRIMARY,
      electsOutright: true,
    },
    general(year),
  ];
}

const GOVERNOR_FIRST_YEAR = 2022;
const EXECUTIVE_FIRST_YEAR = 2024;
const LABOR_COMMISSIONER_FIRST_YEAR = 2022;
const TERM = 4;

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case OR_GOVERNOR:
      return mod(year - GOVERNOR_FIRST_YEAR, TERM) === 0 ? partisanContests(year) : [];
    case OR_EXECUTIVE:
      return mod(year - EXECUTIVE_FIRST_YEAR, TERM) === 0 ? partisanContests(year) : [];
    case OR_LABOR_COMMISSIONER:
      return mod(year - LABOR_COMMISSIONER_FIRST_YEAR, TERM) === 0 ? nonpartisanContests(year) : [];
    case OR_LEGISLATURE:
      // Or. Const. art. IV, § 4: representatives serve two years and half the senators are elected
      // biennially; the Senate's classes come from the template's district groups.
      return isEven(year) ? partisanContests(year) : [];
    case OR_FEDERAL:
      // A Senate class's years come from its stagger.
      return isEven(year) ? partisanContests(year) : [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (ORS 246.021, 249.035, 249.037, 249.056, 249.170, 249.722, 249.830, 260.034).

const WINDOW = statute(
  '249.037(1)',
  '(1) Except as otherwise provided in this section, a nominating petition or declaration of candidacy shall be filed not sooner than the 250th day and not later than the 70th day before the date of the nominating election.',
);
const WINDOW_OPENS_DAYS = 250;
const WINDOW_CLOSES_DAYS = 70;

const INCUMBENT = statute(
  '260.034',
  'Notwithstanding any other provision of law, an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
  INCUMBENT_FROM,
);
const INCUMBENT_EARLIER_DAYS = 7;

const CERTIFICATE = statute(
  '249.722(1)',
  '(1) Except as provided in subsection (3) of this section, a certificate of nomination of a candidate for public office shall be filed not sooner than the 15th day after the date of the primary election and not later than the 70th day before the date of the general election.',
);
const CERTIFICATE_OPENS_DAYS = 15;
const CERTIFICATE_CLOSES_DAYS = 70;

/** ORS 246.021 (1): received by 5 p.m., or on the next business day after a weekend or holiday. */
const RECEIVED_BY = statute(
  '246.021(1)',
  '(1) Except as provided in ORS 247.012 and subsection (2) of this section, an election document and an accompanying payment of fees required to be filed with the Secretary of State, county clerk or other filing officer must be delivered to and actually received at the office of the designated officer not later than 5 p.m. of the day the document or fee is due or, if the day due is a Saturday, Sunday or holiday, on the next business day.',
);

const WITH_SECRETARY = statute(
  '249.035(1)',
  '(1) State office, United States Senator or Representative in Congress shall be filed with the Secretary of State.',
);
const CERTIFICATE_WITH_SECRETARY = statute(
  '249.722(2)(a)',
  '(a) State office, United States Senator or Representative in Congress shall be filed with the Secretary of State.',
);

const WITHDRAW_BEFORE_PRIMARY = statute(
  '249.170(1)',
  '(1) A candidate who has filed a declaration of candidacy or a nominating petition may withdraw not later than the 67th day before the date of the primary election by filing a statement of withdrawal with the filing officer with whom the declaration or petition was filed.',
);
const WITHDRAW_CERTIFICATE = statute(
  '249.830(2)(b)',
  '(b) Filed not later than the 67th day before the general election.',
);
const WITHDRAW_DAYS = 67;

const FEE_150 = statute('249.056(1)(a)', '(a) United States Senator, $150.');
const FEE_100 = statute(
  '249.056(1)(b)',
  '(b) Governor, Secretary of State, State Treasurer, Attorney General, Commissioner of the Bureau of Labor and Industries, Representative in Congress, judge of the Supreme Court, Court of Appeals or Oregon Tax Court, or executive officer or auditor of a metropolitan service district, $100.',
);
const FEE_25 = statute(
  '249.056(1)(d)',
  '(d) State Senator or Representative or councilor of a metropolitan service district under ORS chapter 268, $25.',
);

/** The declaration's fee by office type (ORS 249.056 (1)). */
const FEES: ReadonlyMap<string, Computed<FeeRule>> = new Map([
  ['us-senate', computed<FeeRule>({ kind: 'fixed', cents: 15000 }, FEE_150)],
  ...[
    'governor',
    'secretary-of-state',
    'state-treasurer',
    'attorney-general',
    'labor-commissioner',
    'us-house',
  ].map((type): [string, Computed<FeeRule>] => [
    type,
    computed<FeeRule>({ kind: 'fixed', cents: 10000 }, FEE_100),
  ]),
  ...['state-senate', 'state-house'].map((type): [string, Computed<FeeRule>] => [
    type,
    computed<FeeRule>({ kind: 'fixed', cents: 2500 }, FEE_25),
  ]),
]);

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

/** The holidays of the date's year with the years around it, so a roll across New Year finds both. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  const years = [year - 1, year, year + 1].filter(
    (y) => y >= FIRST_SERVED_YEAR - 1 && y <= LAST_SERVED_YEAR,
  );
  return { state: STATE, year, holidays: years.flatMap((y) => holidays(y).holidays) };
}

/** A document due on a Saturday, a Sunday or a holiday is due the next business day (246.021). */
function due(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

const FIVE_PM = computed('17:00', RECEIVED_BY);

/**
 * A declaration of candidacy or nominating petition for the primary (ORS 249.037): a major party's
 * candidate (`party_primary`), a nonpartisan office's candidate (`nonpartisan`), or, from 2026, an
 * incumbent seeking the same office, whose deadline is seven days earlier (260.034). The fee may
 * be paid or a petition filed instead (249.056, 249.068, 249.072); the petition's count is the
 * lesser of a fixed number and a share of an earlier vote, which no signature rule states.
 */
function declaration(ctx: FilingContext, track: TrackKind, incumbent: boolean): TrackOut {
  const primary = ctx.contest.date;
  const earlier = incumbent ? INCUMBENT_EARLIER_DAYS : 0;
  const closing = incumbent ? INCUMBENT : WINDOW;
  return {
    track,
    opensOn: computed(daysBefore(primary, WINDOW_OPENS_DAYS), WINDOW),
    closesOn: computed(
      due(daysBefore(primary, WINDOW_CLOSES_DAYS + earlier), ctx.holidays),
      closing,
    ),
    closesTime: FIVE_PM,
    petitionOpens: null,
    petitionDue: null,
    fee: FEES.get(ctx.office.officeTypeId) ?? null,
    signatures: computed({ kind: 'none' }, FEES.get(ctx.office.officeTypeId)?.citation ?? closing),
    alternatives: [],
    whereToFile: computed('the Secretary of State', WITH_SECRETARY),
    withdrawalDeadline: computed(
      due(daysBefore(primary, WITHDRAW_DAYS), ctx.holidays),
      WITHDRAW_BEFORE_PRIMARY,
    ),
  };
}

/**
 * A certificate of nomination for the general (ORS 249.722) by a minor party, an assembly of
 * electors or individual electors (`independent`), or, from 2026, by an incumbent seeking the same
 * office seven days earlier (260.034). The certificate carries its signatures or the assembly's
 * minutes (249.735, 249.740), so they are due when it is. No fee is stated for a certificate, and
 * the individual electors' count (one percent of the district's presidential vote, 249.740) is no
 * signature rule's.
 */
function certificate(ctx: FilingContext, track: TrackKind, incumbent: boolean): TrackOut {
  const year = yearOf(ctx.contest.date);
  const earlier = incumbent ? INCUMBENT_EARLIER_DAYS : 0;
  const closing = incumbent ? INCUMBENT : CERTIFICATE;
  const closes = due(daysBefore(ctx.contest.date, CERTIFICATE_CLOSES_DAYS + earlier), ctx.holidays);
  return {
    track,
    opensOn: computed(addDays(orPrimaryDay(year), CERTIFICATE_OPENS_DAYS), CERTIFICATE),
    closesOn: computed(closes, closing),
    closesTime: FIVE_PM,
    petitionOpens: null,
    petitionDue: computed(closes, closing),
    fee: computed({ kind: 'none' }, CERTIFICATE),
    signatures: null,
    alternatives: [],
    whereToFile: computed('the Secretary of State', CERTIFICATE_WITH_SECRETARY),
    withdrawalDeadline: computed(
      due(daysBefore(ctx.contest.date, WITHDRAW_DAYS), ctx.holidays),
      WITHDRAW_CERTIFICATE,
    ),
  };
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  const { trackSet } = ctx.office;
  if (trackSet !== OR_PARTISAN && trackSet !== OR_NONPARTISAN) {
    return [];
  }
  assertServed(yearOf(ctx.contest.date));
  const incumbentRule = ctx.contest.date >= INCUMBENT_FROM;
  switch (ctx.contest.kind) {
    case 'primary': {
      const track: TrackKind = trackSet === OR_PARTISAN ? 'party_primary' : 'nonpartisan';
      return incumbentRule
        ? [declaration(ctx, 'incumbent', true), declaration(ctx, track, false)]
        : [declaration(ctx, track, false)];
    }
    case 'general':
      // A nonpartisan office's candidates are nominated at the primary (249.088 (1)(a)); only a
      // partisan office takes certificates of nomination (249.705).
      if (trackSet !== OR_PARTISAN) {
        return [];
      }
      return incumbentRule
        ? [certificate(ctx, 'incumbent', true), certificate(ctx, 'independent', false)]
        : [certificate(ctx, 'independent', false)];
    // Special elections are never generated (P8-20); no runoff exists for these offices.
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322). ORS 254.555 (1): not later than the 37th day after any election the
// Secretary of State canvasses the votes "except the office of Governor after the general
// election", whose returns the Legislative Assembly opens (Or. Const. art. V, § 4), and delivers
// the certificates of nomination or election.

const CANVASS = statute(
  '254.555(1)',
  '(1) Except as provided in ORS 254.548 or as necessary to comply with federal law concerning the issuance of a certificate of ascertainment of presidential electors, not later than the 37th day after any election, the Secretary of State, regarding offices for which the secretary receives filings for nomination, shall:',
  CANVASS_FROM,
);
const CANVASS_DAYS = 37;

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (!OWN_SCHEDULES.includes(office.schedule) || contest.date < CANVASS_FROM) {
    return null;
  }
  if (contest.kind !== 'primary' && contest.kind !== 'general') {
    return null;
  }
  if (office.officeTypeId === 'governor' && contest.kind === 'general') {
    return null;
  }
  return computed(addDays(contest.date, CANVASS_DAYS), CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order with their
// anchors, and the statement of organization of ORS 260.039 after the declaration, due by the
// filing deadline (260.039 (6)).

/** The office types of this family whose run plan the part answers. */
export const OR_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'labor-commissioner',
  'state-senate',
  'state-house',
];

/** The first day of the earliest filing period the quoted sections serve. */
const RUN_PLAN_FROM: IsoDate = '2018-01-01';

const COMMITTEE = statute(
  '260.039(6)',
  '(6) Except as provided in ORS 260.043, a candidate who serves as the candidate’s own treasurer or the treasurer of the principal campaign committee of the candidate shall file a statement of organization under this section not later than the deadline for the candidate to file a nominating petition or declaration of candidacy under ORS 249.037 or a certificate of nomination under ORS 249.722.',
);

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function filerPlan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('register_committee', 'always', 'closes_on', ['finance_registration'], note(COMMITTEE)),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The tracks each office type files on: no paper (null) and the incumbent's deadline for both. */
const PARTISAN_TRACKS: ReadonlySet<TrackKind | null> = new Set<TrackKind | null>([
  null,
  'party_primary',
  'independent',
  'incumbent',
]);
const NONPARTISAN_TRACKS: ReadonlySet<TrackKind | null> = new Set<TrackKind | null>([
  null,
  'nonpartisan',
  'incumbent',
]);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM || !OR_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  const tracks = officeTypeId === 'labor-commissioner' ? NONPARTISAN_TRACKS : PARTISAN_TRACKS;
  return tracks.has(track) ? filerPlan() : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const orStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: OWN_SCHEDULES,
  trackSets: OWN_TRACK_SETS,
  runPlanOfficeTypes: OR_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};
