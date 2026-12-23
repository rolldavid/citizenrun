// Missouri's statewide family part (PIPE-rules-api; D-950, D-951): the Governor, the Lieutenant
// Governor, the Secretary of State, the State Auditor, the State Treasurer, the Attorney General,
// the General Assembly, the members of Congress and the member-elected trustees of the statewide
// retirement systems. The primary and general election days of RSMo 115.121, the declaration of
// candidacy window of RSMo 115.349 with the party filing fee of RSMo 115.357 and its petition in
// lieu of the fee, the independent petition of RSMo 115.321 and 115.329, the write-in declaration of
// RSMo 115.453(4), the withdrawal day of RSMo 115.359, the state canvass of RSMo 115.511 and the run
// plans. No section of the election code moves these dates off a weekend or a holiday, and each
// falls on a fixed weekday that no Missouri holiday can take.
import { OTHER_WAIVER, waiverNotice } from './fee-waiver.ts';
import { DISTRICT_SIGNATURES, independentPlan } from './independent.ts';
import type { StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from '../../dates.ts';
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

const STATE = 'MO';
const REVISOR = 'https://revisor.mo.gov/main/OneSection.aspx?section=';
const CONSTITUTION_VII_8 =
  'https://revisor.mo.gov/main/OneSection.aspx?section=VII%20%20%20%208&bid=32001&constit=y';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The offices nominated at the August primary and elected at the November general. */
export const MO_PRIMARY = 'mo_primary';
/** The Senate: the even-numbered districts (group A) and the odd-numbered (group B) by turns. */
export const MO_SENATE = 'mo_senate';
/** The member-elected trustees of the statewide retirement systems: each board runs its own election. */
export const MO_PENSION_BOARD = 'mo_pension_board';

/** A party candidate's declaration for the primary, the independent petition, the write-in. */
export const MO_PARTISAN = 'mo_partisan';
/** A retirement system trustee files nothing with an election authority. */
export const MO_PENSION_TRUSTEE = 'mo_pension_trustee';

/** The first year the part serves: the earliest fixtured election year. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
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

/** The text in force on `date`, from a list of texts in date order. */
function inForce(texts: readonly Citation[], date: IsoDate): Citation {
  const found = texts.find((t) => t.validFrom <= date && (t.validTo === null || date <= t.validTo));
  if (found === undefined) {
    throw new RangeError(`${STATE}: no text of ${texts[0]?.citation ?? ''} serves ${date}`);
  }
  return found;
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// ---------------------------------------------------------------------------------------------
// Election days (RSMo 115.121).

const SECTION_115_121 = `${REVISOR}115.121`;
const PRIMARY_DAY = cite(
  'RSMo 115.121.2',
  SECTION_115_121,
  'The primary election day shall be the first Tuesday after the first Monday in August of even-numbered years.',
  '2014-08-28',
);
const GENERAL_DAY = cite(
  'RSMo 115.121.1',
  SECTION_115_121,
  'The general election day shall be the first Tuesday after the first Monday in November of even-numbered years.',
  '2014-08-28',
);

/** The first Tuesday after the first Monday in August (RSMo 115.121.2). */
export function moPrimaryDay(year: number): IsoDate {
  const firstMonday = firstWeekdayAfter(`${String(year)}-07-31`, MONDAY);
  return firstWeekdayAfter(firstMonday, TUESDAY);
}

/**
 * The parties whose ballots the August primary carries, by election year, as the Secretary of
 * State's official primary results print them: in 2022 the Republican, Democratic, Libertarian and
 * Constitution parties; from 2024 the three the Secretary of State lists as established ("The
 * three established parties in Missouri are: Republican, Democratic, and Libertarian.").
 */
function primaryParties(year: number): readonly string[] {
  return year === 2022
    ? ['republican', 'democratic', 'libertarian', 'constitution']
    : ['republican', 'democratic', 'libertarian'];
}

function partyPrimaries(year: number): readonly ContestOut[] {
  return primaryParties(year).map((party) => ({
    date: moPrimaryDay(year),
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: false,
  }));
}

function general(year: number): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation: GENERAL_DAY,
    electsOutright: false,
  };
}

/**
 * The years of an office the primary nominates. The Governor, the Lieutenant Governor, the
 * Secretary of State, the State Treasurer and the Attorney General are elected at the presidential
 * elections (2024 and each four years), the State Auditor for four years from 1950 (2022, 2026,
 * ...), both by Mo. Const. art. IV, sec. 17; the House and the members of Congress every even year
 * (the members of Congress keep their own stagger, PIPE-expand step 8). An office the table does
 * not know has no cited cycle and no contest (D-923).
 */
