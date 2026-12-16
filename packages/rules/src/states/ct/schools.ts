// Connecticut's school and education family part (D-950, D-951): the boards of education the towns
// and cities elect at the regular municipal election of the odd years, with the September municipal
// primary; Hartford's elected members on its charter's own cycle; the primary petition of a candidate
// the town committee, caucus or convention did not endorse, the nominating petition of a candidate of
// no party, and the write-in registration; and the run plans of the school-board office type.
//
// A major party's town committee, caucus or convention endorses its municipal candidates (Conn. Gen.
// Stat. § 9-390); a candidate it did not endorse reaches the primary by a petition (§§ 9-405, 9-406).
// The endorsement is no filing track, so the primary petition is the one party_primary track and the
// run plan's collect_signatures step quotes the section that offers the endorsement route (08
// PIPE-rules-api; 03b section 4.14).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'CT';

/** A town's board of education: the regular municipal election of every odd year. */
export const CT_SCHOOL_MUNICIPAL = 'ct_school_municipal';
/** Hartford's four elected members: the years its charter elects them. */
export const CT_SCHOOL_HARTFORD = 'ct_school_hartford';
/** A partisan board's tracks: the primary petition, the nominating petition and the write-in. */
export const CT_SCHOOL_PARTISAN = 'ct_school_partisan';

/** The office types whose run plan this part answers. */
export const CT_SCHOOL_RUN_PLAN_OFFICE_TYPES: readonly string[] = ['school-board'];

const CURRENT = 'https://www.cga.ct.gov/current/pub';
const CHAPTER_146 = `${CURRENT}/chap_146.htm`;
const CHAPTER_153 = `${CURRENT}/chap_153.htm`;
const CHAPTER_155 = `${CURRENT}/chap_155.htm`;
/** The General Statutes as revised to January 1, 2021: § 9-164 before P.A. 21-2. */
const CHAPTER_146_REV_2021 = 'https://www.cga.ct.gov/2021/pub/chap_146.htm';
/** The General Statutes as revised to January 1, 2023: the text in force before the 2023 acts. */
const CHAPTER_153_REV_2023 = 'https://www.cga.ct.gov/2023/pub/chap_153.htm';
const HARTFORD_CHARTER =
  'https://www.hartfordct.gov/files/assets/public/v/1/town-clerk/town-clerk-documents/hartford-charter.07.elector-approval-of-charter.8-november-2022.annotated-with-footnotes-003.pdf';

/** Contests and tracks serve 2021 and later: the municipal elections of 2021, 2023 and 2025 are fixtured. */
const SERVED_FROM: IsoDate = '2021-01-01';
const FIRST_YEAR = 2021;
const LAST_YEAR = 2099;
/** P.A. 23-178, approved June 28, 2023, effective from passage: § 9-453i(a) as now in force. */
const PETITION_PLACES_FROM: IsoDate = '2023-06-28';
/** § 9-163aa(a)(1)(A): early voting at each regular election held on or after April 1, 2024. */
const EARLY_VOTING_FROM: IsoDate = '2024-04-01';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

/** The first day of § 9-164(a) as now in force. */
const MUNICIPAL_ELECTION_FROM: IsoDate = '2022-01-01';
const MUNICIPAL_ELECTION_BEFORE_2022 = cite(
  'Conn. Gen. Stat. § 9-164(a) (rev. 2021)',
  CHAPTER_146_REV_2021,
  'if no action is taken by the legislative body to so designate the date of such election, such election shall be held on the Tuesday after the first Monday of November of the odd-numbered years.',
  SERVED_FROM,
  daysBefore(MUNICIPAL_ELECTION_FROM, 1),
);
const MUNICIPAL_ELECTION = cite(
  'Conn. Gen. Stat. § 9-164(a)',
  CHAPTER_146,
  'On and after January 1, 2022, and notwithstanding any contrary provision of law, there shall be held in each municipality, biennially, a municipal election on the Tuesday after the first Monday of November of the odd-numbered years',
  MUNICIPAL_ELECTION_FROM,
);
const MUNICIPAL_PRIMARY_DAY = cite(
  'Conn. Gen. Stat. § 9-423(b)',
  CHAPTER_153,
  'The primaries of all parties for nomination to an office to be voted upon at a municipal election shall be held on the fifty-sixth day preceding the day of the election.',
);
const PRIMARY_AFTER_LABOR_DAY = cite(
  'Conn. Gen. Stat. § 9-376(a)(2)',
  CHAPTER_153,
  'If the day fixed for any primary falls on the Tuesday immediately following Labor Day, the primary shall be held on the next succeeding Tuesday.',
);

