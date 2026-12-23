// Connecticut's courts family part (D-950, D-951): the judges of probate, one in each probate
// district, elected at the state election every four years from 1966 (Conn. Const. art. V, § 4;
// Conn. Gen. Stat. § 45a-18(a)), with the August primary of that year (§ 9-423(a)).
//
// A district of two or more towns is a district office (§ 9-372(4)): its convention endorses, and a
// candidate it did not endorse reaches the primary by fifteen per cent of a convention roll call or
// by a primary petition filed with the registrars (§§ 9-400(b), 9-404a). A district of one town is
// a municipal office (§ 9-372(7)): its town committee endorses, and the petition goes to the
// town's registrars (§§ 9-405(a)(2), 9-406, 9-409). The petition is the one party_primary track and
// the convention or endorsement route is the run plan's collect_signatures note (08 PIPE-rules-api;
// 03b section 4.14). A candidate of no party files a nominating petition (§§ 9-453a to 9-453u) and a
// write-in candidate registers with the Secretary of the State (§ 9-373a).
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

/** The judges of probate: the state election and its August primary, every four years from 1966. */
export const CT_COURT_PROBATE = 'ct_court_probate';
/** A probate district of two or more towns: a district office's primary petition. */
export const CT_COURT_PROBATE_DISTRICT = 'ct_court_probate_district';
/** A probate district of one town: a municipal office's primary petition. */
export const CT_COURT_PROBATE_TOWN = 'ct_court_probate_town';

/** The office types whose run plan this part answers. */
export const CT_COURT_RUN_PLAN_TYPES: readonly string[] = ['trial-judge'];

const CURRENT = 'https://www.cga.ct.gov/current/pub';
const CHAPTER_153 = `${CURRENT}/chap_153.htm`;
const CHAPTER_155 = `${CURRENT}/chap_155.htm`;
/** The General Statutes as revised to January 1, 2023: the text in force before the 2023 acts. */
const CHAPTER_153_REV_2023 = 'https://www.cga.ct.gov/2023/pub/chap_153.htm';
const CONSTITUTION =
  'https://portal.ct.gov/sots/register-manual/section-i/constitution-of-the-state-of-connecticut';

/** Contests and tracks serve the 2018 election and later. */
const SERVED_FROM: IsoDate = '2018-01-01';
const FIRST_YEAR = 2018;
const LAST_YEAR = 2100;
/** The first state election of the judges' four-year cycle (Conn. Const. art. V, § 4). */
const PROBATE_FIRST_YEAR = 1966;
/** P.A. 23-178, approved June 28, 2023, effective from passage: § 9-453i(a) as now in force. */
const PETITION_PLACES_FROM: IsoDate = '2023-06-28';
/** P.A. 23-5, § 9, its effective date moved by P.A. 23-204 to January 1, 2024: § 9-373a counts from early voting. */
const WRITE_IN_EARLY_VOTING_FROM: IsoDate = '2024-01-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const PROBATE_ELECTION = cite(
  'Conn. Const. art. V, § 4',
  CONSTITUTION,
  'Judges of probate shall be elected by the electors residing in their respective districts on the Tuesday after the first Monday of November, 1966, and quadrennially thereafter, and shall hold office for four years from and after the Wednesday after the first Monday of the next succeeding January.',
);
const PRIMARY_DAY = cite(
  'Conn. Gen. Stat. § 9-423(a)',
  CHAPTER_153,
  'The primaries of all parties for nomination to an office to be voted upon at a state election shall be held on the second Tuesday in August in the year in which such state election is held.',
);