const PRESIDENTIAL_FIRST_YEAR = 2024;
const AUDITOR_FIRST_YEAR = 2022;
const PRESIDENTIAL_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
]);
const EVERY_EVEN_YEAR_TYPES: ReadonlySet<string> = new Set([
  'state-house',
  'us-house',
  'us-senate',
]);

function primaryOfficeYear(office: OfficeRef, year: number): boolean {
  if (!isEven(year)) {
    return false;
  }
  if (PRESIDENTIAL_TYPES.has(office.officeTypeId)) {
    return mod(year - PRESIDENTIAL_FIRST_YEAR, 4) === 0;
  }
  if (office.officeTypeId === 'statewide-executive-other') {
    if (office.templateKey === 'lieutenant-governor') {
      return mod(year - PRESIDENTIAL_FIRST_YEAR, 4) === 0;
    }
    if (office.templateKey === 'state-auditor') {
      return mod(year - AUDITOR_FIRST_YEAR, 4) === 0;
    }
    return false;
  }
  return EVERY_EVEN_YEAR_TYPES.has(office.officeTypeId);
}

/**
 * The Senate's two classes (Mo. Const. art. III, sec. 11): the even-numbered districts were first
 * elected in 1946 and the odd-numbered in 1948, each for four years (art. III, sec. 5), so group A
 * (even) in 2022, 2026, ... and group B (odd) in 2024, 2028, ...
 */
const SENATE_GROUP_FIRST_YEAR: ReadonlyMap<string, number> = new Map([
  ['A', 2022],
  ['B', 2024],
]);

function senateYear(office: OfficeRef, year: number): boolean {
  if (!isEven(year) || office.staggerGroup === null) {
    return false;
  }
  const first = SENATE_GROUP_FIRST_YEAR.get(office.staggerGroup);
  return first !== undefined && mod(year - first, 4) === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case MO_PRIMARY:
      return primaryOfficeYear(office, year) ? [...partyPrimaries(year), general(year)] : [];
    case MO_SENATE:
      return senateYear(office, year) ? [...partyPrimaries(year), general(year)] : [];
    case MO_PENSION_BOARD:
      // Each board arranges its own trustees' election (RSMo 104.450, 104.160, 169.020.5,
      // 50.1030.1, 56.809.1, 57.958.1): no public election and no statutory date.
      return [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// The declaration of candidacy (RSMo 115.349, 115.353, 115.357, 115.359).

/** RSMo 115.349 as enacted in 1999, in force to 27 August 2022, and as amended in 2022. */
const SECTION_115_349_1999 = `${REVISOR}115.349&bid=6105`;
const SECTION_115_349 = `${REVISOR}115.349`;
const CLOSES_QUOTE =
  "no candidate's name shall be printed on any official primary ballot unless the candidate has filed a written declaration of candidacy in the office of the appropriate election official by 5:00 p.m. on the last Tuesday in March immediately preceding the primary election.";
const OPENS_QUOTE =
  'No declaration of candidacy for nomination in a primary election shall be accepted for filing prior to 8:00 a.m. on the last Tuesday in February immediately preceding the primary election.';
const DECLARATION_CLOSES: readonly Citation[] = [
  cite('RSMo 115.349.1', SECTION_115_349_1999, CLOSES_QUOTE, '1999-08-28', '2022-08-27'),
  cite('RSMo 115.349.1', SECTION_115_349, CLOSES_QUOTE, '2022-08-28'),
];
const DECLARATION_OPENS: readonly Citation[] = [
  cite('RSMo 115.349.2', SECTION_115_349_1999, OPENS_QUOTE, '1999-08-28', '2022-08-27'),
  cite('RSMo 115.349.2', SECTION_115_349, OPENS_QUOTE, '2022-08-28'),
];

const SECRETARY = 'the Secretary of State';
const WHERE_DECLARED = cite(
  'RSMo 115.353(1)',
  `${REVISOR}115.353`,
  'For presidential elector, United States senator, representative in Congress, statewide office, circuit judge not subject to the provisions of Article V, Section 25 of the Missouri Constitution, state senator and state representative, in the office of the secretary of state;',
  '1984-08-28',
);

const SECTION_115_357 = `${REVISOR}115.357`;
const FEE = cite(
  'RSMo 115.357.1(1)',
  SECTION_115_357,
  'To the treasurer of the state central committee, five hundred dollars if he or she is a candidate for statewide office or for United States senator, three hundred dollars if he or she is a candidate for representative in Congress, circuit judge or state senator, and one hundred fifty dollars if he or she is a candidate for state representative;',
  '2020-08-28',
);
const INDIGENCE_STATEWIDE = cite(
  'RSMo 115.357.3',
  SECTION_115_357,
  'If the person filing declaration of indigence is to be a candidate for statewide office, his petition shall be signed by the number of registered voters in the state equal to at least one-half of one percent of the total number of votes cast in the state for the office at the last election in which a candidate ran for the office.',
  '2020-08-28',
);
const NO_FEE_INDEPENDENT = cite(
  'RSMo 115.357.4',
  SECTION_115_357,
  'No filing fee shall be required of any person who proposes to be an independent candidate, the candidate of a new party or a candidate for presidential elector.',
  '2020-08-28',
);

/** The office types elected by the voters of the whole state. */
const STATEWIDE_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'us-senate',
]);

