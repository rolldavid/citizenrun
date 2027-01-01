// Alaska's courts (D-950). Every justice and judge is appointed by the governor from the judicial
// council's nominees and then stands only for approval or rejection at the general election on a
// nonpartisan ballot (Alaska Const. art. IV, sec. 6; AS 15.35.030 to 15.35.130; AS 15.15.030(10)):
// a retention contest (O-E), with no party, that elects nobody outright. The judge who seeks
// retention files a declaration of candidacy for retention with the director of elections no later
// than August 1 before that general election, with the fee the code sets for the court (AS
// 15.35.040 to 15.35.120): the one paper of the contest, written as the incumbent's track. Which
// year a seat is up follows its judge's appointment, so the template gives no stagger and stage 4
// counts the years unknown (D-923).
import type { StateRulesPart } from '../../compose.ts';
import { akStatewideCertificationDate } from './statewide.ts';
import { openingNotSet } from '../../opening.ts';
import { addDays, novemberElectionDay } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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

export const AK_COURT_RETENTION = 'ak_court_retention';

/** The office types this part answers the run plan of: the appellate courts of the fragment. */
export const AK_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge'];

/**
 * The first contest date the part serves: the earliest general election its fixtures reproduce is
 * the 2022 one, and every text it cites was in force then.
 */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** The month and day of the declaration's last day (AS 15.35.040, 15.35.055, 15.35.070, 15.35.110). */
export const DECLARATION_MONTH_DAY = '08-01';
/** Days before the general election by which a withdrawal must reach the director (AS 15.35.135(b)). */
export const WITHDRAWAL_DAYS_BEFORE = 64;

const STATUTES = 'https://www.akleg.gov/basis/statutes.asp?media=print';
export const AK_15_35 = `${STATUTES}&secStart=15.35.010&secEnd=15.35.140`;
export const AK_15_15 = `${STATUTES}&secStart=15.15.010&secEnd=15.15.070`;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FIRST_SERVED_DATE, validTo: null };
}

const GENERAL_ELECTION = cite(
  'AS 15.15.020',
  AK_15_15,
  'The general election is held on the Tuesday after the first Monday in November in every even numbered year.',
);
const SUPREME_COURT_DECLARATION = cite(
  'AS 15.35.040',
  AK_15_35,
  'Each justice seeking retention in office shall file with the director a declaration of candidacy for retention no later than August 1 before the general election at which approval or rejection is requisite.',
);
const COURT_OF_APPEALS_DECLARATION = cite(
  'AS 15.35.055',
  AK_15_35,
  'Each judge of the court of appeals seeking retention in office shall file with the director a declaration of candidacy for retention no later than August 1 before the general election at which approval or rejection is requisite.',
);
const SUPERIOR_COURT_DECLARATION = cite(
  'AS 15.35.070',
  AK_15_35,
  'Each judge seeking retention in office shall file with the director a declaration of candidacy for retention no later than August 1 before the general election at which approval or rejection is requisite.',
);
const DISTRICT_COURT_DECLARATION = cite(
  'AS 15.35.110',
  AK_15_35,
  'Each district judge seeking retention in office shall file with the director a declaration of candidacy for retention no later than August 1 before the general election at which approval or rejection is requisite.',
);
const SUPREME_COURT_FEE = cite(
  'AS 15.35.041',
  AK_15_35,
  'The filing fee for a candidate for retention on the supreme court is $100.',
);
const COURT_OF_APPEALS_FEE = cite(
  'AS 15.35.057',
  AK_15_35,
  'The filing fee for a candidate for retention on the court of appeals is $100.',
);
const SUPERIOR_COURT_FEE = cite(
  'AS 15.35.071',
  AK_15_35,
  'The filing fee for a candidate for retention on the superior court is $30.',
);
const DISTRICT_COURT_FEE = cite(
  'AS 15.35.120',
  AK_15_35,
  'At the time the declaration is filed, each candidate for retention on the district court shall pay a filing fee of $30 to the director.',
);
const WITHDRAWAL = cite(
  'AS 15.35.135(b)',
  AK_15_35,
  'The name of a candidate for retention for supreme court justice, judge of the court of appeals, superior court judge, or district court judge must appear on the general election ballot unless notice under (a) of this section of withdrawal of candidacy is received by the director at least 64 days before the date of the general election.',
);
const ON_THE_BALLOT = cite(
  'AS 15.15.030(10)',
  AK_15_15,
  'A nonpartisan ballot shall be designed for each judicial district in which a justice or judge is seeking retention in office.',
);

/**
 * Each court's declaration and fee. The superior and district courts' judges stand on the same
 * schedule and track set (AS 15.35.060 to 15.35.130) once the template places them.
 */
type Court = {
  readonly declaration: Citation;
  readonly fee: Computed<FeeRule>;
};

const SUPREME_COURT: Court = {
  declaration: SUPREME_COURT_DECLARATION,
  fee: { value: { kind: 'fixed', cents: 10_000 }, citation: SUPREME_COURT_FEE },
};
const COURT_OF_APPEALS: Court = {
  declaration: COURT_OF_APPEALS_DECLARATION,
  fee: { value: { kind: 'fixed', cents: 10_000 }, citation: COURT_OF_APPEALS_FEE },
};

