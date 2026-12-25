// Florida's courts family part (D-950). The justices of the Supreme Court and the judges of the six
// district courts of appeal are appointed and stand for retention at the general election (Art. V,
// ss. 10(a) and 11(a), Fla. Const.; s. 105.051(2), F.S.); a retention question takes no filing track
// (D-942 O-E). Circuit judges and county court judges are elected on the nonpartisan ballot (s.
// 105.011(2)): the candidates who qualify are on the primary ballot, a majority there elects, and
// otherwise the two leaders meet at the general election (s. 105.051(1)). Every judicial candidate
// qualifies from noon of the 120th day to noon of the 116th day before the primary (s. 105.031(1)),
// a write-in candidate in the same period and with no fee (s. 105.031(3)), whose name space is on the
// general election ballot (s. 105.041(4)). The qualifying fee is 3 percent of the salary with a 1
// percent election assessment (s. 105.031(3)); a petition of 1 percent of the registered electors,
// due before noon of the 28th day before qualifying opens, takes its place for circuit and county
// court judges (s. 105.035). No section moves these days off a weekend or holiday, and the
// Division of Elections' calendars print them unmoved, so none is rolled (D-330).
//
// Which seats are up in a year depends on the appointments that ended earlier terms (Art. V, s.
// 11), so every even-year election is the court's (the template's elected_in_part, D-993 item 1);
// a court of one or two judges carries no such mark, and the pipeline keeps only the years a result
// anchors for it (D-923, D-942).
import { with2026Oaths } from './chapter99.ts';
import type { StateRulesPart } from '../../compose.ts';
import { addDays, novemberElectionDay } from '../../dates.ts';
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

/** The justices and appellate judges: a retention question at the general election. */
export const FL_COURT_RETENTION = 'fl_court_retention';
/** Circuit and county court judges: the nonpartisan primary and the general election. */
export const FL_COURT_TRIAL = 'fl_court_trial';
/** Circuit judges, who qualify with the Division of Elections. */
export const FL_COURT_CIRCUIT = 'fl_court_circuit';
/** County court judges, who qualify with the county's supervisor of elections. */
export const FL_COURT_COUNTY = 'fl_court_county';

export const FL_COURT_SCHEDULES: readonly string[] = [FL_COURT_RETENTION, FL_COURT_TRIAL];
export const FL_COURT_TRACK_SETS: readonly string[] = [
  FL_COURT_RETENTION,
  FL_COURT_CIRCUIT,
  FL_COURT_COUNTY,
];

/** The office types this part answers the run plan of: the elected trial judges. */
export const FL_COURT_RUN_PLAN_TYPES: readonly string[] = ['trial-judge'];

const STATE = 'FL';
/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

/** The Florida Statutes and Constitution as the Florida Senate publishes them. */
function statute(section: string): string {
  return `https://www.flsenate.gov/Laws/Statutes/2026/${section}`;
}
const CONSTITUTION = 'https://www.flsenate.gov/Laws/Constitution';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// --- the election days ---

const GENERAL_ELECTION = cite(
  's. 100.031, F.S.',
  statute('100.031'),
  'A general election shall be held in each county on the first Tuesday after the first Monday in November of each even-numbered year',
);
const PRIMARY_DAY = cite(
  's. 100.061, F.S.',
  statute('100.061'),
  'In each year in which a general election is held, a primary election for nomination of candidates of political parties shall be held on the Tuesday 11 weeks prior to the general election.',
);
const RETENTION_QUESTION = cite(
  's. 105.051(2), F.S.',
  statute('105.051'),
  'With respect to any justice or judge who qualifies to run for retention in office, the question prescribed in s. 105.041(2) shall be placed on the ballot at the general election.',
);
/** Eleven weeks before the general election (s. 100.061). */
const PRIMARY_BEFORE_GENERAL = 77;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`FL courts: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, ids: readonly string[], what: string): void {
  if (!ids.includes(id)) {
    throw new RangeError(`FL courts: unknown ${what} ${id}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The primary of `year`: the Tuesday eleven weeks before the general election (s. 100.061). */
export function primaryOf(year: number): IsoDate {
  return addDays(novemberElectionDay(year), -PRIMARY_BEFORE_GENERAL);
}

