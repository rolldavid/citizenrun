// Nebraska's courts (D-950): every judge is appointed from a nominating commission's list and then
// stands only for retention, the question of the judge's right to another term put to the voters of
// the judge's district or area at the statewide general election on the nonpolitical ballot (Neb.
// Const. art. V, sec. 21; Neb. Rev. Stat. 24-813 to 24-818). The judge who wants another term files a
// written request with the Secretary of State on or before August 1 of the election year (24-814),
// the one paper of the contest, written as the incumbent's track. The question is a retention contest
// (O-E): no party, and it elects nobody outright. Which year a seat is up follows its judge's
// appointment, so the template gives no stagger and stage 4 counts the years unknown (D-923).
import { addDays, firstWeekdayAfter, MONDAY, novemberElectionDay, roll } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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

export const NE_COURT_RETENTION = 'ne_court_retention';

/** The office types this part answers the run plan of. */
export const NE_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

/**
 * The first contest date the part serves: the earliest Secretary of State calendar its fixtures
 * reproduce is the 2022 one, and every text it cites was in force then.
 */
export const FIRST_SERVED_DATE: IsoDate = '2022-01-01';
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

const STATUTE = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';

function statute(section: string, quote: string): Citation {
  return {
    citation: `Neb. Rev. Stat. ${section}`,
    sourceUrl: `${STATUTE}${section.replace(/\(.*$/, '')}`,
    quote,
    validFrom: FIRST_SERVED_DATE,
    validTo: null,
  };
}

const GENERAL_ELECTION = statute(
  '32-403',
  'The statewide general election shall be held on the first Tuesday following the first Monday in November in each even-numbered year.',
);
const SUBMITTED_AT_GENERAL = statute(
  '24-815',
  "the Secretary of State shall cause the question of said judicial officeholder's right to continue in office for an additional term to be submitted to the appropriate electorate at the next general election, on the nonpolitical ballot.",
);
const REQUEST_BY_AUGUST_1 = statute(
  '24-814(1)',
  'shall indicate his or her desire in this respect in writing filed with the Secretary of State, on or before August 1 immediately preceding the expiration of his or her term in office',
);
const NEXT_BUSINESS_DAY = statute(
  '32-206(3)',
  'any filing or other act required to be performed by a specified day shall be performed by 5 p.m. of such day, except that if such day falls upon a Saturday, Sunday, or legal holiday, performance shall be required on the next business day.',
);
const STATE_CANVASS = statute(
  '32-1037',
  'on the fourth Monday after each statewide primary and general election for the sole purpose of canvassing the votes cast for all officers and issues',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`NE courts: no rules for ${String(year)}`);
  }
}

function assertTrackSet(office: OfficeRef): void {
  if (office.trackSet !== NE_COURT_RETENTION) {
    throw new RangeError(`NE courts: unknown track set ${office.trackSet}`);
  }
}

/**
 * The retention question is on the statewide general election ballot of each even year (32-403,
 * 24-815): a retention contest (O-E) on the general's date. An odd year has no statewide general, so
 * no retention contest (D-923: no contest in a year no cited source anchors).
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== NE_COURT_RETENTION) {
    throw new RangeError(`NE courts: unknown schedule ${office.schedule}`);
  }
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

/** August 1 of the election year, moved off a Saturday, Sunday or legal holiday (24-814, 32-206(3)). */
export function retentionRequestDue(
  electionYear: number,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const unrolled = `${String(electionYear)}-08-01`;
  const value = roll(unrolled, 'next_business_day', holidays(electionYear));
  return { value, citation: value === unrolled ? REQUEST_BY_AUGUST_1 : NEXT_BUSINESS_DAY };
}

/** The judge's request to be retained: the incumbent's track, filed with the Secretary of State. */
function retentionTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  return {
    track: 'incumbent',
    opensOn: null,
    closesOn: retentionRequestDue(yearOf(contest.date), holidays),
    closesTime: { value: '17:00', citation: NEXT_BUSINESS_DAY },
    petitionOpens: null,
    petitionDue: null,
    fee: { value: { kind: 'none' }, citation: REQUEST_BY_AUGUST_1 },
    signatures: { value: { kind: 'none' }, citation: REQUEST_BY_AUGUST_1 },
    alternatives: [],
    whereToFile: { value: 'the Secretary of State', citation: REQUEST_BY_AUGUST_1 },
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertTrackSet(office);
  if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'retention') {
    return [];
  }
  return [retentionTrack(contest, holidays)];
}

/** The board of state canvassers meets on the fourth Monday after the general election (32-1037). */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.schedule !== NE_COURT_RETENTION) {
    throw new RangeError(`NE courts: unknown schedule ${office.schedule}`);
  }
  if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'retention') {
    return null;
  }
  return { value: addDays(firstWeekdayAfter(contest.date, MONDAY), 21), citation: STATE_CANVASS };
}

function note(citation: Citation): NonNullable<RunPlanTemplate['steps'][number]['note']> {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/**
 * A sitting judge's plan for another term: the generic steps in their order (03b section 4.14); the
 * declaration is the written request of 24-814 and the ballot is the retention question of 24-815.
 */
export const NE_COURT_RETENTION_PLAN: RunPlanTemplate = {
  state: 'NE',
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
      note: note(REQUEST_BY_AUGUST_1),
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
      note: note(SUBMITTED_AT_GENERAL),
    },
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** Only the sitting judge files, and only the request to be retained: the incumbent's track. */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!NE_COURT_OFFICE_TYPES.includes(officeTypeId) || track !== 'incumbent') {
    return null;
  }
  return on < NE_COURT_RETENTION_PLAN.validFrom ? null : NE_COURT_RETENTION_PLAN;
}

export const neCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [NE_COURT_RETENTION],
  trackSets: [NE_COURT_RETENTION],
  runPlanOfficeTypes: NE_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
