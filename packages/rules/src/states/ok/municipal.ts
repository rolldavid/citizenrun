// Oklahoma's municipal family part (D-950): the general municipal election of statutory towns on
// the first Tuesday in April of each odd-numbered year (11 O.S. § 16-103), the biennial town meeting
// of a municipality under 2,000 residents on the same day (11 O.S. §§ 16-302, 16-303), and the
// nonpartisan declaration of candidacy filed for the general election (11 O.S. § 16-110).
//
// A town's trustees are elected in two halves, at alternate general elections (16-205), so the
// board is up at each one. Its clerk and its treasurer serve four years, each at one of the two
// alternating elections; which one no section ties to a year, so each is given its result-derived
// cycle's years (D-942) and no contest without one (D-923). A charter city holds its elections on
// the dates and with the filing its charter and resolution set (11 O.S. §§ 13-109, 16-102), and the
// form of each statutory city (aldermanic, council-manager or strong-mayor) is set locally, so city
// offices take no contest and no track (D-330). A municipality whose ordinance provides a partisan
// primary (16-105.1, 16-107) is a local exception left to notices.
//
// Elections and filing days move off a state holiday (26 O.S. § 3-101(C)); the first Tuesday in
// April and the first Monday to Wednesday of February hold none of the holidays 25 O.S. § 82.1
// lists, so no roll is applied.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import { okLocalCertification } from '../statutory-certification.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
import { MONDAY, TUESDAY, addDays, nthWeekdayOfMonth } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** The Legislature's print of Title 11 (Cities and Towns). */
const TITLE_11 = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os11.pdf';
/** The Legislature's print of Title 26 (Elections). */
const TITLE_26 = 'https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os26.pdf';
/** The State Election Board's municipal candidate filing packet for 2027. */
const PACKET_2027 =
  'https://oklahoma.gov/content/dam/ok/en/elections/candidate-filing-archives/candidate-filing-packets/2027-candidate-filing-packets/2027-municipal-candiate-filing-packet.pdf';

/** The general municipal election of each odd-numbered year: a town's trustees (16-103, 16-205). */
export const OK_MUNI_GENERAL = 'ok_muni_general';
/** The same election, only in the years of the office's result-derived cycle (D-942). */
export const OK_MUNI_CYCLE = 'ok_muni_cycle';
/** The biennial town meeting of each odd-numbered year (16-303). */
export const OK_MUNI_MEETING = 'ok_muni_meeting';
/** The same meeting, only in the years of the office's result-derived cycle (D-942). */
export const OK_MUNI_MEETING_CYCLE = 'ok_muni_meeting_cycle';
/** A city's own dates, set by its charter or its form of government: no contest (D-330). */
export const OK_MUNI_LOCAL = 'ok_muni_local';

/** The nonpartisan declaration of candidacy filed with the county election board (16-110). */
export const OK_MUNI_NONPARTISAN = 'ok_muni_nonpartisan';
/** Nominations taken from the floor of the town meeting (16-306(C)): no papers, no track. */
export const OK_MUNI_FLOOR = 'ok_muni_floor';
/** A city's own filing, set by its charter or resolution (16-102(D)): no track. */
export const OK_MUNI_LOCAL_FILING = 'ok_muni_local_filing';

const APRIL = 4;
const FEBRUARY = 2;
const FIVE_PM: LocalTime = '17:00';
/** From the Monday the window opens to the Wednesday it closes. */
const WINDOW_DAYS = 2;
/** From the Wednesday the window closes to the Friday a candidate may last withdraw. */
const WITHDRAWAL_DAYS = 2;

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function isOddYear(year: number): boolean {
  return Math.abs(year % 2) === 1;
}

// ---------------------------------------------------------------------------------------------
// Contests.

const GENERAL_ELECTION = cite(
  '11 O.S. § 16-103',
  TITLE_11,
  'General municipal elections shall be held in cities and towns on the first Tuesday in April in each odd-numbered year.',
  '1978-07-01',
);