const HARTFORD_QUADRENNIAL = cite(
  'Hartford Charter ch. IX, § 1',
  HARTFORD_CHARTER,
  'Effective December 6, 2005, there shall be a Board of Education consisting of nine (9) members five (5) appointed by the Mayor and four (4) elected on the Tuesday after the first Monday in November 2005 and quadrennially thereafter.',
);
const HARTFORD_TRANSITION = cite(
  'Hartford Charter ch. III, § 4(b)(1)',
  HARTFORD_CHARTER,
  'On the Tuesday after the first Monday in November 2025 the Electors shall elect, in accordance with the provisions of the General Statutes and the applicable provisions of this Charter four (4) members of the Board of Education as set forth in Chapter IX of this Charter, for a term of two (2) years',
);
const HARTFORD_FROM_2027 = cite(
  'Hartford Charter ch. III, § 4(b)(1)',
  HARTFORD_CHARTER,
  'Monday in November 2027 and on the odd numbered years thereafter as the term of office shall fall, the Electors of the City shall elect, in accordance with the provisions of the General Statutes and the applicable provisions of this Charter, four (4) members of the Board of Education',
);
/** Hartford's cycle: 2005 and every fourth year to 2021, the two-year term elected in 2025, then 2027 and every fourth year. */
const HARTFORD_FIRST_YEAR = 2005;
const HARTFORD_TRANSITION_YEAR = 2025;
const HARTFORD_NEW_CYCLE_YEAR = 2027;

