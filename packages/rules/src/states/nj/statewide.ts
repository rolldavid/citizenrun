// New Jersey's statewide family part (D-950, D-951): the June primary (one contest per party with a
// primary) and the November general election of the Governor (every fourth year from 1949), the
// Lieutenant Governor (elected conjointly with the Governor, chosen by the Governor's candidate and
// never on a primary ballot), the Senate (in the years the Constitution's two- and four-year terms
// give, D-688), the General Assembly (every odd year) and the federal offices (every even year); the
// primary nominating petition and the independent petition of direct nomination; the member-elected
// seats of the statewide retirement systems, which have no public contest; and the run plans of the
// family's office types.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  MONDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { NJ_COMPUTATION_OF_TIME } from './holidays.ts';

const STATE = 'NJ';

/** The U.S. Senate and House: a primary and a general election every even year. */
export const NJ_FEDERAL = 'nj_federal';
/** The Governor: every fourth year from 1949. */
export const NJ_GOVERNOR = 'nj_governor';
/** The Lieutenant Governor: the Governor's general elections only, with no primary. */
export const NJ_LIEUTENANT_GOVERNOR = 'nj_lieutenant_governor';
/** The Senate: the odd years ending in 1, 3 and 7 (D-688). */
export const NJ_SENATE = 'nj_senate';
/** The General Assembly: every odd year. */
export const NJ_ASSEMBLY = 'nj_assembly';
/** The member-elected seats of a retirement board: the system conducts the election, no public contest. */
export const NJ_PENSION_BOARD = 'nj_pension_board';
/** The tracks of a partisan office: the primary nominating petition and the independent petition. */
export const NJ_PARTISAN = 'nj_partisan';
/** The Lieutenant Governor: selected by the Governor's candidate, so no track (N.J.S.A. 19:3-2.1). */
export const NJ_LIEUTENANT_GOVERNOR_TRACKS = 'nj_lieutenant_governor';
/** The retirement board seats: no track the election code provides. */
export const NJ_PENSION_BOARD_TRACKS = 'nj_pension_board';

/** The office types whose run plan this part answers. */
export const NJ_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'us-house',
  'us-senate',
  'governor',
  'statewide-executive-other',
  'state-senate',
  'state-house',
];

/** The office types elected by the voters of the whole state. */
const STATEWIDE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'us-senate',
]);

const CONSTITUTION = 'https://www.njleg.state.nj.us/constitution';
const TITLE_19_01_09 = 'https://nj.gov/state/dos-statutes-elections-19-01-09.shtml';
const TITLE_19_10_19 = 'https://nj.gov/state/dos-statutes-elections-19-10-19.shtml';
const TITLE_19_20_29 = 'https://nj.gov/state/dos-statutes-elections-19-20-29.shtml';
const TITLE_19_40_49 = 'https://nj.gov/state/dos-statutes-elections-19-40-49.shtml';
const PRIMARY_MOVE_2025_ACT = 'https://pub.njleg.gov/Bills/2024/PL24/107_.HTM';
const SIGNATURES_ACT = 'https://pub.njleg.gov/Bills/2024/PL25/20_.HTM';

/**
 * The part serves the elections of 2023 and later: the 71st-day petition deadline of N.J.S.A.
 * 19:23-14 and the 81-day declination of 19:13-16 stand in the words quoted for each of them, and
 * the Division of Elections' timelines from 2023 publish them.
 */
const SERVED_FROM: IsoDate = '2023-01-01';
const FIRST_SERVED_YEAR = 2023;
const LAST_SERVED_YEAR = 2100;
/** P.L.2025, c.20 set the signature counts quoted, retroactive to January 1, 2025. */
const SIGNATURES_FROM: IsoDate = '2025-01-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const PRIMARY = cite(
  'N.J.S.A. 19:2-1',
  TITLE_19_01_09,
  'Primary elections for delegates and alternates to national conventions of political parties and for the general election shall be held in each year on the Tuesday next after the first Monday in June between the hours of 6:00 A.M. and 8:00 P.M., Standard Time.',
);
const MOVE_2025 =
  'the primary election currently scheduled to take place on June 3, 2025 shall be rescheduled to take place on June 10, 2025.';