/** § 9-400(b): the district office's petition, its last day and its share of the enrolled members. */
const DISTRICT_PETITION_DAY = cite(
  'Conn. Gen. Stat. § 9-400(b)',
  CHAPTER_153,
  "Candidacies described in subdivision (2) of this subsection shall be filed by submitting said petition not later than four o'clock p.m. on the sixty-third day preceding the day of the primary for such office to the registrar of voters of the towns in which the respective petition pages were circulated.",
);
const DISTRICT_PETITION_FORMS = cite(
  'Conn. Gen. Stat. § 9-404a',
  CHAPTER_153,
  'Petition forms for candidacies for nomination by a political party to the district office of judge of probate, state senator or state representative shall be available from the Secretary of the State beginning on the seventy-seventh day preceding the day of the primary for such office.',
);
const DISTRICT_PETITION_SIGNATURES = cite(
  'Conn. Gen. Stat. § 9-400(b)',
  CHAPTER_153,
  'circulated a petition and obtained the signatures of at least two per cent of the enrolled members of such party in the district for the district office of representative in Congress, and at least five per cent of the enrolled members of such party in the district for the district offices of state senator, state representative and judge of probate',
);

/** §§ 9-405(a)(2) and 9-406: a municipal office's petition at a state election. */
const TOWN_PETITION_DAY = cite(
  'Conn. Gen. Stat. § 9-405(a)(2)',
  CHAPTER_153,
  "Candidacies of persons, other than party-endorsed candidates, for nomination by a political party to a municipal office to be voted upon at a state election shall be filed with the registrars, as provided in section 9-406, not later than four o'clock p.m. on the sixty-third day preceding the day of the primary for such office.",
);
const TOWN_PETITION_SIGNATURES = cite(
  'Conn. Gen. Stat. § 9-406',
  CHAPTER_153,
  'Any such candidacy shall be filed by filing with the registrar within the applicable time specified in section 9-405 a petition signed by (1) at least five per cent of the electors whose names appear upon the last-completed enrollment list of such party in such municipality or in such political subdivision, senatorial district or assembly district, or (2) such lesser number of such electors as such party by its rules prescribes, as the case may be.',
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
 * the vote of the largest probate district is far below 7,500, so the share of the last vote is the
 * rule (P6 item 4's "the lesser of" rule).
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
    throw new RangeError(`${STATE}: no court rules for ${String(year)}`);
  }
}

/**
 * The major parties (Conn. Gen. Stat. § 9-372(5)), whose primaries § 9-423 holds: the Secretary of
 * the State's 2026 sample primary ballots are headed "Democratic Primary" and "Republican Primary".
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

/** True in the years the judges of probate are elected: 1966 and every fourth year after it. */
export function ctProbateElectedIn(year: number): boolean {
  return year >= PROBATE_FIRST_YEAR && (year - PROBATE_FIRST_YEAR) % 4 === 0;
}

function probateContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (!ctProbateElectedIn(year)) {
    return [];
  }
  const primary = nthWeekdayOfMonth(year, 8, TUESDAY, 2);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: PROBATE_ELECTION,
      // § 9-173: "In all elections of ... judges of probate, the person having the greatest number
      // of votes shall be declared elected."
      electsOutright: true,
    },
  ];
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

const DISTRICT_REGISTRARS =
  'The registrars of voters of the towns in which the petition pages were circulated';
const TOWN_REGISTRARS = 'The registrars of voters of the town';
const SECRETARY = 'The Secretary of the State';

/** The primary petition of a district's candidate the convention did not endorse (§§ 9-400(b), 9-404a). */
function districtPetition(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const closes = lastDay(daysBefore(contest.date, 63), holidays, DISTRICT_PETITION_DAY);
  return track('party_primary', closes, {
    petitionOpens: computed(daysBefore(contest.date, 77), DISTRICT_PETITION_FORMS),
    petitionDue: closes,
    signatures: computed<SignatureRule>(
      { kind: 'percent_of_registered', percent: 5 },
      DISTRICT_PETITION_SIGNATURES,
    ),
    whereToFile: computed(DISTRICT_REGISTRARS, DISTRICT_PETITION_DAY),
  });
}

/**
 * The primary petition of a one-town district's candidate the town committee did not endorse
 * (§§ 9-405(a)(2), 9-406). The registrar issues its forms from the day after the party's
 * endorsement or the last day for it, whichever comes first (§ 9-409(a)): a day no statute fixes,
 * so `petitionOpens` is null.
 */