/** The fee in cents by office type (RSMo 115.357.1(1)); an office the section does not name has none here. */
function feeCents(officeTypeId: string): number | null {
  if (STATEWIDE_TYPES.has(officeTypeId)) {
    return 50_000;
  }
  if (officeTypeId === 'us-house' || officeTypeId === 'state-senate') {
    return 30_000;
  }
  if (officeTypeId === 'state-house') {
    return 15_000;
  }
  return null;
}

const WITHDRAWAL = cite(
  'RSMo 115.359.1',
  `${REVISOR}115.359`,
  "Any person who has filed a declaration of candidacy for nomination and who wishes to withdraw as a candidate shall, not later than the eleventh Tuesday prior to the primary election, file a written, sworn statement of withdrawal in the office of the official who accepted such candidate's declaration of candidacy.",
  '2018-11-07',
);
const WITHDRAWAL_GENERAL = cite(
  'RSMo 115.359.1',
  `${REVISOR}115.359`,
  "Any person nominated for an office who wishes to withdraw as a candidate shall, not later than the eleventh Tuesday prior to the general election, file a written, sworn statement of withdrawal in the office of the official who accepted such candidate's declaration of candidacy.",
  '2018-11-07',
);

const FIVE_PM = '17:00';

function blankTrack(kind: TrackKind, closesOn: Computed<IsoDate>): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(FIVE_PM, closesOn.citation),
    petitionOpens: null,
    petitionDue: null,
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: null,
    withdrawalDeadline: null,
  };
}

/**
 * The declaration of candidacy from 8:00 a.m. on the last Tuesday in February to 5:00 p.m. on the
 * last Tuesday in March before the primary (RSMo 115.349), in the office of the Secretary of State
 * (RSMo 115.353(1)), with the party's filing fee or, in its place, a declaration of inability to pay
 * with a petition (RSMo 115.357.3).
 */
function partyPrimary(office: OfficeRef, contest: ContestRef): TrackOut {
  const year = yearOf(contest.date);
  const closes = computed(
    nthWeekdayOfMonth(year, 3, TUESDAY, -1),
    inForce(DECLARATION_CLOSES, contest.date),
  );
  const cents = feeCents(office.officeTypeId);
  const statewide = STATEWIDE_TYPES.has(office.officeTypeId);
  return {
    ...blankTrack('party_primary', closes),
    opensOn: computed(
      nthWeekdayOfMonth(year, 2, TUESDAY, -1),
      inForce(DECLARATION_OPENS, contest.date),
    ),
    fee: cents === null ? null : computed({ kind: 'fixed', cents }, FEE),
    signatures: computed({ kind: 'none' }, closes.citation),
    alternatives:
      cents === null
        ? []
        : [
            statewide
              ? {
                  kind: 'petition_in_lieu_of_fee',
                  signatures: computed<SignatureRule>(
                    { kind: 'percent_of_votes', percent: 0.5, base: 'last_same_office' },
                    INDIGENCE_STATEWIDE,
                  ),
                }
              : OTHER_WAIVER,
          ],
    whereToFile: computed(SECRETARY, WHERE_DECLARED),
    // The eleventh Tuesday before the primary, a Tuesday: 77 days.
    withdrawalDeadline: computed(daysBefore(contest.date, 77), WITHDRAWAL),
  };
}