/** P.L.2024, c.107: the 2025 primary on June 10 in place of June 3. */
const PRIMARY_2025 = cite(
  'P.L.2024, c.107, s.1',
  PRIMARY_MOVE_2025_ACT,
  MOVE_2025,
  '2025-01-01',
  '2025-12-31',
);
const GENERAL = cite(
  'N.J.S.A. 19:2-3',
  TITLE_19_01_09,
  'The general election shall be held on the Tuesday next after the first Monday in November in each year.',
);
const PETITION_FILED = cite(
  'N.J.S.A. 19:23-14',
  TITLE_19_20_29,
  'Petitions addressed to the Secretary of State, the county clerks, or the municipal clerks shall be filed with such officers, respectively, before 4:00 p.m. of the 71st day next preceding the day of the holding of the primary election for the general election.',
);
/** P.L.2024, c.107: the 2025 petition deadlines stay on the original June 3 primary. */
const PETITION_FILED_2025 = cite(
  'N.J.S.A. 19:23-14; P.L.2024, c.107, s.1',
  PRIMARY_MOVE_2025_ACT,
  `${MOVE_2025} … except that the deadlines related to nominating petitions and the drawing for ballot position pursuant to chapter 23 of Title 19 of the Revised Statutes, and the deadlines for mailing vote by mail ballots to voters pursuant to "The Vote By Mail Law," P.L.2009, c.79 (C.19:63-1 et seq.), shall correspond to the original primary election date of June 3, 2025.`,
  '2025-01-01',
  '2025-12-31',
);
const PETITION_ADDRESSED = cite(
  'N.J.S.A. 19:23-6',
  TITLE_19_20_29,
  'Petitions nominating candidates to be voted for by the voters of a political party throughout the entire State or of any subdivisions thereof more than a single county or any congressional district shall be addressed to the Secretary of State. Petitions nominating candidates for election to the Senate or General Assembly shall be addressed to the Secretary of State.',
);
const INDEPENDENT_FILED = cite(
  'N.J.S.A. 19:13-9',
  TITLE_19_10_19,
  'All such petitions and acceptances thereof shall be filed with the officer or officers to whom they are addressed before 4:00 p.m. of the day of the holding of the primary election for the general election in this Title provided.',
);
const INDEPENDENT_ADDRESSED = cite(
  'N.J.S.A. 19:13-3',
  TITLE_19_10_19,
  'Petitions naming candidates for office to be filled by voters of the entire State, or of any congressional district, or of any political division greater than a single county, shall be addressed to the Secretary of State; petitions nominating candidates for election to the Senate or General Assembly shall be addressed to the Secretary of State;',
);
const INDEPENDENT_DECLINED = cite(
  'N.J.S.A. 19:13-16',
  TITLE_19_10_19,
  'When a person nominated as herein provided by direct petition or State convention for election to public office at the general election shall, at least 81 days before the day of the general election, in a writing signed by him and duly acknowledged, notify the officer with whom the original petition or certificate of nomination was filed that he declines the nomination, the nomination shall be void.',
);
const PRIMARY_SIGNERS = cite(
  'N.J.S.A. 19:23-8(a)',
  SIGNATURES_ACT,
  'The petitions for candidates to be voted for by the voters of a political party throughout the entire State shall in the aggregate be signed by at least 2,500 of such voters; in the case of candidates to be voted for by the voters of a political party throughout a congressional district by at least 500 of such voters; and in the case of candidates for the Senate and General Assembly at least 250 of such voters.',
  SIGNATURES_FROM,
);
const INDEPENDENT_SIGNERS = cite(
  'N.J.S.A. 19:13-5',
  SIGNATURES_ACT,
  'equal in number to at least five percent of the entire vote cast for members of the General Assembly at the last preceding general election, held for the election of all of the members of the General Assembly, in the State, county, district or other political division in and for which the nominations are made; except that when the nomination is for an office to be filled by the voters of the entire State 2,000 signatures in the aggregate for each candidate nominated in the petition shall be sufficient; and except that no more than 250 signatures shall be required to any petition for any officers to be elected save only such as are to be voted for by the voters of the State at large.',
  SIGNATURES_FROM,
);
const CHOSEN_AT_GENERAL = cite(
  'N.J. Const. art. II, § I, ¶ 1',
  CONSTITUTION,
  'General elections shall be held annually on the first Tuesday after the first Monday in November; but the time of holding such elections may be altered by law. The Governor, Lieutenant Governor, and members of the Legislature shall be chosen at general elections.',
);
const GOVERNOR_YEARS = cite(
  'N.J. Const. art. XI, § III, ¶ 1',
  CONSTITUTION,
  'A Governor shall be elected for a full term at the general election to be held in the year one thousand nine hundred and forty-nine and every fourth year thereafter.',
);
const LIEUTENANT_GOVERNOR_CONJOINT = cite(
  'N.J. Const. art. V, § I, ¶ 4',
  CONSTITUTION,
  'The Governor and Lieutenant Governor shall be elected conjointly and for concurrent terms by the legally qualified voters of this State, and the manner of election shall require each voter to cast a single vote for both offices. The candidate of each political party for election to the office of Lieutenant Governor shall be selected by the candidate of that party nominated for election to the office of Governor.',
);
const SENATE_TERMS = cite(
  'N.J. Const. art. IV, § II, ¶ 2; art. IV, § III, ¶ 4',
  CONSTITUTION,
  'Each senator shall be elected for a term beginning at noon of the second Tuesday in January next following his election and ending at noon of the second Tuesday in January four years thereafter, except that each senator, to be elected for a term beginning in January of the second year following the year in which a decennial census of the United States is taken, shall be elected for a term of two years. … For the election of members of the Senate and General Assembly occurring in November of that year ending in one, members shall be elected by the legally qualified voters of their district as drawn by the previous Apportionment Commission for the previous decade, for terms beginning at noon of the second Tuesday in January next following their election and ending at noon of the second Tuesday in January two years thereafter.',
);
const ASSEMBLY_TERMS = cite(
  'N.J. Const. art. IV, § II, ¶ 4',
  CONSTITUTION,
  'Two members of the General Assembly shall be elected by the legally qualified voters of each Assembly district for terms beginning at noon of the second Tuesday in January next following their election and ending at noon of the second Tuesday in January two years thereafter.',
);

