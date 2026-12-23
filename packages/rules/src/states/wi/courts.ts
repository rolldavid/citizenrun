// Wisconsin's courts (D-950): the justices of the supreme court, the judges of the court of appeals
// by district and the circuit judges by circuit are elected at the spring election, on a ballot
// that carries no party designation. A candidate circulates nomination papers from December 1 and
// files them, with the declaration of candidacy, by 5 p.m. on the first Tuesday in January, or the
// next day when that Tuesday is a holiday. The spring primary is held for a seat only when more than
// two file, so it is not a contest. Wisconsin holds no retention election.
import { TUESDAY, addDays, isBusinessDay, nthWeekdayOfMonth } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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

const SECTION_8_10 = 'https://docs.legis.wisconsin.gov/statutes/statutes/8/10';
const CHAPTER_5 = 'https://docs.legis.wisconsin.gov/statutes/statutes/5.pdf';
const CHAPTER_7 = 'https://docs.legis.wisconsin.gov/statutes/statutes/7.pdf';

/** Every court office's elections: the spring election of each year. */
export const WI_COURT_SPRING = 'wi_court_spring';
/** The spring nomination papers of every court office. */
export const WI_COURT_SPRING_TRACKS = 'wi_court_spring';

/** The office types this part answers the run plan of. */
export const WI_COURT_OFFICE_TYPES: readonly string[] = ['state-appellate-judge', 'trial-judge'];

/** The 2021-22 edition of Wis. Stat. 8.10 reads as the current one in every part cited here. */
export const FIRST_SERVED_DATE: IsoDate = '2023-01-01';
const FIRST_SERVED_YEAR = 2023;
const LAST_SERVED_YEAR = 2100;

