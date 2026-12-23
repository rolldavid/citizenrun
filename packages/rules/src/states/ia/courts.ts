// Iowa's courts (D-950): every justice and judge is appointed from a nominating commission's list and
// then stands only for retention, the question of the judge's right to another term put to the
// voters at the judicial election, held at the time of the general election (Iowa Code 46.16, 46.17,
// 46.21, 46.24). The judge who wants another term files a declaration of candidacy with the state
// commissioner of elections at least one hundred four days before that election (46.20), the one
// paper of the contest, written as the incumbent's track. The question is a retention contest (O-E):
// no party, and it elects nobody outright. Which year a seat is up follows its judge's appointment,
// so the template gives no stagger and stage 4 counts the years unknown (D-923).
import { addDays, novemberElectionDay } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
import { localNominationFee } from './local-fee.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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

export const IA_COURT_RETENTION = 'ia_court_retention';

/** The office types this part answers the run plan of. */
export const IA_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

/**
 * The first contest date the part serves: the earliest general election its fixtures reproduce is
 * the 2022 one, and every text it cites was in force then (46.20 unchanged since 1999).
 */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

/** Days before the judicial election by which the declaration is filed (46.20). */
export const DECLARATION_DAYS_BEFORE = 104;

const CODE = 'https://www.legis.iowa.gov/docs/code/';

function code(section: string, page: string, quote: string): Citation {
  return {
    citation: `Iowa Code § ${section}`,
    sourceUrl: `${CODE}${page}.pdf`,
    quote,
    validFrom: FIRST_SERVED_DATE,
    validTo: null,
  };
}

const GENERAL_ELECTION = code(
  '39.1',
  '39.1',
  'The general election shall be held throughout the state on the first Tuesday after the first Monday in November of each even-numbered year.',
);
const DECLARATION = code(
  '46.20',
  '46.20',
  'At least one hundred four days before the judicial election preceding expiration of the initial or regular term of office, a judge of the supreme court, court of appeals, or district court including district associate judges, full-time associate juvenile judges, or full-time associate probate judges, or a clerk of the district court who is required to stand for retention under section 602.1216 may file a declaration of candidacy with the state commissioner of elections',
);
const ON_THE_BALLOT = code(
  '46.21',
  '46',
  'Shall the following judges of the supreme court be retained in office?',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`IA courts: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== IA_COURT_RETENTION) {
    throw new RangeError(`IA courts: unknown schedule ${office.schedule}`);
  }
}

function assertTrackSet(office: OfficeRef): void {
  if (office.trackSet !== IA_COURT_RETENTION) {
    throw new RangeError(`IA courts: unknown track set ${office.trackSet}`);
  }
}

/**
 * The judicial election is held with the general election of each even year (46.17, 39.1): a
 * retention contest (O-E) on the general's date. An odd year has no general election, so no contest
 * (D-923).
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
 * The last day for the declaration: one hundred four days before the election (46.20). A November
 * election Tuesday less 104 days is always a Wednesday from 21 to 27 July, so no roll applies.
 */
export function declarationDue(electionDate: IsoDate): Computed<IsoDate> {
  return { value: addDays(electionDate, -DECLARATION_DAYS_BEFORE), citation: DECLARATION };
}

/** The judge's declaration of candidacy: the incumbent's track, filed with the state commissioner. */
function retentionTrack(contest: ContestRef): TrackOut {
  const closesOn = declarationDue(contest.date);
  return {
    track: 'incumbent',
    opensOn: null,
    closesOn,
    // 46.20 states no hour.
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: localNominationFee(closesOn.value),
    signatures: { value: { kind: 'none' }, citation: DECLARATION },
    alternatives: [],
    whereToFile: { value: 'the state commissioner of elections', citation: DECLARATION },
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertTrackSet(office);
  if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'retention') {
    return [];
  }
  return [retentionTrack(contest)];
}

/**
 * The state board of canvassers canvasses the judicial returns with the general election's (46.24),
 * on a day the Code leaves open within twenty-seven days (50.38): no computable date (D-322).
 */
function certificationDate(office: OfficeRef): Computed<IsoDate> | null {
  assertSchedule(office);
  return null;
}

function note(citation: Citation): NonNullable<RunPlanTemplate['steps'][number]['note']> {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/**
 * A sitting judge's plan for another term: the generic steps in their order (03b section 4.14); the
 * declaration is 46.20's and the ballot is the retention question of 46.21.
 */
export const IA_COURT_RETENTION_PLAN: RunPlanTemplate = {
  state: 'IA',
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
      note: note(DECLARATION),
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
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** Only the sitting judge files, and only the declaration of candidacy: the incumbent's track. */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!IA_COURT_OFFICE_TYPES.includes(officeTypeId) || track !== 'incumbent') {
    return null;
  }
  return on < IA_COURT_RETENTION_PLAN.validFrom ? null : IA_COURT_RETENTION_PLAN;
}

export const iaCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [IA_COURT_RETENTION],
  trackSets: [IA_COURT_RETENTION],
  runPlanOfficeTypes: IA_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office }) => certificationDate(office),
  runPlan,
};