// ---------------------------------------------------------------------------------------------
// The independent candidate's petition (RSMo 115.321, 115.327, 115.329).

const SECTION_115_321 = `${REVISOR}115.321`;
const INDEPENDENT_WINDOW = cite(
  'RSMo 115.329.1',
  `${REVISOR}115.329`,
  'The secretary of state or any election authority shall not accept for filing any petition for the formation of a new party or for the nomination of an independent candidate which is submitted prior to 8:00 a.m. on the day immediately following the general election next preceding the general election for which the petition is submitted or which is submitted after 5:00 p.m. on the fifteenth Monday immediately preceding the general election for which the petition is submitted.',
  '2018-11-07',
);
const INDEPENDENT_WITH_SECRETARY = cite(
  'RSMo 115.321.1',
  SECTION_115_321,
  'Any person desiring to be an independent candidate for any office to be filled by voters throughout the state, or for any congressional district, state senate district, state representative district, or circuit judge district, shall file a petition with the secretary of state.',
  '1993-08-28',
);
const STATEWIDE_SIGNATURES = cite(
  'RSMo 115.321.3',
  SECTION_115_321,
  'If an independent candidate is to be nominated for a statewide office, the petition shall be signed by at least ten thousand registered voters of the state.',
  '1993-08-28',
);

/**
 * The petition, filed with its declaration of candidacy (RSMo 115.327), from 8:00 a.m. on the day
 * after the preceding general election to 5:00 p.m. on the fifteenth Monday before the general: the
 * petition is the filing, so its due day is the closing day. The Monday before a general on the
 * first Tuesday after the first Monday in November is the first Monday preceding it; the fifteenth
 * is 14 weeks earlier, 99 days before the general.
 */
function independent(office: OfficeRef, contest: ContestRef): TrackOut {
  const year = yearOf(contest.date);
  const due = computed(daysBefore(novemberElectionDay(year), 99), INDEPENDENT_WINDOW);
  const opens = computed(addDays(novemberElectionDay(year - 2), 1), INDEPENDENT_WINDOW);
  const statewide = STATEWIDE_TYPES.has(office.officeTypeId);
  return {
    ...blankTrack('independent', due),
    opensOn: opens,
    petitionOpens: opens,
    petitionDue: due,
    fee: computed({ kind: 'none' }, NO_FEE_INDEPENDENT),
    signatures: computed(
      { kind: 'fixed', count: 10_000 },
      statewide ? STATEWIDE_SIGNATURES : DISTRICT_SIGNATURES,
    ),
    whereToFile: computed(SECRETARY, INDEPENDENT_WITH_SECRETARY),
    // The eleventh Tuesday before the general election, a Tuesday: 77 days.
    withdrawalDeadline: computed(daysBefore(novemberElectionDay(year), 77), WITHDRAWAL_GENERAL),
  };
}

// ---------------------------------------------------------------------------------------------
// The write-in declaration (RSMo 115.453(4)).

/** RSMo 115.453 as amended in 2018 (in force 7 November 2018) and as amended in 2026. */
const WRITE_IN_QUOTE =
  'except that, write-in votes shall be counted only for candidates for election to state or federal office who have filed a declaration of intent to be a write-in candidate for election to state or federal office with the secretary of state pursuant to section 115.353 prior to 5:00 p.m. on the second Friday immediately preceding the election day.';
const WRITE_IN: readonly Citation[] = [
  cite(
    'RSMo 115.453(4)',
    `${REVISOR}115.453&bid=35783`,
    WRITE_IN_QUOTE,
    '2018-11-07',
    '2026-08-27',
  ),
  cite('RSMo 115.453(4)', `${REVISOR}115.453`, WRITE_IN_QUOTE, '2026-08-28'),
];

/**
 * The declaration of intent to be a write-in candidate for election to office, with the Secretary of
 * State before 5:00 p.m. on the second Friday before the general: 11 days before a Tuesday.
 */
/** Declared write-in candidates pay no filing fee (RSMo 115.453(4)). */
export const MO_WRITE_IN_NO_FEE: Citation = {
  citation:
    'City of St. Louis Board of Election Commissioners, File to Run for Office (RSMo 115.453(4))',
  sourceUrl:
    'https://www.stlouis-mo.gov/government/departments/board-election-commissioners/candidates/how-to-file.cfm',
  quote:
    'File a Declaration of Intent to be a Write-In Candidate with the Board of Election Commissioners no later than 5:00 p.m. on the second Friday immediately preceding the election ( § 115.453(4) RSMo ) No filing fee is required',
  validFrom: '2016-01-01',
  validTo: null,
};

