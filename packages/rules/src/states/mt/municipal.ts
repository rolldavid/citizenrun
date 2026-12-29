// Montana's municipal family part (D-950): the odd-year municipal primary and general (MCA
// 13-1-107(2), 13-1-104(1) and (3)), the declaration for nomination of a municipal office
// (13-10-201(7), 13-14-112(4), 13-1-403(1)) and the write-in declaration of intent (13-1-403(2)),
// each in the version in force for the contest (D-330): the 145- and 85-day window and the 65th-day
// write-in deadline until 11 May 2025, and from 12 May 2025 the 105- and 90-day window and the 90th
// day (Ch. 643, L. 2025, effective on passage and approval). A date that falls on a Saturday or a
// holiday moves to the next business day (1-1-307). The filing fee turns on the office's salary,
// which each municipality fixes (13-10-202), so none is given. A municipality whose plan of
// government elects on a partisan basis (7-3-219) is a local exception.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  DerivedCycle,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { cycleOf, inCycle } from '../../cycles.ts';

const MCA = 'https://mca.legmt.gov/bills/mca/';
const MCA_2023 = 'https://archive.legmt.gov/bills/2023/mca/';

/** Every odd year: one council member of each ward is elected at each municipal election. */
export const MT_MUNI_MUNICIPAL = 'mt_muni_municipal';
/** An office whose election years no cited source gives: only a derived cycle's (D-923, D-942). */
export const MT_MUNI_UNANCHORED = 'mt_muni_unanchored';
/** The declaration for nomination and the write-in declaration of a municipal office. */
export const MT_MUNI_NONPARTISAN = 'mt_muni_nonpartisan';

/** The day Ch. 643, L. 2025 (HB 207), effective on passage and approval, was approved. */
export const HB_207_FROM = '2025-05-12';
/** The effective date of Ch. 372, L. 2017, which last amended 13-1-403 before 2025. */
const TEXT_2017_FROM = '2017-07-01';

/** `title_0130/chapter_0100/part_0020/section_0010/0130-0100-0020-0010` for '13-10-201'. */
function sectionPath(section: string): string {
  const [title, chapter, rest] = section.split('-');
  const n = Number(rest);
  const pad = (v: number) => String(v * 10).padStart(4, '0');
  const t = pad(Number(title));
  const c = pad(Number(chapter));
  const p = pad(Math.floor(n / 100));
  const s = pad(n % 100);
  return `title_${t}/chapter_${c}/part_${p}/section_${s}/${t}-${c}-${p}-${s}.html`;
}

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

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// ---------------------------------------------------------------------------------------------
// Contests.

const PRIMARY = cite(
  'MCA 13-1-107(2)',
  `${MCA}${sectionPath('13-1-107')}`,
  'On the Tuesday following the second Monday in September preceding a general election held in an odd-numbered year, a primary election, if required, must be held throughout the state.',
  TEXT_2017_FROM,
);
const GENERAL = cite(
  'MCA 13-1-104(1), (3)(a)',
  `${MCA}${sectionPath('13-1-104')}`,
  'an election of officers for municipalities required by law to hold the election; and',
  TEXT_2017_FROM,
);
export const MT_MAYOR_TERM = cite(
  'MCA 7-4-4302',
  `${MCA}${sectionPath('7-4-4302')}`,
  'The mayor shall hold office for a term of 4 years and until the qualification of a successor.',
  TEXT_2017_FROM,
);
const CANVASS = cite(
  'MCA 13-15-401(1)',
  `${MCA}${sectionPath('13-15-401')}`,
  '(1) The governing body of a county or consolidated local government is ex officio a board of county canvassers and shall meet as the board of county canvassers at the usual meeting place of the governing body at a time determined by the board and within 14 days after each election to complete the canvass of returns.',
  TEXT_2017_FROM,
);

const UNEXPIRED_TERM_RE = /\b(?:unexpired\s+term|to\s+fill\s+(?:a\s+)?vacancy|remainder\s+of)\b/iu;

