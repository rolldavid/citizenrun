// Connecticut's statewide family part (D-950, D-951): the August primary and the November state
// election of the six state officers (every four years), both chambers and the federal offices
// (every even year); the primary petition of a candidate the convention did not endorse, the
// nominating petition of a candidate of no party, and the write-in registration; the
// member-elected seats of the Teachers' Retirement Board, which have no public contest; and the
// run plans of the family's office types.
//
// A major party's convention endorses its candidates, and a candidate who won fifteen per cent of
// a convention roll call files a certificate instead of a petition (Conn. Gen. Stat. §§ 9-382,
// 9-400): neither route is a filing track, so the primary petition is the one party_primary track
// and the run plan's collect_signatures step quotes the section that offers both routes (08
// PIPE-rules-api; 03b section 4.14).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { TUESDAY, daysBefore, nthWeekdayOfMonth, novemberElectionDay, roll } from '../../dates.ts';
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
import { nominationForms, nominationOffices } from './nomination.ts';

const STATE = 'CT';

/** The federal offices: the August primary and the November state election of every even year. */
export const CT_STATE = 'ct_state';
/** The six state officers: the same primary and election every four years from 1966. */
export const CT_STATEWIDE = 'ct_statewide';
/** Both chambers: the same primary and election every even year. */
export const CT_LEGISLATURE = 'ct_legislature';
/** The member-elected seats of the Teachers' Retirement Board: no public contest. */
export const CT_PENSION_BOARD = 'ct_pension_board';
/** A partisan office's tracks: the primary petition, the nominating petition and the write-in. */
export const CT_STATE_PARTISAN = 'ct_state_partisan';
/** The board seats: no track the election laws provide. */
export const CT_PENSION_BOARD_TRACKS = 'ct_pension_board';

/** The office types whose run plan this part answers. */
export const CT_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-senate',
  'state-house',
];

const CURRENT = 'https://www.cga.ct.gov/current/pub';
const CHAPTER_141 = `${CURRENT}/chap_141.htm`;
const CHAPTER_146 = `${CURRENT}/chap_146.htm`;
const CHAPTER_153 = `${CURRENT}/chap_153.htm`;
const CHAPTER_155 = `${CURRENT}/chap_155.htm`;
/** The General Statutes as revised to January 1, 2023: the text in force before the 2023 acts. */
const CHAPTER_153_REV_2023 = 'https://www.cga.ct.gov/2023/pub/chap_153.htm';

/** Contests and tracks serve 2022 and later. */
const SERVED_FROM: IsoDate = '2022-01-01';
const FIRST_YEAR = 2022;
const LAST_YEAR = 2100;
/** P.A. 23-178, approved June 28, 2023, effective from passage: § 9-453i(a) as now in force. */
const PETITION_PLACES_FROM: IsoDate = '2023-06-28';
/** P.A. 23-5, § 9, effective July 1, 2023: § 9-373a counts from the start of early voting. */
const WRITE_IN_EARLY_VOTING_FROM: IsoDate = '2023-07-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const STATE_ELECTION = cite(
  'Conn. Gen. Stat. § 9-1(s)',
  CHAPTER_141,
  'means the election held in the state on the first Tuesday after the first Monday in November in the even-numbered years in accordance with the provisions of the Constitution of Connecticut',
);
const PRIMARY_DAY = cite(
  'Conn. Gen. Stat. § 9-423(a)',
  CHAPTER_153,
  'The primaries of all parties for nomination to an office to be voted upon at a state election shall be held on the second Tuesday in August in the year in which such state election is held.',
);
const STATE_OFFICERS = cite(
  'Conn. Gen. Stat. § 9-181',
  CHAPTER_146,
  'At the state election to be held in 1966, and quadrennially thereafter, there shall be elected a Governor, Lieutenant Governor, Secretary, Treasurer, Comptroller and Attorney General',
);
/** The first state election of the officers' four-year cycle (§ 9-181). */
const OFFICERS_FIRST_YEAR = 1966;

