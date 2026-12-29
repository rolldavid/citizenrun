// Iowa's school and education boards (D-950, D-951): the regular school election of odd-numbered
// years (Iowa Code 277.1), at which school district directors and merged area (community college)
// directors are elected (39.24), and the nomination papers filed with the proper officer from
// the 71st to the 47th day before it (277.4(1), 260C.15(3)). Nomination is by petition only: no
// party primary, no filing fee and no write-in filing. The withdrawal rule is given only for the
// text in force from 1 July 2024 (2024 Acts ch 1146, s 15; 3.7(1)).
import { COMMISSIONER_FROM, withCommissioner } from './local-filing.ts';
import { localNominationFee } from './local-fee.ts';
import { iaLocalCertification } from '../statutory-certification.ts';
import {
  SUNDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  selectVersion,
  weekdayOf,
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
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'IA';
const CODE = 'https://www.legis.iowa.gov/docs/code/';

/** The regular school election, first Tuesday after the first Monday in November of odd years (277.1). */
export const IA_SCHOOL_REGULAR = 'ia_school_regular';
/** A school district director's nomination papers, filed under 277.4. */
export const IA_SCHOOL_NONPARTISAN = 'ia_school_nonpartisan';
/** A merged area director's nomination papers, filed with the merged area board secretary (260C.15). */
export const IA_SCHOOL_COLLEGE = 'ia_school_college';

/** Iowa Code 2021, the earliest edition read; 277.1, 277.4(1) and 260C.15(3) read alike in it and in 2026. */
const TEXT_FROM: IsoDate = '2021-01-01';
/** 2024 Acts ch 1146 (approved May 8, 2024) states no date, so it took effect on July 1 (3.7(1)). */
const WITHDRAWAL_FROM: IsoDate = '2024-07-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = TEXT_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const ELECTION_DATE = cite(
  'Iowa Code § 277.1',
  `${CODE}277.pdf`,
  'The regular election shall be held biennially on the first Tuesday after the first Monday in November of each odd-numbered year in each school district for the election of officers of the district and merged area and for the purpose of submitting to the voters any matter authorized by law.',
);

const OLD_SCHOOL_WINDOW = cite(
  'Iowa Code § 277.4(1)',
  `${CODE}2026/277.pdf`,
  'Nomination papers for all candidates for election to office in each school district shall be filed with the secretary of the school board not more than seventy-one days nor less than forty-seven days before the election.',
  TEXT_FROM,
  daysBefore(COMMISSIONER_FROM, 1),
);
const SCHOOL_WINDOW = cite(
  'Iowa Code § 277.4(1)',
  `${CODE}277.pdf`,
  'Nomination papers for all candidates for election to office in each school district shall be filed with the county commissioner of elections not more than seventy-one days nor less than forty-seven days before the election.',
  COMMISSIONER_FROM,
);
const SCHOOL_HOUR = cite(
  'Iowa Code § 277.4(1)',
  `${CODE}277.pdf`,
  'Nomination petitions shall be filed not later than 5:00 p.m. on the last day for filing.',
);
const SCHOOL_SIGNATURES = cite(
  'Iowa Code § 277.4(2)(a)',
  `${CODE}277.4.pdf`,
  'Each candidate shall be nominated by petition. If the candidate is running for a seat in the district which is voted for at-large, the petition must be signed by the greater of at least ten eligible electors or a number of eligible electors equal in number to not less than one percent of the registered voters of the school district, which number need not be more than fifty. If the candidate is running for a seat which is voted for only by the voters of a director district, the petition must be signed by the greater of at least ten eligible electors of the director district or a number of eligible electors equal in number to not less than one percent of the registered voters in the director district, which number need not be more than fifty.',
);
const OLD_SCHOOL_WITHDRAWAL = cite(
  'Iowa Code § 44.9(3); § 277.4(4)',
  `${CODE}2026/44.9.pdf`,
  'In the office of the appropriate school board secretary, at least forty-two days before the day of a regularly scheduled school election.',
  WITHDRAWAL_FROM,
  daysBefore(COMMISSIONER_FROM, 1),
);
const SCHOOL_WITHDRAWAL = cite(
  'Iowa Code § 44.9(3); § 277.4(4)',
  `${CODE}44.9.pdf`,
  'In the office of the appropriate commissioner in case of a regularly scheduled school election, at least forty-two days before the day of election.',
  COMMISSIONER_FROM,
);