/** A trial court's declaration and fee by its template key's prefix (AS 15.35.070, 15.35.110). */
const TRIAL_COURTS: readonly { readonly prefix: string; readonly court: Court }[] = [
  {
    prefix: 'superior-court-judge',
    court: {
      declaration: SUPERIOR_COURT_DECLARATION,
      fee: { value: { kind: 'fixed', cents: 3_000 }, citation: SUPERIOR_COURT_FEE },
    },
  },
  {
    prefix: 'district-court-judge',
    court: {
      declaration: DISTRICT_COURT_DECLARATION,
      fee: { value: { kind: 'fixed', cents: 3_000 }, citation: DISTRICT_COURT_FEE },
    },
  },
];

/** The court an office sits on, read from its template key. */
function courtOf(office: OfficeRef): Court {
  if (office.templateKey === 'supreme-court-justice') {
    return SUPREME_COURT;
  }
  if (office.templateKey === 'court-of-appeals-judge') {
    return COURT_OF_APPEALS;
  }
  const trial = TRIAL_COURTS.find(({ prefix }) => office.templateKey.startsWith(prefix));
  if (trial === undefined) {
    throw new RangeError(`AK courts: no court for ${office.templateKey}`);
  }
  return trial.court;
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`AK courts: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== AK_COURT_RETENTION) {
    throw new RangeError(`AK courts: unknown schedule ${office.schedule}`);
  }
}

function assertTrackSet(office: OfficeRef): void {
  if (office.trackSet !== AK_COURT_RETENTION) {
    throw new RangeError(`AK courts: unknown track set ${office.trackSet}`);
  }
}

/**
 * The question of approval or rejection is put at a general election (AS 15.35.030, 15.35.053),
 * held on the Tuesday after the first Monday in November of each even year (AS 15.15.020): a
 * retention contest (O-E) on that date. An odd year has no general election, so no contest
 * (D-923). The date is cited to AS 15.15.020; the court's own section says the question is put then.
 * The dates are the same for every court, so they never depend on the template key: no key gives a
 * seat years of its own.
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(year),
      kind: 'retention',
      party: null,
      dateCitation: GENERAL_ELECTION,
      electsOutright: false,
    },
  ];
}

/**
 * The declaration's last day: August 1 of the general election's year (AS 15.35.040 and its
 * siblings). The code fixes the calendar day and no section moves it off a weekend: the Division
 * of Elections printed Saturday, August 1, 2026 as the deadline.
 */
export function declarationDue(office: OfficeRef, general: IsoDate): Computed<IsoDate> {
  return {
    value: `${general.slice(0, 4)}-${DECLARATION_MONTH_DAY}`,
    citation: courtOf(office).declaration,
  };
}

/** The last day a withdrawal reaches the director: 64 days before the general election (AS 15.35.135(b)). */
export function withdrawalDue(general: IsoDate): Computed<IsoDate> {
  return { value: addDays(general, -WITHDRAWAL_DAYS_BEFORE), citation: WITHDRAWAL };
}

/** The judge's declaration of candidacy for retention: the incumbent's track, filed with the director. */
function retentionTrack(office: OfficeRef, contest: ContestRef): TrackOut {
  const court = courtOf(office);
  const closesOn = declarationDue(office, contest.date);
  return {
    track: 'incumbent',
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    // AS 15.35 states no hour; the Division's packets print 5:00 p.m., its office hours.
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: court.fee,
    signatures: { value: { kind: 'none' }, citation: court.declaration },
    alternatives: [],
    whereToFile: {
      value: 'the director of the Division of Elections',
      citation: court.declaration,
    },
    withdrawalDeadline: withdrawalDue(contest.date),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertTrackSet(office);
  if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'retention') {
    return [];
  }
  assertServed(Number(contest.date.slice(0, 4)));
  return [retentionTrack(office, contest)];
}

/**
 * The state review board's review and the director's certification close on no day the code fixes
 * (AS 15.15.440 to 15.15.450, read by the statewide family): no computable date (D-322).
 */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertSchedule(office);
  return akStatewideCertificationDate(contest);
}

function note(citation: Citation): NonNullable<RunPlanTemplate['steps'][number]['note']> {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/**
 * A sitting justice's or judge's plan for another term: the generic steps in their order
 * (PIPE-runplan-format); the declaration and its fee are due together, and the ballot is
 * AS 15.15.030(10)'s nonpartisan question by judicial district.
 */
export const AK_COURT_RETENTION_PLAN: RunPlanTemplate = {
  state: 'AK',
  validFrom: FIRST_SERVED_DATE,
  steps: [
    {
      id: 'check_eligibility',
      when: 'always',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'choose_ballot_line',
      when: 'partisan',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'collect_signatures',
      when: 'signatures',
      anchor: 'petition_due',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: ['petition'],
      note: null,
    },
    {
      id: 'prepare_declaration',
      when: 'always',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: ['declaration'],
      note: null,
    },
    {
      id: 'pay_filing_fee',
      when: 'fee',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'file_paperwork',
      when: 'always',
      anchor: 'closes_on',
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: null,
    },
    {
      id: 'confirm_on_ballot',
      when: 'always',
      anchor: null,
      offsetDays: 0,
      ruleCitation: null,
      formKinds: [],
      note: note(ON_THE_BALLOT),
    },
  ],
  // The declaration is signed before a notary; no cost is stated.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** Only the sitting justice or judge files, and only the declaration for retention: the incumbent's track. */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!AK_COURT_OFFICE_TYPES.includes(officeTypeId) || track !== 'incumbent') {
    return null;
  }
  return on < AK_COURT_RETENTION_PLAN.validFrom ? null : AK_COURT_RETENTION_PLAN;
}

export const akCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [AK_COURT_RETENTION],
  trackSets: [AK_COURT_RETENTION],
  runPlanOfficeTypes: AK_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