function isOfficialMontanaSourceUrl(sourceUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(sourceUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase();
  return (
    host === 'electionresults.mt.gov' ||
    host.endsWith('.mt.gov') ||
    host.endsWith('.gov') ||
    host.endsWith('.mt.us')
  );
}

/**
 * Derives the next regular odd-year four-year election cycle for a Montana mayor from an official
 * odd-year municipal general election results page or official candidate list (MCA 7-4-4302,
 * 13-1-104(3)(a)). A contest missing from election results cannot prove the opposite cycle because
 * uncontested municipal races may be cancelled by acclamation (MCA 13-1-403(4)); use an official
 * candidate list or filing notice when the ballot was cancelled.
 */
export function mtMayorNextCycle(input: {
  readonly electionDate: IsoDate;
  readonly contestTitle: string;
  readonly sourceUrl: string;
  readonly sourceKind?: 'results' | 'candidate_list';
  readonly termYears?: number;
}): DerivedCycle | null {
  const termYears = input.termYears ?? 4;
  if (termYears !== 4 || !isOfficialMontanaSourceUrl(input.sourceUrl)) return null;
  const year = Number(input.electionDate.slice(0, 4));
  if (!Number.isInteger(year) || year % 2 !== 1 || year < 2017 || year > 2100) {
    return null;
  }
  if (input.electionDate !== novemberElectionDay(year)) return null;
  const title = input.contestTitle.trim();
  if (title === '') return null;
  const isUnexpired = UNEXPIRED_TERM_RE.test(title);
  const first = isUnexpired ? year + 2 : year;
  const label =
    input.sourceKind === 'candidate_list'
      ? `Official ${String(year)} municipal candidate list`
      : `Official ${String(year)} municipal general results`;
  return {
    first,
    every: 4,
    citation: {
      citation: `${label}; ${MT_MAYOR_TERM.citation}`,
      sourceUrl: input.sourceUrl,
      quote: title,
      validFrom: input.electionDate,
      validTo: null,
    },
  };
}

/** The Tuesday following the second Monday in September (13-1-107(2)). */
export function municipalPrimaryDate(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, 9, MONDAY, 2), 1);
}

function isOddYear(year: number): boolean {
  return Number.isInteger(year) && year % 2 === 1;
}