const TOWN_MEETING = cite(
  '11 O.S. § 16-303',
  TITLE_11,
  'a biennial town meeting of the voters shall be held on the first Tuesday in April in each odd-numbered year for the purpose of electing municipal officers',
  '1990-03-29',
);

/** The first Tuesday in April of `year`. */
export function firstTuesdayOfApril(year: number): IsoDate {
  return nthWeekdayOfMonth(year, APRIL, TUESDAY, 1);
}

function aprilContest(year: number, citation: Citation): readonly ContestOut[] {
  const date = firstTuesdayOfApril(year);
  if (!isOddYear(year) || date < citation.validFrom) {
    return [];
  }
  return [{ date, kind: 'general', party: null, dateCitation: citation, electsOutright: false }];
}

/** Only a derived cycle's odd years (D-942); none without one (D-923). */
function cycleContest(office: OfficeRef, year: number, citation: Citation): readonly ContestOut[] {
  const cycle = cycleOf(office, undefined);
  return cycle !== undefined && inCycle(cycle, year) ? aprilContest(year, citation) : [];
}

/**
 * Under 11 O.S. § 16-205, a statutory town's clerk and treasurer serve four-year terms in
 * alternating odd-numbered April municipal elections (e.g., 2027-04-06 and 2029-04-03).
 * Given a known odd-year election for one of the two offices, returns the exact alternating
 * four-year cycle (`first`, `every: 4`, `nextElectionDate`) for the paired office.
 */