const PRIMARY_PETITION_DAY = cite(
  'Conn. Gen. Stat. § 9-400',
  CHAPTER_153,
  "Candidacies described in subdivision (2) of this subsection shall be filed by submitting said petition not later than four o'clock p.m. on the sixty-third day preceding the day of the primary for such office to the registrar of voters of the towns in which the respective petition pages were circulated.",
);
const STATE_PETITION_FORMS = cite(
  'Conn. Gen. Stat. § 9-404a',
  CHAPTER_153,
  'or the district office of representative in Congress shall be available from the Secretary of the State beginning on the one-hundred-fifth day preceding the day of the primary for such state and district offices.',
);
const DISTRICT_PETITION_FORMS = cite(
  'Conn. Gen. Stat. § 9-404a',
  CHAPTER_153,
  'Petition forms for candidacies for nomination by a political party to the district office of judge of probate, state senator or state representative shall be available from the Secretary of the State beginning on the seventy-seventh day preceding the day of the primary for such office.',
);
const STATE_PRIMARY_SIGNATURES = cite(
  'Conn. Gen. Stat. § 9-400(a)',
  CHAPTER_153,
  'circulated a petition and obtained the signatures of at least two per cent of the enrolled members of such party in the state',
);
const DISTRICT_PRIMARY_SIGNATURES = cite(
  'Conn. Gen. Stat. § 9-400(b)',
  CHAPTER_153,
  'circulated a petition and obtained the signatures of at least two per cent of the enrolled members of such party in the district for the district office of representative in Congress, and at least five per cent of the enrolled members of such party in the district for the district offices of state senator, state representative and judge of probate',
);

/** § 9-453i(a): the nominating petition's last day, before and after P.A. 23-178. */
const NOMINATING_PETITION_DAY_BEFORE_2023 = cite(
  'Conn. Gen. Stat. § 9-453i(a) (rev. 2023)',
  CHAPTER_153_REV_2023,
  "Each page of a nominating petition proposing a candidate for an office to be filled at a regular election shall be submitted to the appropriate town clerk or to the Secretary of the State not later than four o'clock p.m. on the ninetieth day preceding the day of the regular election.",
  SERVED_FROM,
  daysBefore(PETITION_PLACES_FROM, 1),
);
const NOMINATING_PETITION_DAY = cite(
  'Conn. Gen. Stat. § 9-453i(a)',
  CHAPTER_153,
  "Each page of a nominating petition proposing a candidate for an office to be filled at a regular election shall be submitted to the appropriate town clerk not later than four o'clock p.m. on the ninetieth day preceding the day of such regular election, or to the Secretary of the State not later than four o'clock p.m. on the ninety-seventh day preceding the day of such regular election.",
  PETITION_PLACES_FROM,
);
const NOMINATING_PETITION_PLACE = cite(
  'Conn. Gen. Stat. § 9-453i(c)',
  CHAPTER_153,
  'Each page of a nominating petition proposing a candidate at an election shall be so submitted either (1) to the town clerk of the town in which the signers reside, or (2) to the Secretary of the State',
);
/**
 * § 9-453d: the lesser of one per cent of the last vote for the office and 7,500. One per cent of
 * a statewide vote is more than 7,500 and of a district's vote less, so a state office takes the
 * fixed 7,500 and a district office the share of the last vote (P6 item 4's "the lesser of" rule).
 */
const NOMINATING_SIGNATURES = cite(
  'Conn. Gen. Stat. § 9-453d',
  CHAPTER_153,
  'Each petition shall be signed by a number of qualified electors equal to the lesser of (1) one per cent of the votes cast for the same office or offices at the last-preceding election, or the number of qualified electors prescribed by section 9-380 with regard to newly-created offices, or (2) seven thousand five hundred.',
);

/** § 9-373a: the write-in registration, before and after P.A. 23-5. */
const WRITE_IN_BEFORE_EARLY_VOTING = cite(
  'Conn. Gen. Stat. § 9-373a (rev. 2023)',
  CHAPTER_153_REV_2023,
  "The registration shall be filed with the Secretary not more than ninety days prior to the election at which the office is to be filled and not later than four o'clock p.m. on the fourteenth day preceding the election, or the registration shall be void.",
  SERVED_FROM,
  daysBefore(WRITE_IN_EARLY_VOTING_FROM, 1),
);
const WRITE_IN = cite(
  'Conn. Gen. Stat. § 9-373a',
  CHAPTER_153,
  "The registration shall be filed with the Secretary not more than ninety days prior to the election at which the office is to be filled and not later than four o'clock p.m. on the fourteenth day preceding the commencement of the period of early voting at the election, or the registration shall be void.",
  WRITE_IN_EARLY_VOTING_FROM,
);
const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

/**
 * The major parties (Conn. Gen. Stat. § 9-372(5)), whose primaries § 9-423 holds: the Secretary of
 * the State's 2026 sample primary ballots are headed "Democratic Primary August 11, 2026" and
 * "Republican Primary August 11, 2026".
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

/** § 9-423(a): the second Tuesday in August of the state election's year. */
export function ctStatePrimary(year: number): IsoDate {
  assertServed(year);
  return nthWeekdayOfMonth(year, 8, TUESDAY, 2);
}

