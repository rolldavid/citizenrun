// Delaware's schools family part (D-950): the boards of education of the reorganized school
// districts, elected every year on the second Tuesday of May (14 Del. C. § 1072(c)) without a party
// label (§ 1076(b)(1)), each candidate filing a notice of candidacy by 4:30 p.m. on the first Friday
// in March (§ 1075(a)(1)a.). The vocational-technical boards are appointed (§ 1064(a)) and no
// statewide education office is elected, so the family has one schedule and one track set. The run
// plan of a school board filer.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { deSchoolCertification } from '../statutory-certification.ts';
import { FRIDAY, TUESDAY, nthWeekdayOfMonth, roll } from '../../dates.ts';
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

const STATE = 'DE';

/** The school board election: the second Tuesday of May, every year. */
export const DE_SCHOOL_BOARD = 'de_school_board';
/** A school board candidate's notice of candidacy. */
export const DE_SCHOOL_BOARD_TRACKS = 'de_school_board';

/** The office types whose run plan this part answers. */
export const DE_SCHOOL_RUN_PLAN_OFFICE_TYPES: readonly string[] = ['school-board'];

const SUBCHAPTER_IV = 'https://delcode.delaware.gov/title14/c010/sc04/index.html';
const CHAPTER_80 = 'https://delcode.delaware.gov/title15/c080/sc01/index.html';

/** Contests and tracks serve 2022 and later: the earliest calendar the fixtures reproduce. */
const SERVED_FROM: IsoDate = '2022-01-01';
const FIRST_YEAR = 2022;
const LAST_YEAR = 2100;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

const ELECTION_DAY = cite(
  '14 Del. C. § 1072(c)',
  SUBCHAPTER_IV,
  'Elections for school board members shall be held annually on the second Tuesday of May; except, that when only 1 person files for election to a given vacancy the school board shall declare that person elected and shall not open the polls for an election to fill that vacancy.',
);
const FILING_DAY = cite(
  '14 Del. C. § 1075(a)(1)a.',
  SUBCHAPTER_IV,
  'No later than 4:30 p.m. on the first Friday in March, candidates for election to a board of education shall file a notice of candidacy on the form promulgated by the Commissioner of Elections for that purpose with the Department of Elections responsible for conducting the election. If the last day of filing is a legal holiday, the last day for a person to file is the first business day next that is not a Saturday, Sunday, or a legal holiday.',
);
const WHERE_TO_FILE = cite(
  '14 Del. C. § 1071(b)(1)',
  SUBCHAPTER_IV,
  '“Department of Elections conducting the election” means the Department of Elections in the county in which the office of the superintendent of a public school district is located and which is responsible for conducting elections in accordance with Chapters 10, 19, 20 and 21 of this title for that school district, except that public school elections in the Milford and Smyrna School Districts shall be conducted by the Department of Elections for Kent County and public school elections in the Woodbridge School District shall be conducted by the Department of Elections for Sussex County.',
);

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no school board rules for ${String(year)}`);
  }
}

/** § 1072(c): the second Tuesday of May; § 1083(a): the highest vote elects. */
function boardContests(year: number): readonly ContestOut[] {
  assertServed(year);
  return [
    {
      date: nthWeekdayOfMonth(year, 5, TUESDAY, 2),
      kind: 'general',
      party: null,
      dateCitation: ELECTION_DAY,
      // § 1083(a): "the persons receiving the highest number of votes shall be declared duly elected".
      electsOutright: true,
    },
  ];
}

const HALF_FOUR = '16:30';
const WHERE =
  'The Department of Elections office of the county where the school district’s superintendent has its office (Kent County for Milford and Smyrna, Sussex County for Woodbridge)';

/**
 * The notice of candidacy: by 4:30 p.m. on the first Friday in March of the election year, moved
 * off a legal holiday (§ 1075(a)(1)a.). No section read sets a fee, a petition, an opening day or a
 * last day to withdraw (§ 1075(c)).
 */
function noticeOfCandidacy(year: number, holidays: StateHolidays): TrackOut {
  const closes = roll(nthWeekdayOfMonth(year, 3, FRIDAY, 1), 'next_business_day', holidays(year));
  return {
    track: 'nonpartisan',
    opensOn: openingNotSet(FILING_DAY, '2026-12-24', [FILING_DAY.citation]),
    closesOn: computed(closes, FILING_DAY),
    closesTime: computed(HALF_FOUR, FILING_DAY),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, FILING_DAY),
    signatures: computed({ kind: 'none' }, FILING_DAY),
    alternatives: [],
    whereToFile: computed(WHERE, WHERE_TO_FILE),
    withdrawalDeadline: null,
  };
}

function boardTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  return contest.kind === 'general' ? [noticeOfCandidacy(year, holidays)] : [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const REGISTRATION: Note = {
  quote:
    'A candidate shall establish a candidate committee. There shall only be 1 candidate committee for any candidate, although such candidate committee may have subcommittees.',
  sourceUrl: CHAPTER_80,
  ruleCitation: '15 Del. C. § 8003(a)',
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
    // § 8003 names no day for the candidate committee: no anchor.
    step('register_committee', 'always', null, ['finance_registration'], REGISTRATION),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !DE_SCHOOL_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    track !== 'nonpartisan' ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: steps(),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  if (input.office.schedule === DE_SCHOOL_BOARD) {
    return boardContests(input.year);
  }
  throw new RangeError(`${STATE} schools: unknown schedule ${input.office.schedule}`);
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (input.office.trackSet === DE_SCHOOL_BOARD_TRACKS) {
    return boardTracks(input.contest, holidays);
  }
  throw new RangeError(`${STATE} schools: unknown track set ${input.office.trackSet}`);
}

/** Delaware's schools family: the reorganized school districts' boards of education. */
export const deSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [DE_SCHOOL_BOARD],
  trackSets: [DE_SCHOOL_BOARD_TRACKS],
  runPlanOfficeTypes: DE_SCHOOL_RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate: ({ contest }) => deSchoolCertification(contest),
  runPlan,
};