/**
 * Every even year: the retention question at the general election for an appellate court; for a
 * trial court, the nonpartisan primary, where a majority elects, and the general election, which
 * holds the two leaders when no one has a majority.
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertKnown(office.schedule, FL_COURT_SCHEDULES, 'schedule');
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const general = novemberElectionDay(year);
  if (office.schedule === FL_COURT_RETENTION) {
    return [
      {
        date: general,
        kind: 'retention',
        party: null,
        dateCitation: RETENTION_QUESTION,
        electsOutright: false,
      },
    ];
  }
  return [
    {
      date: primaryOf(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: true,
    },
    {
      date: general,
      kind: 'general',
      party: null,
      dateCitation: GENERAL_ELECTION,
      electsOutright: false,
    },
  ];
}

// --- the filing tracks ---

const QUALIFYING_PERIOD = cite(
  's. 105.031(1), F.S.',
  statute('105.031'),
  'Candidates for judicial office shall qualify no earlier than noon of the 120th day, and no later than noon of the 116th day, before the primary election.',
);
const QUALIFYING_OFFICER = cite(
  's. 105.031(1), F.S.',
  statute('105.031'),
  'Candidates for judicial office other than the office of county court judge shall qualify with the Division of Elections of the Department of State, and candidates for the office of county court judge shall qualify with the supervisor of elections of the county.',
);
const WRITE_IN = cite(
  's. 105.041(4), F.S.',
  statute('105.041'),
  'Space shall be made available on the general election ballot for an elector to write in the name of a write-in candidate for judge of a circuit court or county court or member of a school board if a candidate has qualified as a write-in candidate for such office pursuant to s. 105.031.',
);
const QUALIFYING_FEE = cite(
  's. 105.031(3), F.S.',
  statute('105.031'),
  'Each candidate qualifying for election to a judicial office or the office of school board member, except write-in judicial or school board candidates, shall, during the time for qualifying, pay to the officer with whom he or she qualifies a qualifying fee, which shall consist of a filing fee and an election assessment, or qualify by the petition process. The amount of the filing fee is 3 percent of the annual salary of the office sought. The amount of the election assessment is 1 percent of the annual salary of the office sought.',
);
const PETITION = cite(
  's. 105.035(3), F.S.',
  statute('105.035'),
  'Each candidate for election to a judicial office or the office of school board member shall obtain the signature of a number of qualified electors equal to at least 1 percent of the total number of registered electors of the district, circuit, county, or other geographic entity represented by the office sought as shown by the compilation by the Department of State for the last preceding general election.',
);
const CIRCUIT_PETITION_DUE = cite(
  's. 105.035(4)(a), F.S.',
  statute('105.035'),
  'Each petition shall be submitted, prior to noon of the 28th day preceding the first day of the qualifying period for the office sought, to the supervisor of elections of the county for which such petition was circulated.',
);
const COUNTY_PETITION_DUE = cite(
  's. 105.035(4)(b), F.S.',
  statute('105.035'),
  'Each candidate seeking to qualify for election to the office of county court judge or the office of school board member from a single county school district pursuant to this section shall submit his or her petition, prior to noon of the 28th day preceding the first day of the qualifying period for the office sought, to the supervisor of elections of the county for which such petition was circulated.',
);

/** Noon of the 120th day to noon of the 116th day before the primary (s. 105.031(1)). */
const OPENS_BEFORE_PRIMARY = 120;
const CLOSES_BEFORE_PRIMARY = 116;
/** The petition: before noon of the 28th day before qualifying opens (s. 105.035(4)). */
const PETITION_BEFORE_QUALIFYING = 28;
/** The filing fee and the election assessment (s. 105.031(3)). */
const FEE_PERCENT = 4;
const PETITION_PERCENT = 1;
const NOON = '12:00';

type Filer = 'nonpartisan' | 'write_in';

function officerOf(trackSet: string): Computed<string> {
  return trackSet === FL_COURT_CIRCUIT
    ? computed('The Division of Elections of the Department of State', QUALIFYING_OFFICER)
    : computed("The county's supervisor of elections", QUALIFYING_OFFICER);
}

/** One filer's track in the judicial qualifying period before the primary of `year`. */
function judicialTrack(filer: Filer, trackSet: string, year: number): TrackOut {
  const primary = primaryOf(year);
  const opensOn = addDays(primary, -OPENS_BEFORE_PRIMARY);
  const closesOn = addDays(primary, -CLOSES_BEFORE_PRIMARY);
  const petitionDue = trackSet === FL_COURT_CIRCUIT ? CIRCUIT_PETITION_DUE : COUNTY_PETITION_DUE;
  return {
    track: filer,
    opensOn: computed(opensOn, QUALIFYING_PERIOD),
    closesOn: computed(closesOn, QUALIFYING_PERIOD),
    closesTime: computed(NOON, QUALIFYING_PERIOD),
    petitionOpens: null,
    petitionDue:
      filer === 'nonpartisan'
        ? computed(addDays(opensOn, -PETITION_BEFORE_QUALIFYING), petitionDue)
        : null,
    fee:
      filer === 'nonpartisan'
        ? computed({ kind: 'percent_of_annual_pay', percent: FEE_PERCENT }, QUALIFYING_FEE)
        : computed({ kind: 'none' }, QUALIFYING_FEE),
    signatures: computed({ kind: 'none' }, QUALIFYING_FEE),
    alternatives:
      filer === 'nonpartisan'
        ? [
            {
              kind: 'petition_in_lieu_of_fee',
              signatures: computed(
                { kind: 'percent_of_registered', percent: PETITION_PERCENT },
                PETITION,
              ),
            },
          ]
        : [],
    whereToFile: officerOf(trackSet),
    withdrawalDeadline: null,
  };
}