function writeIn(contest: ContestRef): TrackOut {
  const year = yearOf(contest.date);
  const text = inForce(WRITE_IN, contest.date);
  return {
    ...blankTrack('write_in', computed(daysBefore(novemberElectionDay(year), 11), text)),
    fee: computed({ kind: 'none' }, MO_WRITE_IN_NO_FEE),
    signatures: computed({ kind: 'none' }, text),
    whereToFile: computed(SECRETARY, text),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== MO_PARTISAN) {
    // MO_PENSION_TRUSTEE: each board sets its own nominations; nothing is filed with an election
    // authority.
    return [];
  }
  assertServed(yearOf(contest.date));
  switch (contest.kind) {
    case 'primary':
      return [partyPrimary(office, contest)];
    case 'general':
      return [independent(office, contest), writeIn(contest)];
    // No runoff is held, and special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the board of state canvassers announces the general's results not later
// than the second Tuesday in December (RSMo 115.511.2). The primary's announcement is due two weeks
// after the last abstract arrives, a day no text fixes.

const STATE_CANVASS = cite(
  'RSMo 115.511.2',
  `${REVISOR}115.511`,
  'The secretary of state shall convene the board of state canvassers to total the abstracts of each general election and the board shall, not later than the second Tuesday in December following the general election, issue a statement announcing the results of the general election for federal officers, governor, lieutenant governor, state senators and representatives, circuit judges, appellate and circuit judges subject to the provisions of Article V, Section 25 of the State Constitution, secretary of state, attorney general, state treasurer and state auditor.',
  '1997-08-28',
);

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (office.trackSet !== MO_PARTISAN || contest.kind !== 'general') {
    return null;
  }
  return computed(nthWeekdayOfMonth(yearOf(contest.date), 12, TUESDAY, 2), STATE_CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614): the seven generic steps in their order, with the
// candidate committee's statement of organization (RSMo 130.021.5) after the declaration.

/** The office types of this family whose run plan the part answers. */
export const MO_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-senate',
  'state-house',
];

/** The first day of the earliest filing period the quoted texts serve. */
const RUN_PLAN_FROM: IsoDate = '2022-01-01';

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
}

const ELIGIBLE = cite(
  'Mo. Const. art. VII, sec. 8',
  CONSTITUTION_VII_8,
  'No person shall be elected or appointed to any civil or military office in this state who is not a citizen of the United States, and who shall not have resided in this state one year next preceding his election or appointment,',
  '1945-02-27',
);
const COMMITTEE = cite(
  'RSMo 130.021.5',
  `${REVISOR}130.021`,
  'The treasurer or deputy treasurer acting on behalf of any person or organization or group of persons which is a committee by virtue of the definitions of committee in section 130.011 and any candidate who is not excluded from forming a committee in accordance with the provisions of section 130.016 shall file a statement of organization with the appropriate officer within twenty days after the person or organization becomes a committee but no later than the date for filing the first report required pursuant to the provisions of section 130.046.',
  '2025-08-28',
);
const DECLARATION_NOTE = DECLARATION_CLOSES[DECLARATION_CLOSES.length - 1] ?? PRIMARY_DAY;

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function plan(waiver: Citation | null = null): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], note(ELIGIBLE)),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(DECLARATION_NOTE)),
      step('register_committee', 'always', null, ['finance_registration'], note(COMMITTEE)),
      step('pay_filing_fee', 'fee', 'closes_on', [], waiver ? note(waiver) : null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No text read states a notary's fee, a required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLAN_TRACKS: ReadonlySet<TrackKind | null> = new Set<TrackKind | null>([
  'party_primary',
  'independent',
  'write_in',
  null,
]);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM || !MO_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  if (track === 'independent') {
    return independentPlan(
      plan(),
      STATEWIDE_TYPES.has(officeTypeId) ? STATEWIDE_SIGNATURES : DISTRICT_SIGNATURES,
    );
  }
  if (track === 'party_primary')
    return plan(waiverNotice(STATEWIDE_TYPES.has(officeTypeId) ? 'statewide' : 'other'));
  return PLAN_TRACKS.has(track) ? plan() : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const moStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [MO_PRIMARY, MO_SENATE, MO_PENSION_BOARD],
  trackSets: [MO_PARTISAN, MO_PENSION_TRUSTEE],
  runPlanOfficeTypes: MO_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};