export function deriveOkAlternatingOfficerCycle(input: {
  readonly knownRole: 'clerk' | 'treasurer';
  readonly knownOddYear: number;
}): {
  readonly pairedRole: 'clerk' | 'treasurer';
  readonly first: number;
  readonly every: 4;
  readonly electionDate: IsoDate;
} {
  if (!Number.isInteger(input.knownOddYear) || !isOddYear(input.knownOddYear)) {
    throw new RangeError(
      `ok municipal: expected an odd election year, got ${String(input.knownOddYear)}`,
    );
  }
  const pairedYear = input.knownOddYear + 2;
  return {
    pairedRole: input.knownRole === 'clerk' ? 'treasurer' : 'clerk',
    first: pairedYear,
    every: 4,
    electionDate: firstTuesdayOfApril(pairedYear),
  };
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case OK_MUNI_GENERAL:
      return aprilContest(year, GENERAL_ELECTION);
    case OK_MUNI_CYCLE:
      return cycleContest(office, year, GENERAL_ELECTION);
    case OK_MUNI_MEETING:
      return aprilContest(year, TOWN_MEETING);
    case OK_MUNI_MEETING_CYCLE:
      return cycleContest(office, year, TOWN_MEETING);
    case OK_MUNI_LOCAL:
      return [];
    default:
      throw new RangeError(`ok municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The nonpartisan declaration of candidacy (16-110), filed for the general municipal election.

const WINDOW = cite(
  '11 O.S. § 16-110',
  TITLE_11,
  'To become a candidate, a declaration of candidacy must be filed with the county election board no earlier than 8:00 a.m. on the first Monday in February and no later than 5:00 p.m. on the next succeeding Wednesday.',
  '2005-07-01',
);
const NO_FEE = cite(
  '26 O.S. § 13-104',
  TITLE_26,
  'Persons filing declarations of candidacy shall not be required to post a filing fee, nor shall they be required to file petitions supporting their candidacies.',
  '1987-07-01',
);
const WHERE = cite(
  'Oklahoma State Election Board, Municipal Candidate Filing Packet: Where to file',
  PACKET_2027,
  "WHERE TO FILE County Election Board of the county wherein the municipality's central offices are located.",
  '2021-01-01',
);
const WITHDRAWAL = cite(
  'Oklahoma State Election Board, Municipal Candidate Filing Packet: General Instructions',
  PACKET_2027,
  'A candidate may withdraw by filing a written notice with the County Election Board Secretary before 5:00 P.M. on Friday following the close of the filing period.',
  '2021-01-01',
);

/** The first Monday in February of `year`, the day the window opens. */
export function filingOpens(year: number): IsoDate {
  return nthWeekdayOfMonth(year, FEBRUARY, MONDAY, 1);
}

function nonpartisanTracks(contest: ContestRef): readonly TrackOut[] {
  if (contest.kind !== 'general') {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  const opens = filingOpens(year);
  if (opens < WINDOW.validFrom) {
    return [];
  }
  const closes = addDays(opens, WINDOW_DAYS);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, WINDOW),
      closesOn: computed(closes, WINDOW),
      closesTime: computed(FIVE_PM, WINDOW),
      petitionOpens: null,
      petitionDue: null,
      fee: contest.date < NO_FEE.validFrom ? null : computed({ kind: 'none' }, NO_FEE),
      signatures: computed({ kind: 'none' }, WINDOW),
      alternatives: [],
      whereToFile:
        contest.date < WHERE.validFrom
          ? null
          : computed(
              "the county election board of the county where the municipality's central offices are",
              WHERE,
            ),
      withdrawalDeadline:
        contest.date < WITHDRAWAL.validFrom
          ? null
          : computed(addDays(closes, WITHDRAWAL_DAYS), WITHDRAWAL),
    },
  ];
}

function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case OK_MUNI_NONPARTISAN:
      return nonpartisanTracks(input.contest);
    case OK_MUNI_FLOOR:
    case OK_MUNI_LOCAL_FILING:
      return [];
    default:
      throw new RangeError(`ok municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification: the county election board certifies a municipal election "at the time
// prescribed by law" (26 O.S. § 13-106), handled by the statutory certification schedule.

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format, D-479): the generic steps, with where the declaration is filed.

const FILE_WITH_BOARD: NonNullable<RunPlanTemplate['steps'][number]['note']> = {
  quote: WINDOW.quote,
  sourceUrl: TITLE_11,
  ruleCitation: WINDOW.citation,
};
const TOWN_MEETING_NOTICE: NonNullable<RunPlanTemplate['steps'][number]['note']> = {
  quote:
    'Municipalities with a population under 2,000 not governed by charter nominate officers at the biennial town meeting on the first Tuesday in April, unless the town moved its election to the county election board by ordinance or resolution (11 O.S. §§ 16-302, 16-303).',
  sourceUrl: TITLE_11,
  ruleCitation: '11 O.S. §§ 16-302, 16-303',
};

/** The office types whose run plan this part answers: a town's trustees, clerk and treasurer. */
export const OK_MUNI_RUN_PLAN_TYPES = ['city-council', 'city-officer'] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['nonpartisan'];

function runPlanTemplate(): RunPlanTemplate {
  return {
    state: 'OK',
    validFrom: WINDOW.validFrom,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note:
        step.id === 'file_paperwork'
          ? FILE_WITH_BOARD
          : step.id === 'choose_ballot_line'
            ? TOWN_MEETING_NOTICE
            : null,
    })),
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
  if (
    !(OK_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < WINDOW.validFrom
  ) {
    return null;
  }
  return runPlanTemplate();
}

/** Oklahoma's municipal family: the April election of towns, their town meetings and filing. */
export const okMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [
    OK_MUNI_GENERAL,
    OK_MUNI_CYCLE,
    OK_MUNI_MEETING,
    OK_MUNI_MEETING_CYCLE,
    OK_MUNI_LOCAL,
  ],
  trackSets: [OK_MUNI_NONPARTISAN, OK_MUNI_FLOOR, OK_MUNI_LOCAL_FILING],
  runPlanOfficeTypes: [...OK_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate: ({ contest }) => okLocalCertification(contest),
  runPlan,
};