/** The parties with primaries, as the Division of Elections' timelines name them. */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

const SECRETARY_OF_STATE = 'New Jersey Secretary of State';
/** "before 4:00 p.m." of N.J.S.A. 19:23-14 and 19:13-9. */
const FOUR_PM: LocalTime = '16:00';

/** Throws a RangeError for a year the part does not serve. */
function assertServed(year: number, schedule: string): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no ${schedule} rules for ${String(year)}`);
  }
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The Tuesday next after the first Monday in June of N.J.S.A. 19:2-1. */
function statutoryPrimaryDay(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, 6, MONDAY, 1), 1);
}

/** The primary of `year`: 19:2-1's day, or the day a one-time act set (P.L.2024, c.107). */
function primaryDay(year: number): Computed<IsoDate> {
  return year === 2025
    ? computed('2025-06-10', PRIMARY_2025)
    : computed(statutoryPrimaryDay(year), PRIMARY);
}

/**
 * Whether the Senate is elected in `year` (art. IV, § II, ¶ 2; art. IV, § III, ¶ 4): a census is
 * taken in each year ending in 0, so the senators elected in the year ending in 1 serve two years,
 * and those elected in the years ending in 3 and 7 four years; the next election after a year
 * ending in 7 is again in a year ending in 1.
 */
function senateElected(year: number): boolean {
  return [1, 3, 7].includes(year % 10);
}

/** Whether the schedule elects in `year`, and with a primary. */
function electedIn(schedule: string, year: number): { readonly primary: boolean } | null {
  switch (schedule) {
    case NJ_FEDERAL:
      return year % 2 === 0 ? { primary: true } : null;
    case NJ_GOVERNOR:
      return (year - 1949) % 4 === 0 ? { primary: true } : null;
    case NJ_LIEUTENANT_GOVERNOR:
      return (year - 1949) % 4 === 0 ? { primary: false } : null;
    case NJ_SENATE:
      return senateElected(year) ? { primary: true } : null;
    case NJ_ASSEMBLY:
      return year % 2 === 1 ? { primary: true } : null;
    default:
      return null;
  }
}

/** The general election's citation: the statute's day, with the office's own election years. */
function generalCitation(schedule: string): Citation {
  const years: Record<string, Citation> = {
    [NJ_GOVERNOR]: GOVERNOR_YEARS,
    [NJ_LIEUTENANT_GOVERNOR]: LIEUTENANT_GOVERNOR_CONJOINT,
    [NJ_SENATE]: SENATE_TERMS,
    [NJ_ASSEMBLY]: ASSEMBLY_TERMS,
  };
  const own = years[schedule];
  return own === undefined
    ? GENERAL
    : {
        ...GENERAL,
        citation: `${GENERAL.citation}; ${own.citation}`,
        quote: `${GENERAL.quote} … ${own.quote}`,
      };
}

function scheduleContests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year, office.schedule);
  const elected = electedIn(office.schedule, year);
  if (elected === null) {
    return [];
  }
  const primary = primaryDay(year);
  const general: ContestOut = {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation:
      office.schedule === NJ_LIEUTENANT_GOVERNOR
        ? {
            ...CHOSEN_AT_GENERAL,
            citation: `${CHOSEN_AT_GENERAL.citation}; ${LIEUTENANT_GOVERNOR_CONJOINT.citation}`,
            quote: `${CHOSEN_AT_GENERAL.quote} … ${LIEUTENANT_GOVERNOR_CONJOINT.quote}`,
          }
        : generalCitation(office.schedule),
    electsOutright: false,
  };
  if (!elected.primary) {
    return [general];
  }
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary.value,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    general,
  ];
}

/** A last day moved off a Sunday or a legal holiday (N.J.S.A. 19:11-1). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  const moved = roll(date, 'next_business_day', holidays(yearOf(date)));
  return computed(
    moved,
    moved === date
      ? citation
      : {
          ...citation,
          citation: `${citation.citation}; ${NJ_COMPUTATION_OF_TIME.citation}`,
          quote: `${citation.quote} … ${NJ_COMPUTATION_OF_TIME.quote}`,
        },
  );
}

/** The signature rule of a track: the statewide count, else the district count (P6 item 4). */
function signers(
  office: OfficeRef,
  contestDate: IsoDate,
  counts: {
    readonly statewide: number;
    readonly congressional: number;
    readonly legislative: number;
  },
  citation: Citation,
): Computed<SignatureRule> | null {
  if (contestDate < SIGNATURES_FROM) {
    return null;
  }
  const count = STATEWIDE_TYPES.has(office.officeTypeId)
    ? counts.statewide
    : office.officeTypeId === 'us-house'
      ? counts.congressional
      : office.officeTypeId === 'state-senate' || office.officeTypeId === 'state-house'
        ? counts.legislative
        : null;
  return count === null ? null : computed({ kind: 'fixed', count }, citation);
}

/** New Jersey does not charge candidate filing fees. */
export const NJ_NO_FEE: Citation = {
  citation:
    'New Jersey Election Law Enforcement Commission, White Paper Number Four: Ideas for an Alternate Funding Source (Dec. 1989), p. 35',
  sourceUrl:
    'https://dspace.njstatelib.org/server/api/core/bitstreams/9a298f81-3a0e-4dc2-9d73-a6865e0e240f/content',
  quote:
    'While in New Jersey filing fees are not charged for any election-related activity, numerous other states have employed filing fees vis-a-vis electoral matters.',
  validFrom: '1989-12-01',
  validTo: null,
};

/** The primary nominating petition: filed with the Secretary of State by 4 p.m. of the 71st day. */
function primaryPetition(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = yearOf(contest.date);
  // 2025: 71 days before the original June 3 primary (P.L.2024, c.107).
  const due =
    year === 2025
      ? computed(daysBefore('2025-06-03', 71), PETITION_FILED_2025)
      : computed(daysBefore(primaryDay(year).value, 71), PETITION_FILED);
  const closes = lastDay(due.value, holidays, due.citation);
  return {
    track: 'party_primary',
    opensOn: openingNotSet(due.citation, '2026-12-24', [due.citation.citation]),
    closesOn: closes,
    closesTime: computed(FOUR_PM, PETITION_FILED),
    petitionOpens: null,
    petitionDue: closes,
    fee: computed({ kind: 'none' }, NJ_NO_FEE),
    signatures: signers(
      office,
      contest.date,
      { statewide: 2500, congressional: 500, legislative: 250 },
      PRIMARY_SIGNERS,
    ),
    alternatives: [],
    whereToFile: computed(SECRETARY_OF_STATE, PETITION_ADDRESSED),
    withdrawalDeadline: null,
  };
}

/** The independent petition of direct nomination: due by 4 p.m. on the primary's day. */
function independentPetition(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const year = yearOf(contest.date);
  const closes = lastDay(primaryDay(year).value, holidays, INDEPENDENT_FILED);
  return {
    track: 'independent',
    opensOn: openingNotSet(INDEPENDENT_FILED, '2026-12-24', [INDEPENDENT_FILED.citation]),
    closesOn: closes,
    closesTime: computed(FOUR_PM, INDEPENDENT_FILED),
    petitionOpens: null,
    petitionDue: closes,
    fee: computed({ kind: 'none' }, NJ_NO_FEE),
    signatures: signers(
      office,
      contest.date,
      { statewide: 2000, congressional: 250, legislative: 250 },
      INDEPENDENT_SIGNERS,
    ),
    alternatives: [],
    whereToFile: computed(SECRETARY_OF_STATE, INDEPENDENT_ADDRESSED),
    // "at least 81 days before the day of the general election"
    withdrawalDeadline: lastDay(daysBefore(contest.date, 81), holidays, INDEPENDENT_DECLINED),
  };
}

function partisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year, office.trackSet);
  if (contest.kind === 'primary') {
    return [primaryPetition(office, contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [independentPetition(office, contest, holidays)];
  }
  return [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const REGISTRATION: Note = {
  quote:
    'Unless already established, each candidate, as defined in paragraph (1) of subsection c. of section 3 of P.L.1973, c.83 (C.19:44A-3), shall, no later than the date on which that candidate first receives any contribution or makes or incurs any expenditures in connection with an election, establish (1) a candidate committee, (2) a joint candidates committee, or (3) both, for the purpose of receiving contributions and making expenditures.',
  sourceUrl: TITLE_19_40_49,
  ruleCitation: 'N.J.S.A. 19:44A-9(a)',
};

/** The Lieutenant Governor's candidate is chosen by the Governor's candidate: no paper is filed. */
const SELECTED_BY_GOVERNOR_CANDIDATE: Note = {
  quote:
    'The candidate of each political party for election to the office of Lieutenant Governor shall be selected by the candidate of that party nominated for election to the office of Governor. The selection of the candidate for election to the office of Lieutenant Governor shall be made within 30 days following the nomination of the candidate for election to the office of Governor.',
  sourceUrl: CONSTITUTION,
  ruleCitation: 'N.J. Const. art. V, § I, ¶ 4',
};

/** The generic steps in the generic order, with the registration step after the declaration. */
function steps(selected: boolean, petition: Note | null): RunPlanTemplateStep[] {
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
    step(
      'choose_ballot_line',
      'partisan',
      null,
      [],
      selected ? SELECTED_BY_GOVERNOR_CANDIDATE : null,
    ),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], petition),
    // On or before the first contribution or expenditure, a day the data does not hold: no anchor.
    step('register_committee', 'always', null, ['finance_registration'], REGISTRATION),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly (TrackKind | null)[] = ['party_primary', 'independent'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!NJ_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) || on < SERVED_FROM) {
    return null;
  }
  // The Lieutenant Governor files no paper: the Governor's candidate selects the running mate.
  const selected = officeTypeId === 'statewide-executive-other';
  if (selected ? track !== null : !RUN_PLAN_TRACKS.includes(track)) {
    return null;
  }
  // A federal direct nomination follows the same ballot statute. Leave
  // federal primary plans alone and exclude the state finance step.
  const federal = officeTypeId === 'us-house' || officeTypeId === 'us-senate';
  if (federal && (track !== 'independent' || on < SIGNATURES_FROM)) return null;
  // The form step stays visible when the vote denominator is missing.
  const direct = track === 'independent' && on >= SIGNATURES_FROM;
  return {
    state: STATE,
    validFrom: direct ? SIGNATURES_FROM : SERVED_FROM,
    steps: steps(
      selected,
      direct
        ? {
            quote: INDEPENDENT_SIGNERS.quote,
            sourceUrl: INDEPENDENT_SIGNERS.sourceUrl,
            ruleCitation: INDEPENDENT_SIGNERS.citation,
          }
        : null,
    ).filter((s) => !federal || s.id !== 'register_committee'),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SCHEDULES: readonly string[] = [
  NJ_FEDERAL,
  NJ_GOVERNOR,
  NJ_LIEUTENANT_GOVERNOR,
  NJ_SENATE,
  NJ_ASSEMBLY,
  NJ_PENSION_BOARD,
];

export const njStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: SCHEDULES,
  trackSets: [NJ_PARTISAN, NJ_LIEUTENANT_GOVERNOR_TRACKS, NJ_PENSION_BOARD_TRACKS],
  runPlanOfficeTypes: NJ_RUN_PLAN_OFFICE_TYPES,
  // The retirement systems conduct their own elections: no public contest.
  contests: ({ office, year }) =>
    office.schedule === NJ_PENSION_BOARD ? [] : scheduleContests(office, year),
  filingTracks: ({ office, contest }, holidays) =>
    office.trackSet === NJ_PARTISAN ? partisanTracks(office, contest, holidays) : [],
  // N.J.S.A. 19:21-1 sets the Board of State Canvassers' last day to meet ("no later than the 30th
  // day after the day of election"), not a day the results are final (D-322).
  certificationDate: () => null,
  runPlan,
};

/** Exported for the family test: the primary of `year` (N.J.S.A. 19:2-1; P.L.2024, c.107). */
export const njPrimaryDay = (year: number): IsoDate => primaryDay(year).value;