/** The municipal primary, held if required (13-1-107(2), 13-14-115(2)), and the general. */
function municipalContests(year: number): readonly ContestOut[] {
  return [
    {
      date: municipalPrimaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY,
      electsOutright: false,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  if (!isOddYear(input.year)) {
    return [];
  }
  switch (input.office.schedule) {
    case MT_MUNI_MUNICIPAL:
      return municipalContests(input.year);
    case MT_MUNI_UNANCHORED: {
      const cycle = cycleOf(input.office, undefined);
      return cycle !== undefined && inCycle(cycle, input.year) ? municipalContests(input.year) : [];
    }
    default:
      throw new RangeError(`mt municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// The declaration for nomination (13-10-201(7), 13-1-403(1)), chosen by the primary's date.

const WINDOW_2017 = cite(
  'MCA 13-10-201(7)',
  `${MCA_2023}${sectionPath('13-10-201')}`,
  "a candidate's declaration for nomination must be filed no sooner than 145 days before the election in which the office first appears on the ballot and no later than 5 p.m., 85 days before the date of the primary election.",
  TEXT_2017_FROM,
  '2025-05-11',
);
export const WINDOW_2025 = cite(
  'MCA 13-10-201(7)',
  `${MCA}${sectionPath('13-10-201')}`,
  "a candidate's declaration for nomination must be filed no sooner than 105 days before the election and no later than 5 p.m., 90 days before the date of the primary election.",
  HB_207_FROM,
);
const WHERE = cite(
  'MCA 13-10-201(2)(b)',
  `${MCA}${sectionPath('13-10-201')}`,
  'the election administrator for a county, municipal, precinct, or district office (other than a member of the legislature or a judge of the district court) to be voted for in only one county.',
  TEXT_2017_FROM,
);
const NEXT_BUSINESS_DAY = cite(
  'MCA 1-1-307',
  `${MCA}${sectionPath('1-1-307')}`,
  'Whenever any act of a secular nature, other than a work of necessity or mercy, is appointed by law or contract to be performed upon a particular day, which day falls upon a holiday or a Saturday, such act may be performed upon the next business day with the same effect as if it had been performed upon the day appointed.',
  TEXT_2017_FROM,
);

type Window = {
  readonly opensDays: number;
  readonly closesDays: number;
  readonly citation: Citation;
};

const WINDOW_VERSIONS: readonly Versioned<Window>[] = [
  {
    validFrom: TEXT_2017_FROM,
    validTo: '2025-05-11',
    rule: { opensDays: 145, closesDays: 85, citation: WINDOW_2017 },
  },
  {
    validFrom: HB_207_FROM,
    validTo: null,
    rule: { opensDays: 105, closesDays: 90, citation: WINDOW_2025 },
  },
];

/** `days` before the contest, moved off a Saturday or a holiday to the next business day (1-1-307). */
function dueDay(
  contestDate: IsoDate,
  days: number,
  citation: Citation,
  holidays: StateHolidays,
): Computed<IsoDate> {
  const unrolled = daysBefore(contestDate, days);
  const moved = roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
  return computed(moved, moved === unrolled ? citation : NEXT_BUSINESS_DAY);
}

function emptyTrack(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

const DECLARATION_ONLY = cite(
  'MCA 13-10-201(3)',
  `${MCA}${sectionPath('13-10-201')}`,
  '(3) Each candidate shall sign the declaration and send with it the required filing fee or, in the case of an indigent candidate, send with it the documents required by 13-10-203.',
  TEXT_2017_FROM,
);
const WITHDRAWAL = cite(
  'MCA 13-1-403(3)',
  `${MCA}${sectionPath('13-1-403')}`,
  '(3) Consistent with the withdrawal deadline in 13-10-325 for primary elections, a candidate may not withdraw after the candidate filing deadline provided in subsection (1).',
  TEXT_2017_FROM,
);

/** The declaration for nomination, filed for the primary (13-14-112(4)(b)). */
function declarationTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const window = selectVersion(WINDOW_VERSIONS, contest.date);
  const closes = dueDay(contest.date, window.closesDays, window.citation, holidays);
  return {
    ...emptyTrack('nonpartisan', closes),
    opensOn: dueDay(contest.date, window.opensDays, window.citation, holidays),
    closesTime: computed('17:00', window.citation),
    // MCA 13-10-202: $15 or 1% of annual salary if salaried, $0 otherwise; varies by office.
    fee: null,
    signatures: computed({ kind: 'none' }, DECLARATION_ONLY),
    whereToFile: computed('the county election administrator', WHERE),
    withdrawalDeadline: computed(closes.value, WITHDRAWAL),
  };
}

// ---------------------------------------------------------------------------------------------
// The write-in declaration of intent (13-1-403(2)), chosen by the general's date.

const WRITE_IN_2017 = cite(
  'MCA 13-1-403(2)',
  `${MCA_2023}${sectionPath('13-1-403')}`,
  'A declaration of intent to be a write-in candidate must be filed with the election administrator by 5 p.m. on the 65th day before the date of the election.',
  TEXT_2017_FROM,
  '2025-05-11',
);
export const WRITE_IN_2025 = cite(
  'MCA 13-1-403(2)(a)',
  `${MCA}${sectionPath('13-1-403')}`,
  'A declaration of intent to be a write-in candidate must be filed with the election administrator by 5 p.m. on the 90th day before the date of the election.',
  HB_207_FROM,
);

const WRITE_IN_VERSIONS: readonly Versioned<{ days: number; citation: Citation }>[] = [
  { validFrom: TEXT_2017_FROM, validTo: '2025-05-11', rule: { days: 65, citation: WRITE_IN_2017 } },
  { validFrom: HB_207_FROM, validTo: null, rule: { days: 90, citation: WRITE_IN_2025 } },
];

/** The write-in declaration for the general: 65 days before it until 11 May 2025, then 90. */
function writeInTrack(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const { days, citation } = selectVersion(WRITE_IN_VERSIONS, contest.date);
  return {
    ...emptyTrack('write_in', dueDay(contest.date, days, citation, holidays)),
    closesTime: computed('17:00', citation),
    fee: null,
    signatures: computed({ kind: 'none' }, citation),
    whereToFile: computed('the election administrator', citation),
  };
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (input.office.trackSet !== MT_MUNI_NONPARTISAN) {
    throw new RangeError(`mt municipal: unknown track set ${input.office.trackSet}`);
  }
  switch (input.contest.kind) {
    case 'primary':
      return [declarationTrack(input.contest, holidays)];
    case 'general':
      return [writeInTrack(input.contest, holidays)];
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

/** Fourteen days after the election, moved past a holiday or Saturday (MCA 13-15-401(1), 1-1-307). */
function certificationDate(
  input: { readonly contest: ContestRef },
  holidays: StateHolidays,
): Computed<IsoDate> {
  const due = addDays(input.contest.date, 14);
  return computed(roll(due, 'next_business_day', holidays(yearOf(due))), CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the generic steps; the declaration is filed with the county.

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
  note: Step['note'] = null,
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'MT',
  validFrom: TEXT_2017_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], {
      quote: WHERE.quote,
      sourceUrl: WHERE.sourceUrl,
      ruleCitation: WHERE.citation,
    }),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || track !== 'nonpartisan') {
    return null;
  }
  return on < RUN_PLAN.validFrom ? null : RUN_PLAN;
}

/** Montana's municipal family: the odd-year municipal elections and their declarations. */
export const mtMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [MT_MUNI_MUNICIPAL, MT_MUNI_UNANCHORED],
  trackSets: [MT_MUNI_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