function townPetition(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const closes = lastDay(daysBefore(contest.date, 63), holidays, TOWN_PETITION_DAY);
  return track('party_primary', closes, {
    petitionDue: closes,
    signatures: computed<SignatureRule>(
      { kind: 'percent_of_registered', percent: 5 },
      TOWN_PETITION_SIGNATURES,
    ),
    whereToFile: computed(TOWN_REGISTRARS, TOWN_PETITION_DAY),
  });
}

/** The nominating petition of a candidate of no party, or of a party that has no line (§§ 9-453a to 9-453u). */
function nominatingPetition(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const citation =
    contest.date < PETITION_PLACES_FROM
      ? NOMINATING_PETITION_DAY_BEFORE_2023
      : NOMINATING_PETITION_DAY;
  const closes = lastDay(daysBefore(contest.date, 90), holidays, citation);
  return track('independent', closes, {
    petitionOpens: contest.date >= '2027-01-01' ? nominationForms(contest.date, holidays) : null,
    petitionDue: closes,
    signatures: computed<SignatureRule>(
      { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' },
      NOMINATING_SIGNATURES,
    ),
    whereToFile: nominationOffices(contest.date, NOMINATING_PETITION_PLACE),
  });
}

/** The write-in registration with the Secretary (§ 9-373a), counted from early voting from 2024. */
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

function probateTracks(
  trackSet: string,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  if (!ctProbateElectedIn(year)) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [
      trackSet === CT_COURT_PROBATE_DISTRICT
        ? districtPetition(contest, holidays)
        : townPetition(contest, holidays),
    ];
  }
  if (contest.kind === 'general') {
    return [nominatingPetition(contest, holidays), writeIn(contest, holidays)];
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

/** § 9-400(b): a district office's two routes to the primary, the convention vote and the petition. */
const ROUTES: Note = {
  quote:
    'who has either (1) received at least fifteen per cent of the votes of the convention delegates present and voting on any roll-call vote taken on the endorsement or proposed endorsement of a candidate for such district office, whether or not the party-endorsed candidate for such office received a unanimous vote on the last ballot, or (2) circulated a petition and obtained the signatures of at least two per cent of the enrolled members of such party in the district for the district office of representative in Congress, and at least five per cent of the enrolled members of such party in the district for the district offices of state senator, state representative and judge of probate',
  sourceUrl: CHAPTER_153,
  ruleCitation: 'Conn. Gen. Stat. § 9-400(b)',
};

/** The generic steps in the generic order, with the registration step after the declaration. */
function steps(track: TrackKind | null): RunPlanTemplateStep[] {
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
    step(
      'collect_signatures',
      'signatures',
      'petition_due',
      ['petition'],
      track === 'party_primary' ? ROUTES : null,
    ),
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
    !CT_COURT_RUN_PLAN_TYPES.includes(officeTypeId) ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: steps(track),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const TRACK_SETS: ReadonlySet<string> = new Set([CT_COURT_PROBATE_DISTRICT, CT_COURT_PROBATE_TOWN]);

function ownSchedule(office: OfficeRef): void {
  if (office.schedule !== CT_COURT_PROBATE) {
    throw new RangeError(`${STATE} courts: unknown schedule ${office.schedule}`);
  }
}

export const ctCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [CT_COURT_PROBATE],
  trackSets: [CT_COURT_PROBATE_DISTRICT, CT_COURT_PROBATE_TOWN],
  runPlanOfficeTypes: CT_COURT_RUN_PLAN_TYPES,
  contests: ({ office, year }) => {
    ownSchedule(office);
    return probateContests(year);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (!TRACK_SETS.has(office.trackSet)) {
      throw new RangeError(`${STATE} courts: unknown track set ${office.trackSet}`);
    }
    return probateTracks(office.trackSet, contest, holidays);
  },
  // No section read gives a computable day for the canvass of the judges' votes (D-322).
  certificationDate: ({ office }) => {
    ownSchedule(office);
    return null;
  },
  runPlan,
};