const PRIMARY_PETITION_DAY = cite(
  'Conn. Gen. Stat. § 9-405(a)(1)',
  CHAPTER_153,
  "Candidacies of persons other than party-endorsed candidates for nomination by a political party to a municipal office to be voted upon at a municipal election, or for election as town committee members shall be filed with the registrar, as provided in section 9-406, not later than four o'clock p.m. on the thirty-fourth day preceding the day of the primary of such party for the nomination of candidates for such office or for the election of town committee members.",
);
const PRIMARY_SIGNATURES = cite(
  'Conn. Gen. Stat. § 9-406',
  CHAPTER_153,
  'a petition signed by (1) at least five per cent of the electors whose names appear upon the last-completed enrollment list of such party in such municipality or in such political subdivision, senatorial district or assembly district, or (2) such lesser number of such electors as such party by its rules prescribes, as the case may be.',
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
const NOMINATING_PETITION_FORMS = cite(
  'Conn. Gen. Stat. § 9-453b',
  CHAPTER_153,
  'The Secretary of the State shall not issue any nominating petition forms for a candidate for an office to be filled at a regular election to be held in any year prior to the first business day of such year.',
);
const NOMINATING_PETITION_PLACE = cite(
  'Conn. Gen. Stat. § 9-453i(c)',
  CHAPTER_153,
  'Each page of a nominating petition proposing a candidate at an election shall be so submitted either (1) to the town clerk of the town in which the signers reside, or (2) to the Secretary of the State',
);
/**
 * § 9-453d: the lesser of one per cent of the last vote for the office and 7,500. One per cent of
 * a town's vote is always the smaller, so the rule is the share of the last vote (P6 item 4's
 * "the lesser of" rule, with the whole sentence quoted).
 */
const NOMINATING_SIGNATURES = cite(
  'Conn. Gen. Stat. § 9-453d',
  CHAPTER_153,
  'Each petition shall be signed by a number of qualified electors equal to the lesser of (1) one per cent of the votes cast for the same office or offices at the last-preceding election, or the number of qualified electors prescribed by section 9-380 with regard to newly-created offices, or (2) seven thousand five hundred.',
);

/** § 9-373a: the write-in registration, before and after early voting began. */
const WRITE_IN_BEFORE_EARLY_VOTING = cite(
  'Conn. Gen. Stat. § 9-373a (rev. 2023)',
  CHAPTER_153_REV_2023,
  "The registration shall be filed with the Secretary not more than ninety days prior to the election at which the office is to be filled and not later than four o'clock p.m. on the fourteenth day preceding the election, or the registration shall be void.",
  SERVED_FROM,
  daysBefore(EARLY_VOTING_FROM, 1),
);
const WRITE_IN = cite(
  'Conn. Gen. Stat. § 9-373a',
  CHAPTER_153,
  "The registration shall be filed with the Secretary not more than ninety days prior to the election at which the office is to be filled and not later than four o'clock p.m. on the fourteenth day preceding the commencement of the period of early voting at the election, or the registration shall be void.",
  EARLY_VOTING_FROM,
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

/**
 * The major parties (Conn. Gen. Stat. § 9-372(5)), whose municipal primaries § 9-423(b) holds, as
 * the statewide family names them.
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

/**
 * § 9-423(b): the fifty-sixth day before the municipal election, moved a week when it is the
 * Tuesday right after Labor Day (§ 9-376(a)(2)). The day is a Tuesday, so § 9-376(a)(1) (a Sunday
 * or a legal holiday) never moves it.
 */
export function ctMunicipalPrimary(year: number): Computed<IsoDate> {
  assertServed(year);
  const fixed = daysBefore(novemberElectionDay(year), 56);
  const laborDay = nthWeekdayOfMonth(year, 9, MONDAY, 1);
  return fixed === addDays(laborDay, 1)
    ? computed(addDays(fixed, 7), PRIMARY_AFTER_LABOR_DAY)
    : computed(fixed, MUNICIPAL_PRIMARY_DAY);
}

/** The year's election citation for a schedule, or null when the schedule elects nobody that year. */
function electionCitation(schedule: string, year: number): Citation | null {
  if (year % 2 === 0) {
    return null;
  }
  if (schedule === CT_SCHOOL_MUNICIPAL) {
    // § 9-206(a): at each biennial municipal election part of the board is elected.
    return year >= 2022 ? MUNICIPAL_ELECTION : MUNICIPAL_ELECTION_BEFORE_2022;
  }
  if (schedule === CT_SCHOOL_HARTFORD) {
    if (year === HARTFORD_TRANSITION_YEAR) {
      return HARTFORD_TRANSITION;
    }
    if (year >= HARTFORD_NEW_CYCLE_YEAR) {
      return (year - HARTFORD_NEW_CYCLE_YEAR) % 4 === 0 ? HARTFORD_FROM_2027 : null;
    }
    return (year - HARTFORD_FIRST_YEAR) % 4 === 0 ? HARTFORD_QUADRENNIAL : null;
  }
  return null;
}

function contests(schedule: string, year: number): readonly ContestOut[] {
  assertServed(year);
  const citation = electionCitation(schedule, year);
  if (citation === null) {
    return [];
  }
  const primary = ctMunicipalPrimary(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary.value,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: citation,
      // The members are chosen at the election itself, the highest vote-getters within the
      // minority-representation limit of § 9-204; no later round exists.
      electsOutright: true,
    },
  ];
}

/** A last day for an act, moved off a Saturday, Sunday or legal holiday (Conn. Gen. Stat. § 9-2). */
function lastDay(date: IsoDate, holidays: StateHolidays, citation: Citation): Computed<IsoDate> {
  return computed(roll(date, 'next_business_day', holidays(yearOf(date))), citation);
}

const FOUR_PM = '16:00';

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  rest: Partial<Omit<TrackOut, 'track' | 'closesOn'>>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(FOUR_PM, closesOn.citation),
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: null,
    withdrawalDeadline: null,
    ...rest,
  };
}

const REGISTRAR = 'The registrar of voters of the party in the town';
const PETITION_PLACES =
  'The town clerk of the town in which the signers reside, or the Secretary of the State';
