// South Dakota's school and education boards (D-950, D-951). Each school district holds its annual
// election on the first Tuesday after the first Monday in June or in November, and its board picks
// one of the two by resolution each year (SDCL 13-7-10, from 1 January 2026), so no year of a
// board's election is computed: `sd_school_board` gives no contest (D-330). The nominating petition
// is filed with the business manager by the deadline 13-7-6 sets for the date the board chose:
// from 1 January 2026 (SL 2025, ch 40) the Tuesday seventy days before the election, circulated at
// most four months before it; from 1 July 2026 (SL 2026, ch 35, which names no effective date) the
// third Tuesday of March or August, circulated from 1 January or 1 June. A candidate withdraws by
// the filing deadline before 1 July 2026 and by the first Thursday after it from then (13-7-7).
// School elections allow no party affiliation on the ballot (13-7-13), and no write-in track is
// provided. The State Board of Education Standards, the Board of Regents and the Board of Technical
// Education are appointed: this part has no statewide office.
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import { SD_NO_FEE } from './statewide.ts';
import type { StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'SD';
const STATUTES = 'https://sdlegislature.gov/api/Statutes/';
/** SL 2026, ch 35 (House Bill 1095), which shows the text it struck from 13-7-6 and 13-7-7. */
const SL_2026_CH_35 =
  'https://mylrc.sdlegislature.gov/api/Documents/SessionLaw/305986.pdf?Year=2026';

/** A school district's annual election, on the date its board chooses (13-7-10): no contest. */
export const SD_SCHOOL_BOARD = 'sd_school_board';
/** The school board candidate's nominating petition (13-7-6). */
export const SD_SCHOOL_NONPARTISAN = 'sd_school_nonpartisan';

/** SL 2025, ch 40, § 14: "eff. Jan. 1, 2026", the text the part reads first. */
const TEXT_FROM: IsoDate = '2026-01-01';
/** SL 2026, ch 35 names no date: an act of a regular session takes effect on 1 July (2-14-16). */
const THIRD_TUESDAY_FROM: IsoDate = '2026-07-01';
const TEXT_2025_TO: IsoDate = daysBefore(THIRD_TUESDAY_FROM, 1);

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

const WITH_BUSINESS_MANAGER = cite(
  'SDCL 13-7-6',
  `${STATUTES}13-7-6.html`,
  'No candidate for elective school board membership may be nominated unless the candidate is a resident voter of the school district and unless the candidate files a nominating petition with the business manager of the school district.',
);
const SIGNERS = cite(
  'SDCL 13-7-6',
  `${STATUTES}13-7-6.html`,
  'The petition must be signed by at least twenty voters of the school district or if the school district is divided into school board representation areas, the petition must be signed by at least twenty voters who reside within the school board representation area.',
);

const SEVENTY_DAYS = cite(
  'SDCL 13-7-6 (SL 2025, ch 40, § 14; struck by SL 2026, ch 35, § 7)',
  SL_2026_CH_35,
  'The candidate must file the nominating petition no later than five p.m. on the Tuesday seventy days before the date of the election.',
  TEXT_FROM,
  TEXT_2025_TO,
);
const FOUR_MONTHS = cite(
  'SDCL 13-7-6 (SL 2025, ch 40, § 14; struck by SL 2026, ch 35, § 7)',
  SL_2026_CH_35,
  'A nominating petition may not be circulated more than four months before the election.',
  TEXT_FROM,
  TEXT_2025_TO,
);
const WITHDRAW_BY_DEADLINE = cite(
  'SDCL 13-7-7 (struck by SL 2026, ch 35, § 8)',
  SL_2026_CH_35,
  'Any person who has filed a nominating petition pursuant to § 13-7-6 may withdraw from nomination by request in writing signed by the person and properly acknowledged and filed with the election official of the school district by five p.m. on the deadline day for filing nominating petitions.',
  TEXT_FROM,
  TEXT_2025_TO,
);

const THIRD_TUESDAY = cite(
  'SDCL 13-7-6 (SL 2026, ch 35, § 7)',
  `${STATUTES}13-7-6.html`,
  'The candidate must file the nominating petition before five p.m. local time, on the third Tuesday of: (1) March, for an election held on the first Tuesday after the first Monday in June; or (2) August, for an election held on the first Tuesday after the first Monday in November.',
  THIRD_TUESDAY_FROM,
);
const FROM_JANUARY_FIRST = cite(
  'SDCL 13-7-6 (SL 2026, ch 35, § 7)',
  `${STATUTES}13-7-6.html`,
  'If the election is held on the first Tuesday after the first Monday in June, the candidate may not circulate a nominating petition before January first.',
  THIRD_TUESDAY_FROM,
);
const FROM_JUNE_FIRST = cite(
  'SDCL 13-7-6 (SL 2026, ch 35, § 7)',
  `${STATUTES}13-7-6.html`,
  'If the election is held on the first Tuesday after the first Monday of November, the candidate may not circulate a nominating petition before June first.',
  THIRD_TUESDAY_FROM,
);
const WITHDRAW_BY_THURSDAY = cite(
  'SDCL 13-7-7 (SL 2026, ch 35, § 8)',
  `${STATUTES}13-7-7.html`,
  'The business manager may not print the name of a candidate if the candidate withdraws or dies before five p.m. local time on the first Thursday after the deadline for filing a nominating petition.',
  THIRD_TUESDAY_FROM,
);

type Season = 'june' | 'november';

/** The dates one version of 13-7-6 and 13-7-7 gives the petition of an election on `election`. */
type Window = {
  readonly circulates: (election: IsoDate, season: Season) => Computed<IsoDate>;
  readonly closes: (election: IsoDate, season: Season) => Computed<IsoDate>;
  readonly withdraws: (closes: IsoDate) => Computed<IsoDate>;
};

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The same day of the month `months` months before `d` (the days used here exist in every month). */
function monthsBefore(d: IsoDate, months: number): IsoDate {
  const year = yearOf(d);
  const month = Number(d.slice(5, 7)) - months;
  const y = month < 1 ? year - 1 : year;
  const m = month < 1 ? month + 12 : month;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${d.slice(8, 10)}`;
}

/** The first Tuesday after the first Monday in June (13-7-10). */
function juneElectionDay(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, 6, MONDAY, 1), 1);
}

/** The election day of 13-7-10 that `date` is, or null for any other day. */
function seasonOf(date: IsoDate): Season | null {
  const year = yearOf(date);
  if (date === juneElectionDay(year)) {
    return 'june';
  }
  return date === novemberElectionDay(year) ? 'november' : null;
}

const WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: TEXT_FROM,
    validTo: TEXT_2025_TO,
    rule: {
      circulates: (election) => computed(monthsBefore(election, 4), FOUR_MONTHS),
      // Seventy days, ten whole weeks, before a Tuesday election is a Tuesday.
      closes: (election) => computed(daysBefore(election, 70), SEVENTY_DAYS),
      withdraws: (closes) => computed(closes, WITHDRAW_BY_DEADLINE),
    },
  },
  {
    validFrom: THIRD_TUESDAY_FROM,
    validTo: null,
    rule: {
      circulates: (election, season) =>
        season === 'june'
          ? computed(`${election.slice(0, 4)}-01-01`, FROM_JANUARY_FIRST)
          : computed(`${election.slice(0, 4)}-06-01`, FROM_JUNE_FIRST),
      closes: (election, season) =>
        computed(
          nthWeekdayOfMonth(yearOf(election), season === 'june' ? 3 : 8, TUESDAY, 3),
          THIRD_TUESDAY,
        ),
      // The first Thursday after a Tuesday deadline is two days later.
      withdraws: (closes) => computed(addDays(closes, 2), WITHDRAW_BY_THURSDAY),
    },
  },
];

const ELECTION_CHOICE = cite(
  'SDCL 13-7-10',
  `${STATUTES}13-7-10.html`,
  'The annual election for school districts must be held on the first Tuesday after the first Monday in June or the first Tuesday after the first Monday in November.',
);

export type SchoolElectionOption = {
  readonly season: Season;
  readonly electionDate: IsoDate;
  readonly electionCitation: Citation;
  readonly petitionOpens: Computed<IsoDate>;
  readonly closesOn: Computed<IsoDate>;
  readonly closesTime: Computed<'17:00'>;
  readonly withdrawalDeadline: Computed<IsoDate>;
  readonly choiceDeadlineNote: string;
  readonly unopposedNoElection: true;
};

/**
 * The two statutory annual school board election options for `year` (SDCL 13-7-10).
 * Each board picks one of the two dates by resolution each year, so neither day is fixed
 * ahead of the board's choice; an unopposed race holds no election.
 */
export function schoolElectionOptions(year: number): readonly SchoolElectionOption[] {
  if (!Number.isInteger(year) || year < 2026) {
    return [];
  }
  const candidates: readonly (readonly [Season, IsoDate])[] = [
    ['june', juneElectionDay(year)],
    ['november', novemberElectionDay(year)],
  ];
  return candidates.map(([season, electionDate]) => {
    const window = selectVersion(WINDOWS, electionDate);
    const closesOn = window.closes(electionDate, season);
    return {
      season,
      electionDate,
      electionCitation: ELECTION_CHOICE,
      petitionOpens: window.circulates(electionDate, season),
      closesOn,
      closesTime: computed('17:00' as const, closesOn.citation),
      withdrawalDeadline: window.withdraws(closesOn.value),
      choiceDeadlineNote:
        'School board chooses June or November by resolution at its first meeting after January 1.',
      unopposedNoElection: true as const,
    };
  });
}

/** The nominating petition of a school board election on one of 13-7-10's two days. */
function petitionTrack(contest: ContestRef): readonly TrackOut[] {
  const season = seasonOf(contest.date);
  // Only the regular annual election has a petition deadline the code computes; a text before
  // 2026 is not read, so the part answers nothing for it.
  if (contest.kind !== 'general' || season === null || contest.date < TEXT_FROM) {
    return [];
  }
  const window = selectVersion(WINDOWS, contest.date);
  const closes = window.closes(contest.date, season);
  return [
    {
      track: 'nonpartisan',
      opensOn: null,
      closesOn: closes,
      closesTime: computed('17:00', closes.citation),
      petitionOpens: window.circulates(contest.date, season),
      petitionDue: closes,
      fee: computed({ kind: 'none' }, SD_NO_FEE),
      signatures: computed({ kind: 'fixed', count: 20 }, SIGNERS),
      alternatives: [],
      whereToFile: computed('the business manager of the school district', WITH_BUSINESS_MANAGER),
      withdrawalDeadline: window.withdraws(closes.value),
    },
  ];
}

function tracksFor(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== SD_SCHOOL_NONPARTISAN) {
    throw new RangeError(`sd schools: unknown track set ${office.trackSet}`);
  }
  return petitionTrack(contest);
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

const DECLARATION: Note = {
  quote:
    'The candidate shall sign a formal declaration of candidacy before the circulation of the petition.',
  sourceUrl: `${STATUTES}13-7-6.html`,
  ruleCitation: 'SDCL 13-7-6',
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

/** The generic steps in the generic order with their generic `when`, anchors and form kinds (D-614). */
const SCHOOL_BOARD_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: TEXT_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], note(WITH_BUSINESS_MANAGER)),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], note(SIGNERS)),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], DECLARATION),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], note(WITH_BUSINESS_MANAGER)),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  // No section read requires a notarized petition or a paid notice of the candidate.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== 'school-board' || track !== 'nonpartisan' || on < TEXT_FROM) {
    return null;
  }
  return SCHOOL_BOARD_PLAN;
}

const SCHOOL_CANVASS = cite(
  'SDCL §§ 13-7-18, 13-8-10',
  'https://sdlegislature.gov/Statutes/13-7-18',
  'The school board canvasses the vote at its next regular meeting, held on the second Monday of each month (by law, not later than the second Monday of the month after the vote).',
  '2016-01-01',
);

function schoolCertificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') {
    return null;
  }
  const year = yearOf(contest.date);
  const month = Number(contest.date.slice(5, 7));
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return computed(nthWeekdayOfMonth(nextYear, nextMonth, MONDAY, 2), SCHOOL_CANVASS);
}

export const sdSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [SD_SCHOOL_BOARD],
  trackSets: [SD_SCHOOL_NONPARTISAN],
  runPlanOfficeTypes: ['school-board'],
  contests: ({ office }) => {
    if (office.schedule !== SD_SCHOOL_BOARD) {
      throw new RangeError(`sd schools: unknown schedule ${office.schedule}`);
    }
    // The board chooses June or November each year (13-7-10): no state default (D-330).
    return [];
  },
  filingTracks: ({ office, contest }) => tracksFor(office, contest),
  certificationDate: ({ contest }) => schoolCertificationDate(contest),
  runPlan: runPlanFor,
};