const COLLEGE_WINDOW = cite(
  'Iowa Code § 260C.15(3)',
  `${CODE}260C.15.pdf`,
  'Nomination papers on behalf of candidates for member of the board of directors of a merged area shall be filed with the secretary of the board not earlier than seventy-one days nor later than 5:00 p.m. on the forty-seventh day prior to the election at which members of the board are to be elected.',
);
const COLLEGE_SIGNATURES = cite(
  'Iowa Code § 260C.15(2)',
  `${CODE}260C.pdf`,
  'A candidate for member of the board of directors of a merged area shall be nominated by a petition signed by not less than fifty eligible electors of the director district from which the member is to be elected.',
);

const COMPUTATION = cite(
  'Iowa Code § 4.1(34)',
  `${CODE}4.1.pdf`,
  'In computing time, the first day shall be excluded and the last included, unless the last falls on Sunday, in which case the time prescribed shall be extended so as to include the whole of the following Monday.',
);

const FIRST_DAY = 71;
const LAST_DAY = 47;
const WITHDRAWAL_DAYS = 42;

type Filing = {
  readonly window: Citation;
  readonly hour: Citation;
  readonly signatures: Computed<SignatureRule>;
  readonly whereToFile: Computed<string>;
  readonly withdrawal: readonly Versioned<Citation | null>[];
};

const PREVIOUS_SCHOOL: Filing = {
  window: OLD_SCHOOL_WINDOW,
  hour: SCHOOL_HOUR,
  // "The greater of at least ten ... or ... one percent ..., which number need not be more than
  // fifty": from 10 to 50 by the district's registration.
  signatures: computed({ kind: 'range', min: 10, max: 50 }, SCHOOL_SIGNATURES),
  whereToFile: computed('the secretary of the school board', OLD_SCHOOL_WINDOW),
  withdrawal: [
    // Before 2024 Acts ch 1146, 277.4(4) pointed at 44.9(5), the rule for special elections, while
    // the state's calendar printed the 42-day date of 44.9(3): no withdrawal date is given.
    { validFrom: TEXT_FROM, validTo: daysBefore(WITHDRAWAL_FROM, 1), rule: null },
    {
      validFrom: WITHDRAWAL_FROM,
      validTo: daysBefore(COMMISSIONER_FROM, 1),
      rule: OLD_SCHOOL_WITHDRAWAL,
    },
  ],
};

const SCHOOL: Filing = {
  ...PREVIOUS_SCHOOL,
  window: SCHOOL_WINDOW,
  whereToFile: computed('the county commissioner of elections', SCHOOL_WINDOW),
  withdrawal: [{ validFrom: COMMISSIONER_FROM, validTo: null, rule: SCHOOL_WITHDRAWAL }],
};

const COLLEGE: Filing = {
  window: COLLEGE_WINDOW,
  hour: COLLEGE_WINDOW,
  signatures: computed({ kind: 'fixed', count: 50 }, COLLEGE_SIGNATURES),
  whereToFile: computed('the secretary of the board', COLLEGE_WINDOW),
  // 260C.15 does not direct merged area candidates to the school withdrawal rule.
  withdrawal: [{ validFrom: TEXT_FROM, validTo: null, rule: null }],
};

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function assertServed(year: number): void {
  if (year < yearOf(TEXT_FROM)) {
    throw new RangeError(`ia schools: no school election text is read for ${String(year)}`);
  }
}

/** The regular school election of `year`, or null in an even-numbered year (277.1). */
function regularElection(year: number): IsoDate | null {
  return year % 2 === 1 ? novemberElectionDay(year) : null;
}

/** 4.1(34): a last day on a Sunday takes in the following Monday. */
function lastDay(d: IsoDate): IsoDate {
  return weekdayOf(d) === SUNDAY ? addDays(d, 1) : d;
}

function filingTrack(filing: Filing, election: IsoDate): TrackOut {
  const opens = daysBefore(election, FIRST_DAY);
  const unrolled = daysBefore(election, LAST_DAY);
  const closes = lastDay(unrolled);
  const deadline = computed(closes, closes === unrolled ? filing.window : COMPUTATION);
  const withdrawal = selectVersion(filing.withdrawal, election);
  return {
    track: 'nonpartisan',
    opensOn: computed(opens, filing.window),
    closesOn: deadline,
    closesTime: computed('17:00', filing.hour),
    petitionOpens: null,
    // §§ 277.4 and 260C.15 require the petition with the nomination papers.
    petitionDue: opens >= COMMISSIONER_FROM ? deadline : null,
    fee: localNominationFee(opens),
    signatures: filing.signatures,
    alternatives: [],
    whereToFile: filing.whereToFile,
    withdrawalDeadline:
      withdrawal === null ? null : computed(daysBefore(election, WITHDRAWAL_DAYS), withdrawal),
  };
}