const SECRETARY = 'The Secretary of the State';

/**
 * The primary petition of a candidate the party did not endorse (§§ 9-405, 9-406). Its forms are
 * available from the day after the endorsement or after the last day for it, whichever comes first
 * (§ 9-409(a)): a day no statute fixes, so petitionOpens is null.
 */
function primaryPetition(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const closes = lastDay(daysBefore(contest.date, 34), holidays, PRIMARY_PETITION_DAY);
  return track('party_primary', closes, {
    petitionDue: closes,
    signatures: computed({ kind: 'percent_of_registered', percent: 5 }, PRIMARY_SIGNATURES),
    whereToFile: computed(REGISTRAR, PRIMARY_PETITION_DAY),
  });
}

/** The nominating petition of a candidate of no party, or of a party with no line (§§ 9-453a to 9-453u). */
function nominatingPetition(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const citation =
    contest.date < PETITION_PLACES_FROM
      ? NOMINATING_PETITION_DAY_BEFORE_2023
      : NOMINATING_PETITION_DAY;
  const closes = lastDay(daysBefore(contest.date, 90), holidays, citation);
  // § 9-453b: the forms are issued from the first business day of the election's year.
  const firstBusinessDay = roll(`${String(year)}-01-01`, 'next_business_day', holidays(year));
  return track('independent', closes, {
    petitionOpens: computed(firstBusinessDay, NOMINATING_PETITION_FORMS),
    petitionDue: closes,
    signatures: computed(
      { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' },
      NOMINATING_SIGNATURES,
    ),
    whereToFile: computed(PETITION_PLACES, NOMINATING_PETITION_PLACE),
  });
}

/** The write-in registration with the Secretary (§ 9-373a), counted from early voting from April 2024. */
function writeIn(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const early = contest.date >= EARLY_VOTING_FROM;
  const citation = early ? WRITE_IN : WRITE_IN_BEFORE_EARLY_VOTING;
  // Conn. Gen. Stat. § 9-163aa(a)(1)(B): early voting commences "on the fifteenth day prior to"
  // the election, notwithstanding § 9-2; the registration's last day is the fourteenth day before it.
  const last = early ? daysBefore(daysBefore(contest.date, 15), 14) : daysBefore(contest.date, 14);
  return track('write_in', lastDay(last, holidays, citation), {
    opensOn: computed(daysBefore(contest.date, 90), citation),
    whereToFile: computed(SECRETARY, citation),
  });
}

function partisanTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  if (year % 2 === 0) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [primaryPetition(contest, holidays)];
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

/** § 9-390(a): the party's endorsement by caucus, convention or town committee, beside the petition. */
const ENDORSEMENT_ROUTE: Note = {
  quote:
    'party-endorsed candidates of any party in any municipality for municipal office shall be selected, in accordance with the rules of such party, by: (1) The enrolled members of such party in such municipality in caucus, (2) delegates to a convention chosen in accordance with such rules by such enrolled members, or (3) the town committee of such party.',
  sourceUrl: CHAPTER_153,
  ruleCitation: 'Conn. Gen. Stat. § 9-390(a)',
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
      track === 'party_primary' ? ENDORSEMENT_ROUTE : null,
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
    !CT_SCHOOL_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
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

const SCHEDULES: ReadonlySet<string> = new Set([CT_SCHOOL_MUNICIPAL, CT_SCHOOL_HARTFORD]);

export const ctSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [CT_SCHOOL_MUNICIPAL, CT_SCHOOL_HARTFORD],
  trackSets: [CT_SCHOOL_PARTISAN],
  runPlanOfficeTypes: CT_SCHOOL_RUN_PLAN_OFFICE_TYPES,
  contests: ({ office, year }) =>
    SCHEDULES.has(office.schedule) ? contests(office.schedule, year) : [],
  filingTracks: ({ office, contest }, holidays) =>
    office.trackSet === CT_SCHOOL_PARTISAN ? partisanTracks(contest, holidays) : [],
  // No section read gives a computable day on which a municipal election's result is certified (D-322).
  certificationDate: () => null,
  runPlan,
};