function electedIn(schedule: string, year: number): boolean {
  if (year % 2 !== 0) {
    return false;
  }
  return schedule === CT_STATEWIDE ? (year - OFFICERS_FIRST_YEAR) % 4 === 0 : true;
}

function stateContests(schedule: string, year: number): readonly ContestOut[] {
  assertServed(year);
  if (!electedIn(schedule, year)) {
    return [];
  }
  const primary = ctStatePrimary(year);
  const general = {
    date: novemberElectionDay(year),
    kind: 'general' as const,
    party: null,
    dateCitation: schedule === CT_STATEWIDE ? STATE_OFFICERS : STATE_ELECTION,
    // § 9-173: the person receiving the greatest number of votes is declared elected.
    electsOutright: true,
  };
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    general,
  ];
}

/** The level of an office for the petition rules: a state office, a congressional district, or a General Assembly district. */
type Level = 'state' | 'congress' | 'assembly';

const STATE_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'us-senate',
]);

function levelOf(office: OfficeRef): Level | null {
  if (STATE_OFFICE_TYPES.has(office.officeTypeId)) {
    return 'state';
  }
  if (office.officeTypeId === 'us-house') {
    return 'congress';
  }
  return office.officeTypeId === 'state-senate' || office.officeTypeId === 'state-house'
    ? 'assembly'
    : null;
}

/** A last day for an act, moved off a Saturday, Sunday or legal holiday (§ 9-2). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  return computed(roll(date, 'next_business_day', holidays(yearOf(date))), citation);
}

const FOUR_PM = '16:00';

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  rest: Pick<TrackOut, 'signatures' | 'whereToFile'> &
    Partial<Omit<TrackOut, 'track' | 'closesOn'>>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(FOUR_PM, closesOn.citation),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, closesOn.citation),
    alternatives: [],
    withdrawalDeadline: null,
    ...rest,
  };
}

const REGISTRARS =
  'The registrars of voters of the towns in which the petition pages were circulated';
const SECRETARY = 'The Secretary of the State';

/** The primary petition of a candidate the convention did not endorse (§§ 9-400, 9-404a). */
function primaryPetition(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const primary = contest.date;
  const level = levelOf(office);
  const closes = lastDay(daysBefore(primary, 63), holidays, PRIMARY_PETITION_DAY);
  const opens =
    level === null
      ? null
      : level === 'assembly'
        ? computed(daysBefore(primary, 77), DISTRICT_PETITION_FORMS)
        : computed(daysBefore(primary, 105), STATE_PETITION_FORMS);
  const signatures: Computed<SignatureRule> | null =
    level === null
      ? null
      : level === 'state'
        ? computed({ kind: 'percent_of_registered', percent: 2 }, STATE_PRIMARY_SIGNATURES)
        : computed(
            { kind: 'percent_of_registered', percent: level === 'congress' ? 2 : 5 },
            DISTRICT_PRIMARY_SIGNATURES,
          );
  return track('party_primary', closes, {
    petitionOpens: opens,
    petitionDue: closes,
    signatures,
    whereToFile: computed(REGISTRARS, PRIMARY_PETITION_DAY),
  });
}