function contestsFor(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (office.schedule !== IA_SCHOOL_REGULAR) {
    throw new RangeError(`ia schools: unknown schedule ${office.schedule}`);
  }
  const date = regularElection(year);
  return date === null
    ? []
    : [{ date, kind: 'general', party: null, dateCitation: ELECTION_DATE, electsOutright: false }];
}

function tracksFor(office: OfficeRef, { date, kind }: ContestRef): readonly TrackOut[] {
  assertServed(yearOf(date));
  let filing: Filing;
  switch (office.trackSet) {
    case IA_SCHOOL_NONPARTISAN:
      filing = daysBefore(date, FIRST_DAY) >= COMMISSIONER_FROM ? SCHOOL : PREVIOUS_SCHOOL;
      break;
    case IA_SCHOOL_COLLEGE:
      filing = COLLEGE;
      break;
    default:
      throw new RangeError(`ia schools: unknown track set ${office.trackSet}`);
  }
  // Only the regular school election takes nomination papers under these sections.
  return kind === 'general' && regularElection(yearOf(date)) === date
    ? [filingTrack(filing, date)]
    : [];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const AFFIDAVIT = cite(
  'Iowa Code § 277.4(2)(b)',
  `${CODE}277.pdf`,
  'The petition shall be filed with the affidavit of the candidate being nominated, stating the candidate’s name, place of residence, that such person is a candidate and is eligible for the office the candidate seeks, and that if elected the candidate will qualify for the office.',
);
const SCHOOL_ELIGIBILITY = cite(
  'Iowa Code § 277.27',
  `${CODE}277.pdf`,
  'A member of the board shall, at the time of election or appointment, be an eligible elector of the corporation or subdistrict.',
);
const COLLEGE_AFFIDAVIT = cite(
  'Iowa Code § 260C.15(2)',
  `${CODE}260C.pdf`,
  'The petition shall include the affidavit of the candidate being nominated, stating the candidate’s name and residence, and that the individual is a candidate, is eligible for the office sought, and if elected will qualify for the office.',
);
const COLLEGE_ELIGIBILITY = cite(
  'Iowa Code § 260C.11(1)',
  `${CODE}260C.pdf`,
  'Members of the board shall be residents of the district from which elected.',
);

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
 * The generic steps in the generic order (D-614). The petition is filed with the candidate's
 * affidavit by the closing day, so collecting signatures is anchored to it with that rule's note.
 */
function plan(
  eligibility: Citation,
  affidavit: Citation,
  declaration = affidavit,
): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: TEXT_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], note(eligibility)),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], note(affidavit)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(declaration)),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read requires a notarized affidavit or a paid notice of the candidate.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SCHOOL_BOARD_PLAN = plan(SCHOOL_ELIGIBILITY, AFFIDAVIT);
// No exact count without the right registration total. The conditional
// signature step is then absent, so retain the rule on the affidavit step.
const CURRENT_SCHOOL_PLAN = withCommissioner(
  plan(SCHOOL_ELIGIBILITY, AFFIDAVIT, {
    ...SCHOOL_SIGNATURES,
    citation: 'Iowa Code § 277.4(2)(a)–(b). File the petition with the candidate’s affidavit.',
  }),
);
const COLLEGE_BOARD_PLAN = plan(COLLEGE_ELIGIBILITY, COLLEGE_AFFIDAVIT);

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (track !== 'nonpartisan' || on < TEXT_FROM) {
    return null;
  }
  switch (officeTypeId) {
    case 'school-board':
      return on >= COMMISSIONER_FROM ? CURRENT_SCHOOL_PLAN : SCHOOL_BOARD_PLAN;
    case 'community-college-board':
      return COLLEGE_BOARD_PLAN;
    default:
      return null;
  }
}

export const iaSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [IA_SCHOOL_REGULAR],
  trackSets: [IA_SCHOOL_NONPARTISAN, IA_SCHOOL_COLLEGE],
  runPlanOfficeTypes: ['school-board', 'community-college-board'],
  contests: ({ office, year }) => contestsFor(office, year),
  filingTracks: ({ office, contest: ref }) => tracksFor(office, ref),
  // The county board of supervisors canvasses school elections on the first Tuesday after the
  // vote (or second Tuesday for multi-county districts) under Iowa Code §§ 50.24(1), (5), 277.20
  // from 1 July 2025 (2025 Acts ch. 122), rolling off public holidays.
  certificationDate: ({ contest }, holidays) => iaLocalCertification(contest, holidays, true),
  runPlan: runPlanFor,
};