/**
 * The primary: the nonpartisan qualifying track, with the petition in place of the fee. The general
 * election: the write-in candidate, who qualifies in the same period. A retention question: none.
 */
function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertKnown(office.trackSet, FL_COURT_TRACK_SETS, 'track set');
  const year = yearOf(contest.date);
  assertServed(year);
  if (office.trackSet === FL_COURT_RETENTION || year % 2 !== 0) {
    return [];
  }
  if (contest.kind === 'primary' && contest.date === primaryOf(year)) {
    return [judicialTrack('nonpartisan', office.trackSet, year)];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    return [judicialTrack('write_in', office.trackSet, year)];
  }
  return [];
}

// --- certification (D-322) ---

const CANVASSING_COMMISSION = cite(
  's. 102.111(2), F.S.',
  statute('102.111'),
  'The Elections Canvassing Commission shall meet at 9 a.m. on the 9th day after a primary election and at 9 a.m. on the 14th day after a general election to certify the returns of the election for each federal, state, and multicounty office and for each constitutional amendment.',
);
const COMMISSION_AFTER_PRIMARY = 9;
const COMMISSION_AFTER_GENERAL = 14;

/** The circuits of one county (s. 26.021(11), (13), (15), (16) and (17)). */
const ONE_COUNTY_CIRCUITS: ReadonlySet<string> = new Set([
  'circuit-judge-circuit-11',
  'circuit-judge-circuit-13',
  'circuit-judge-circuit-15',
  'circuit-judge-circuit-16',
  'circuit-judge-circuit-17',
]);

/**
 * The Elections Canvassing Commission certifies a state or multicounty office: the Supreme Court,
 * a district court of appeal and a circuit of several counties. A county's court and a circuit of
 * one county are certified by the county canvassing board, for which no section read gives a day.
 */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertKnown(office.schedule, FL_COURT_SCHEDULES, 'schedule');
  assertServed(yearOf(contest.date));
  const byCommission =
    office.schedule === FL_COURT_RETENTION ||
    (office.trackSet === FL_COURT_CIRCUIT && !ONE_COUNTY_CIRCUITS.has(office.templateKey));
  if (!byCommission) {
    return null;
  }
  if (contest.kind === 'primary' && office.schedule === FL_COURT_TRIAL) {
    return computed(addDays(contest.date, COMMISSION_AFTER_PRIMARY), CANVASSING_COMMISSION);
  }
  if (contest.kind === 'general' || contest.kind === 'retention') {
    return computed(addDays(contest.date, COMMISSION_AFTER_GENERAL), CANVASSING_COMMISSION);
  }
  return null;
}

// --- the run plans (PIPE-runplan-format) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const ELIGIBILITY: Note = {
  quote:
    'No person shall be eligible for office of justice or judge of any court unless the person is an elector of the state and resides in the territorial jurisdiction of the court.',
  sourceUrl: CONSTITUTION,
  ruleCitation: 'Art. V, s. 8, Fla. Const.',
};
const OATH: Note = {
  quote:
    'All candidates for judicial office shall subscribe to an oath or affirmation in writing to be filed with the appropriate qualifying officer upon qualifying.',
  sourceUrl: statute('105.031'),
  ruleCitation: 's. 105.031(4)(b), F.S.',
};
const TREASURER: Note = {
  quote:
    'The completed form for the appointment of campaign treasurer and designation of campaign depository, as required by s. 106.021.',
  sourceUrl: statute('105.031'),
  ruleCitation: 's. 105.031(5)(a)4., F.S.',
};
const SIGNATURES_AFTER_TREASURER: Note = {
  quote:
    'Signatures may not be obtained until the candidate has filed the appointment of campaign treasurer and designation of campaign depository pursuant to s. 106.021.',
  sourceUrl: statute('105.035'),
  ruleCitation: 's. 105.035(3), F.S.',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/**
 * A trial judge's plan: the generic steps, with the treasurer's appointment, which the qualifying
 * papers must include by the end of qualifying (s. 105.031(5)(a)4.), after the oath.
 */
function trialPlan(filer: Filer): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], ELIGIBILITY),
      step('choose_ballot_line', 'partisan', null, [], null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        filer === 'nonpartisan' ? SIGNATURES_AFTER_TREASURER : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], OATH),
      step('register_committee', 'always', 'closes_on', ['finance_registration'], TREASURER),
      step('pay_filing_fee', 'fee', 'closes_on', [], note(QUALIFYING_FEE)),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        note(filer === 'write_in' ? WRITE_IN : QUALIFYING_PERIOD),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!FL_COURT_RUN_PLAN_TYPES.includes(officeTypeId) || on < SERVED_FROM) {
    return null;
  }
  if (track === 'nonpartisan' || track === 'write_in') {
    return with2026Oaths(trialPlan(track), on, '105');
  }
  return null;
}

/** Florida's courts family. */
export const flCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: FL_COURT_SCHEDULES,
  trackSets: FL_COURT_TRACK_SETS,
  runPlanOfficeTypes: FL_COURT_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  // No day is rolled, so the state's holidays are not read (D-330).
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