/** The nominating petition of a candidate of no party, or of a party that has no line (§§ 9-453a to 9-453u). */
function nominatingPetition(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): TrackOut {
  const citation =
    contest.date < PETITION_PLACES_FROM
      ? NOMINATING_PETITION_DAY_BEFORE_2023
      : NOMINATING_PETITION_DAY;
  const closes = lastDay(daysBefore(contest.date, 90), holidays, citation);
  const level = levelOf(office);
  const signatures: Computed<SignatureRule> | null =
    level === null
      ? null
      : level === 'state'
        ? computed({ kind: 'fixed', count: 7_500 }, NOMINATING_SIGNATURES)
        : computed(
            { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' },
            NOMINATING_SIGNATURES,
          );
  return track('independent', closes, {
    petitionOpens: contest.date >= '2027-01-01' ? nominationForms(contest.date, holidays) : null,
    petitionDue: closes,
    signatures,
    whereToFile: nominationOffices(contest.date, NOMINATING_PETITION_PLACE),
  });
}

/** The write-in registration with the Secretary (§ 9-373a), counted from early voting from 2023. */
function writeIn(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const early = contest.date >= WRITE_IN_EARLY_VOTING_FROM;
  const citation = early ? WRITE_IN : WRITE_IN_BEFORE_EARLY_VOTING;
  // Conn. Gen. Stat. § 9-163aa(a)(1)(B): early voting commences "on the fifteenth day prior to" the
  // election, notwithstanding § 9-2; the registration's last day is the fourteenth day before it.
  const last = early ? daysBefore(daysBefore(contest.date, 15), 14) : daysBefore(contest.date, 14);
  return track('write_in', lastDay(last, holidays, citation), {
    opensOn: computed(daysBefore(contest.date, 90), citation),
    signatures: computed({ kind: 'none' }, citation),
    whereToFile: computed(SECRETARY, citation),
  });
}

function partisanTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [primaryPetition(office, contest, holidays)];
  }
  if (contest.kind === 'general') {
    return [nominatingPetition(office, contest, holidays), writeIn(contest, holidays)];
  }
  return [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const REGISTRATION: Note = {
  quote:
    "Each candidate for a particular public office or the position of town committee member shall form a single candidate committee for which he shall designate a treasurer and a depository institution situated in this state as the depository for the committee's funds and shall file a committee statement containing such designations, not later than ten days after becoming a candidate",
  sourceUrl: CHAPTER_155,
  ruleCitation: 'Conn. Gen. Stat. § 9-604(a)',
};

/** § 9-400(a): a state office's two routes to the primary, the convention vote and the petition. */
const STATE_ROUTES: Note = {
  quote:
    'A candidacy for nomination by a political party to a state office may be filed by or on behalf of any person whose name appears upon the last-completed enrollment list of such party in any municipality within the state and who has either (1) received at least fifteen per cent of the votes of the convention delegates present and voting on any roll-call vote taken on the endorsement or proposed endorsement of a candidate for such state office, whether or not the party-endorsed candidate for such office received a unanimous vote on the last ballot, or (2) circulated a petition and obtained the signatures of at least two per cent of the enrolled members of such party in the state',
  sourceUrl: CHAPTER_153,
  ruleCitation: 'Conn. Gen. Stat. § 9-400(a)',
};

/** § 9-400(b): a district office's two routes. */
const DISTRICT_ROUTES: Note = {
  quote:
    'who has either (1) received at least fifteen per cent of the votes of the convention delegates present and voting on any roll-call vote taken on the endorsement or proposed endorsement of a candidate for such district office, whether or not the party-endorsed candidate for such office received a unanimous vote on the last ballot, or (2) circulated a petition and obtained the signatures of at least two per cent of the enrolled members of such party in the district for the district office of representative in Congress, and at least five per cent of the enrolled members of such party in the district for the district offices of state senator, state representative and judge of probate',
  sourceUrl: CHAPTER_153,
  ruleCitation: 'Conn. Gen. Stat. § 9-400(b)',
};

const DISTRICT_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);

/** The generic steps in the generic order, with the registration step after the declaration. */
function steps(officeTypeId: string, track: TrackKind | null): RunPlanTemplateStep[] {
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
  // A party candidate reaches the primary by the convention's vote or by the petition (§ 9-400).
  const routes =
    track === 'party_primary'
      ? DISTRICT_TYPES.has(officeTypeId)
        ? DISTRICT_ROUTES
        : STATE_ROUTES
      : null;
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], routes),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // Section 9-604 counts ten days from becoming a candidate, a day no calendar fixes: no anchor.
    step('register_committee', 'always', null, ['finance_registration'], REGISTRATION),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly (TrackKind | null)[] = ['party_primary', 'independent', 'write_in'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !CT_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: steps(officeTypeId, track),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const ELECTION_SCHEDULES: ReadonlySet<string> = new Set([CT_STATE, CT_STATEWIDE, CT_LEGISLATURE]);

export const ctStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [CT_STATE, CT_STATEWIDE, CT_LEGISLATURE, CT_PENSION_BOARD],
  trackSets: [CT_STATE_PARTISAN, CT_PENSION_BOARD_TRACKS],
  runPlanOfficeTypes: CT_RUN_PLAN_OFFICE_TYPES,
  // The board's members elect its seats "in a manner prescribed by said board" (Conn. Gen. Stat.
  // § 10-183l(a)): no public contest.
  contests: ({ office, year }) =>
    ELECTION_SCHEDULES.has(office.schedule) ? stateContests(office.schedule, year) : [],
  filingTracks: ({ office, contest }, holidays) =>
    office.trackSet === CT_STATE_PARTISAN ? partisanTracks(office, contest, holidays) : [],
  // Conn. Const. art. IV, § 4 has the officers' votes declared "before December fifteenth", and no
  // section read gives a computable day for the other offices (D-322).
  certificationDate: () => null,
  runPlan,
};