/** The supreme court's entry, and the circuit of the one county over 750,000 (Milwaukee). */
const SUPREME_COURT_KEY = 'supreme-court-justice';
const APPEALS_KEY_PREFIX = 'court-of-appeals-judge-district-';
const LARGE_COUNTY_CIRCUIT_KEY = 'circuit-judge-milwaukee';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FIRST_SERVED_DATE, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const SPRING_ELECTION = cite(
  'Wis. Stat. 5.02(21)',
  CHAPTER_5,
  '“Spring election” means the election held on the first Tuesday in April to elect judicial, educational and municipal officers, nonpartisan county officers and sewerage commissioners',
);
const NOMINATION_PAPERS = cite(
  'Wis. Stat. 8.10(2)(a)',
  SECTION_8_10,
  'Nomination papers for offices to be filled at the spring election may be circulated no sooner than December 1 preceding the election and may be filed no later than 5 p.m. on the first Tuesday in January preceding the election, or the next day if Tuesday is a holiday, except as authorized in this paragraph.',
);
const WHERE_TO_FILE = cite(
  'Wis. Stat. 8.10(6)(a)',
  SECTION_8_10,
  '(a) For state offices or seats on a metropolitan sewerage commission, if the commissioners are elected under s. 200.09 (11) (am), in the office of the elections commission.',
);
const DECLARATION = cite(
  'Wis. Stat. 8.10(5)',
  SECTION_8_10,
  'Nomination papers shall be accompanied by a declaration of candidacy under s. 8.21.',
);
const REGISTRATION = cite(
  'Wis. Stat. 8.10(5)',
  SECTION_8_10,
  'If a candidate has not filed a registration statement under s. 11.0202 (1) (a) at the time he or she files nomination papers, the candidate shall file the statement with the papers.',
);
const SIGNERS_STATEWIDE = cite(
  'Wis. Stat. 8.10(3)(a)',
  SECTION_8_10,
  '(a) For statewide offices, not less than 2,000 nor more than 4,000 electors.',
);
const SIGNERS_APPEALS = cite(
  'Wis. Stat. 8.10(3)(am)',
  SECTION_8_10,
  '(am) For court of appeals judges, not less than 1,000 nor more than 2,000 electors.',
);
const SIGNERS_JUDICIAL = cite(
  'Wis. Stat. 8.10(3)(b)',
  SECTION_8_10,
  '(b) For judicial offices not specified in pars. (a), (am), and (c), not less than 200 nor more than 400 electors.',
);
const SIGNERS_LARGE_COUNTY = cite(
  'Wis. Stat. 8.10(3)(c)',
  SECTION_8_10,
  '(c) For judicial offices in counties over 750,000 population, not less than 1,000 nor more than 2,000 electors.',
);
const STATE_CANVASS = cite(
  'Wis. Stat. 7.70(3)(a)',
  CHAPTER_7,
  'Except for a presidential election, the chairperson of the commission or a designee of the chairperson appointed by the chairperson to canvass a specific election shall publicly canvass the returns and make his or her certifications and determinations on or before the 2nd Tuesday following a spring primary; the 15th day of May following a spring election;',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The first Tuesday in April (5.02(21)). */
export function springElection(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 4, TUESDAY, 1);
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`WI courts: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== WI_COURT_SPRING) {
    throw new RangeError(`WI courts: unknown schedule ${office.schedule}`);
  }
}

/**
 * The spring election of `year`. The spring primary is held only when more than 2 candidates file
 * for the seat (8.11(3)), which is known only after filing closes, so it is not a contest.
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  return [
    {
      date: springElection(year),
      kind: 'general',
      party: null,
      dateCitation: SPRING_ELECTION,
      electsOutright: false,
    },
  ];
}

/** The last day to file: the first Tuesday in January, or the next day if it is a holiday (8.10(2)(a)). */
export function filingDeadline(springYear: number, holidays: StateHolidays): IsoDate {
  const tuesday = nthWeekdayOfMonth(springYear, 1, TUESDAY, 1);
  return isBusinessDay(tuesday, holidays(springYear)) ? tuesday : addDays(tuesday, 1);
}

/** The number of signers a seat's papers need (8.10(3)). */
function signers(office: OfficeRef): Computed<SignatureRule> {
  if (office.templateKey === SUPREME_COURT_KEY) {
    return computed({ kind: 'range', min: 2000, max: 4000 }, SIGNERS_STATEWIDE);
  }
  if (office.templateKey.startsWith(APPEALS_KEY_PREFIX)) {
    return computed({ kind: 'range', min: 1000, max: 2000 }, SIGNERS_APPEALS);
  }
  if (office.templateKey === LARGE_COUNTY_CIRCUIT_KEY) {
    return computed({ kind: 'range', min: 1000, max: 2000 }, SIGNERS_LARGE_COUNTY);
  }
  return computed({ kind: 'range', min: 200, max: 400 }, SIGNERS_JUDICIAL);
}

/** The nomination papers for the spring election of `contest`'s year. */
function nominationPapers(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = yearOf(contest.date);
  return {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: computed(filingDeadline(year, holidays), NOMINATION_PAPERS),
    closesTime: computed('17:00', NOMINATION_PAPERS),
    petitionOpens: computed(`${String(year - 1)}-12-01`, NOMINATION_PAPERS),
    // The papers are filed by the same deadline as the declaration (8.10(2)(a), 8.10(5)).
    petitionDue: null,
    // Nomination-paper filing; no filing fee is required for a judicial office.
    fee: computed({ kind: 'none' }, NOMINATION_PAPERS),
    signatures: signers(office),
    alternatives: [],
    whereToFile: computed('the office of the elections commission', WHERE_TO_FILE),
    withdrawalDeadline: null,
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== WI_COURT_SPRING_TRACKS) {
    throw new RangeError(`WI courts: unknown track set ${office.trackSet}`);
  }
  if (contest.date < FIRST_SERVED_DATE || contest.kind !== 'general') {
    return [];
  }
  return [nominationPapers(office, contest, holidays)];
}

/** The state canvass of the spring election: on or before 15 May (7.70(3)(a)). */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertSchedule(office);
  if (contest.kind !== 'general' || contest.date < FIRST_SERVED_DATE) {
    return null;
  }
  return computed(`${String(yearOf(contest.date))}-05-15`, STATE_CANVASS);
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The generic steps in the generic order (03b section 4.14), with the statute's words where needed. */
function template(): RunPlanTemplate {
  return {
    state: 'WI',
    validFrom: FIRST_SERVED_DATE,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      // The papers are filed by the one deadline, with the declaration.
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], note(NOMINATION_PAPERS)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(DECLARATION)),
      step(
        'register_committee',
        'always',
        'closes_on',
        ['finance_registration'],
        note(REGISTRATION),
      ),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', [], note(WHERE_TO_FILE)),
      step('confirm_on_ballot', 'always', null, []),
    ],
    // No section read asks for a notarized paper or a paid notice, or names child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!WI_COURT_OFFICE_TYPES.includes(officeTypeId) || on < FIRST_SERVED_DATE) {
    return null;
  }
  // A judge files nomination papers on the nonpartisan track; no other track serves the courts.
  return kind === 'nonpartisan' ? template() : null;
}

export const wiCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [WI_COURT_SPRING],
  trackSets: [WI_COURT_SPRING_TRACKS],
  runPlanOfficeTypes: WI_COURT_OFFICE_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
