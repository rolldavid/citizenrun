// Iowa's statewide family part (PIPE-rules-api; D-950, D-951): the Governor and the Lieutenant
// Governor, the Secretary of State, the Auditor of State, the Treasurer of State, the Secretary of
// Agriculture, the Attorney General, the General Assembly, the members of Congress and the
// member-elected trustees of the peace officers' retirement system. The primary and general
// election days of Iowa Code 43.7 and 39.1, the nomination papers of Iowa Code 43.11(2) with the
// signatures of 45.1 and the withdrawal day of 43.16(2)(a), the Lieutenant Governor's nomination at
// the party's state convention (43.123), the nonparty nominations of 44.4(1) and 45.4, the state
// canvass of 50.38 and the run plans. No section of the election code moves these dates off a
// weekend or a holiday.
import type { StateRulesPart } from '../../compose.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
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

const STATE = 'IA';
const CODE = 'https://www.legis.iowa.gov/docs/code/';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The offices nominated at the June primary and elected at the November general. */
export const IA_PRIMARY = 'ia_primary';
/** The Senate: the odd-numbered districts (group A) and the even-numbered (group B) by turns. */
export const IA_SENATE = 'ia_senate';
/** The Lieutenant Governor: nominated at the party's state convention, elected at the general. */
export const IA_LIEUTENANT_GOVERNOR = 'ia_lieutenant_governor';
/** The member-elected trustees of the peace officers' retirement system: the system runs the ballot. */
export const IA_PENSION_BOARD = 'ia_pension_board';

/** Party nomination papers for the primary and nonparty nominations for the general. */
export const IA_PARTISAN = 'ia_partisan';
/** A retirement system trustee files nothing with an election official. */
export const IA_PENSION_TRUSTEE = 'ia_pension_trustee';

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
// Election days (Iowa Code 43.7, 39.1).

const PRIMARY_DAY = cite(
  'Iowa Code 43.7',
  `${CODE}43.7.pdf`,
  'The primary election by all political parties shall be held at the usual voting places of the several precincts on the first Tuesday after the first Monday in June in each even-numbered year.',
  '1981-01-01',
);
const GENERAL_DAY = cite(
  'Iowa Code 39.1',
  `${CODE}39.1.pdf`,
  'The general election shall be held throughout the state on the first Tuesday after the first Monday in November of each even-numbered year.',
  '1981-01-01',
);

/** The first Tuesday after the first Monday in June (Iowa Code 43.7). */
export function iaPrimaryDay(year: number): IsoDate {
  const firstMonday = firstWeekdayAfter(`${String(year)}-05-31`, MONDAY);
  return firstWeekdayAfter(firstMonday, TUESDAY);
}

/**
 * The parties whose ballots the June primary carries, by election year, as the Secretary of
 * State's primary candidate's guides name them: the Democratic and Republican parties in 2022
 * ("Currently, there are two political parties in Iowa"), with the Libertarian Party in 2024
 * ("Currently, there are three political parties in Iowa"), and the two again from 2026.
 */
function primaryParties(year: number): readonly string[] {
  return year === 2024 ? ['democratic', 'libertarian', 'republican'] : ['democratic', 'republican'];
}

function partyPrimaries(year: number): readonly ContestOut[] {
  return primaryParties(year).map((party) => ({
    date: iaPrimaryDay(year),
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
 * The years of an office the primary nominates. The Governor, the Secretary of State, the Auditor
 * of State, the Treasurer of State, the Secretary of Agriculture and the Attorney General are
 * elected for four years at the general election of 1974 and every four years after (Iowa Code
 * 39.9): 2022, 2026, ... The House and the members of Congress every even year (the members of
 * Congress keep their own stagger, PIPE-expand step 8). An office the table does not know has no
 * cited cycle and no contest (D-923).
 */
const STATE_OFFICER_FIRST_YEAR = 2022;
const STATE_OFFICER_TYPES: ReadonlySet<string> = new Set([
  'governor',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
]);
const STATE_OFFICER_OTHER_KEYS: ReadonlySet<string> = new Set([
  'auditor-of-state',
  'secretary-of-agriculture',
]);
const EVERY_EVEN_YEAR_TYPES: ReadonlySet<string> = new Set([
  'state-house',
  'us-house',
  'us-senate',
]);

function stateOfficerYear(year: number): boolean {
  return mod(year - STATE_OFFICER_FIRST_YEAR, 4) === 0;
}

function primaryOfficeYear(office: OfficeRef, year: number): boolean {
  if (!isEven(year)) {
    return false;
  }
  if (STATE_OFFICER_TYPES.has(office.officeTypeId)) {
    return stateOfficerYear(year);
  }
  if (office.officeTypeId === 'statewide-executive-other') {
    return STATE_OFFICER_OTHER_KEYS.has(office.templateKey) && stateOfficerYear(year);
  }
  return EVERY_EVEN_YEAR_TYPES.has(office.officeTypeId);
}

/**
 * The Senate's two halves (Iowa Const. art. III, sec. 6; four-year terms, Iowa Code 39.15): the
 * odd-numbered districts were on the 2022 ballot for four-year terms ("All 25 odd-numbered senate
 * districts will be on the ballot", Secretary of State, February 25, 2022), so group A (odd) in
 * 2022, 2026, ... and group B (even) in 2024, 2028, ...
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
    case IA_PRIMARY:
      return primaryOfficeYear(office, year) ? [...partyPrimaries(year), general(year)] : [];
    case IA_SENATE:
      return senateYear(office, year) ? [...partyPrimaries(year), general(year)] : [];
    case IA_LIEUTENANT_GOVERNOR:
      // Iowa Code 43.123: the party's nominee is chosen at its state convention, so no primary
      // carries the office; it is elected with the Governor (Iowa Const. art. IV, sec. 2 and 3).
      return isEven(year) && stateOfficerYear(year) ? [general(year)] : [];
    case IA_PENSION_BOARD:
      // Iowa Code 97A.5(1)(b): the members choose their trustees by secret ballot, which the
      // system arranges; no public election and no statutory date.
      return [];
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Signatures (Iowa Code 45.1, which 43.20(1) and 45.4 apply to both kinds of nomination).

const SECTION_45_1 = `${CODE}45.1.pdf`;
const SIGNATURES_FROM: IsoDate = '2021-07-01';
const SIGNATURES_GOVERNOR = cite(
  'Iowa Code 45.1(1)',
  SECTION_45_1,
  'Nominations for candidates for president and vice president, governor and lieutenant governor, and for United States senator may be made by nomination petitions signed by not less than three thousand five hundred eligible electors, including at least one hundred eligible electors each from at least nineteen counties of the state.',
  SIGNATURES_FROM,
);
const SIGNATURES_STATEWIDE = cite(
  'Iowa Code 45.1(2)',
  SECTION_45_1,
  'Nominations for candidates for statewide offices other than those listed in subsection 1 may be made by nomination petitions signed by not less than two thousand five hundred eligible electors, including at least seventy-seven eligible electors from not less than eighteen counties of the state.',
  SIGNATURES_FROM,
);
const SIGNATURES_CONGRESS = cite(
  'Iowa Code 45.1(3)',
  SECTION_45_1,
  'Nominations for candidates for a representative in the United States house of representatives may be made by nomination petitions signed by not less than one thousand seven hundred twenty-six eligible electors who are residents of the congressional district, including at least forty-seven eligible electors each from at least one-half of the counties in the congressional district.',
  SIGNATURES_FROM,
);
const SIGNATURES_SENATE = cite(
  'Iowa Code 45.1(4)',
  SECTION_45_1,
  'Nominations for candidates for the state senate may be made by nomination petitions signed by not less than one hundred eligible electors who are residents of the senate district.',
  SIGNATURES_FROM,
);
const SIGNATURES_HOUSE = cite(
  'Iowa Code 45.1(5)',
  SECTION_45_1,
  'Nominations for candidates for the state house of representatives may be made by nomination petitions signed by not less than fifty eligible electors who are residents of the representative district.',
  SIGNATURES_FROM,
);

/** The fewest signatures by office type (the counties' spread is in the quote); null for an office 45.1 does not name. */
function signatures(office: OfficeRef): Computed<SignatureRule> | null {
  const fixed = (count: number, citation: Citation) =>
    computed<SignatureRule>({ kind: 'fixed', count }, citation);
  switch (office.officeTypeId) {
    case 'governor':
    case 'us-senate':
      return fixed(3500, SIGNATURES_GOVERNOR);
    case 'statewide-executive-other':
      if (office.templateKey === 'lieutenant-governor') {
        return fixed(3500, SIGNATURES_GOVERNOR);
      }
      return STATE_OFFICER_OTHER_KEYS.has(office.templateKey)
        ? fixed(2500, SIGNATURES_STATEWIDE)
        : null;
    case 'secretary-of-state':
    case 'state-treasurer':
    case 'attorney-general':
      return fixed(2500, SIGNATURES_STATEWIDE);
    case 'us-house':
      return fixed(1726, SIGNATURES_CONGRESS);
    case 'state-senate':
      return fixed(100, SIGNATURES_SENATE);
    case 'state-house':
      return fixed(50, SIGNATURES_HOUSE);
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Party nomination papers for the primary (Iowa Code 43.11(2), 43.16(2)(a)).

const SECTION_43_11 = `${CODE}43.11.pdf`;
const PRIMARY_PAPERS = cite(
  'Iowa Code 43.11(2)',
  SECTION_43_11,
  'For United States senator, for an elective state office, for representative in Congress, and for member of the general assembly, in the office of the state commissioner not earlier than ninety-nine days nor later than 5:00 p.m. on the eighty-first day before the day fixed for holding the primary election.',
  '1989-07-01',
);
const PRIMARY_WITHDRAWAL = cite(
  'Iowa Code 43.16(2)(a)',
  `${CODE}43.16.pdf`,
  'A person who has filed nomination petitions with the state commissioner may withdraw as a candidate not later than the seventy-sixth day before the primary election by notifying the state commissioner in writing.',
  '2021-07-01',
);

/** The Secretary of State's guides: "There are no filing fees in Iowa." */
const NO_FEE = cite(
  'Iowa Secretary of State, 2022 Primary Election Candidate’s Guide (Iowa Code 43.11)',
  'https://sos.iowa.gov/elections/pdf/candidates/2022primcandguide.pdf',
  'There are no filing fees in Iowa.',
  '2021-07-01',
);

const SECRETARY = 'the Secretary of State';
const FIVE_PM = '17:00';
// This petition evidence was checked against the 2027 Code. Preserve
// earlier output without claiming that these statutes took effect in 2027.
const PETITION_PROOF_FROM: IsoDate = '2027-01-01';

function blankTrack(kind: TrackKind, closesOn: Computed<IsoDate>): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(FIVE_PM, closesOn.citation),
    petitionOpens: null,
    // The primary petition accompanies the affidavit (§ 43.14). A chapter
    // 45 petition follows the nonparty window (§§ 45.4, 44.4). Neither
    // provision here sets the first day for circulating a petition.
    petitionDue: closesOn.value >= PETITION_PROOF_FROM ? closesOn : null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: null,
    alternatives: [],
    whereToFile: null,
    withdrawalDeadline: null,
  };
}

/**
 * Nomination papers (a petition and an affidavit of candidacy, Iowa Code 43.14) in the office of
 * the state commissioner, the Secretary of State, from the ninety-ninth day before the primary to
 * 5:00 p.m. on the eighty-first: a Monday and a Friday, since the primary is a Tuesday.
 */
function partyPrimary(office: OfficeRef, contest: ContestRef): TrackOut {
  return {
    ...blankTrack('party_primary', computed(daysBefore(contest.date, 81), PRIMARY_PAPERS)),
    opensOn: computed(daysBefore(contest.date, 99), PRIMARY_PAPERS),
    signatures: signatures(office),
    whereToFile: computed(SECRETARY, PRIMARY_PAPERS),
    withdrawalDeadline: computed(daysBefore(contest.date, 76), PRIMARY_WITHDRAWAL),
  };
}

// ---------------------------------------------------------------------------------------------
// Nonparty nominations for the general (Iowa Code 44.4(1), 45.4).

/**
 * From the 2022 general election to the 2025 amendment the Secretary of State took nonparty
 * nominations to the state commissioner from the ninety-ninth day to 5:00 p.m. on the
 * seventy-third day before the general (the 2022 and 2024 general election candidate's guides);
 * that is the window of Iowa Code 44.4(1) as it read before its 2019 amendment, quoted here.
 */
const NONPARTY_BEFORE_GENERAL = cite(
  'Iowa Code 44.4(1) (Code 2018 text, applied from the 2022 general election)',
  `${CODE}2018/44.4.pdf`,
  'Nominations made pursuant to this chapter and chapter 45 which are required to be filed in the office of the state commissioner shall be filed in that office not more than ninety-nine days nor later than 5:00 p.m. on the seventy-third day before the date of the general election to be held in November.',
  '2022-04-08',
  '2025-06-30',
);
/** 2025 Acts, chapter 123 (in force July 1, 2025, Iowa Const. art. III, sec. 26). */
const NONPARTY_BY_PRIMARY = cite(
  'Iowa Code 44.4(1)',
  `${CODE}44.4.pdf`,
  'Nominations made pursuant to this chapter and chapter 45 which are required to be filed in the office of the state commissioner shall be filed in that office not more than ninety-nine days nor later than 5:00 p.m. on the first Tuesday after the first Monday in June in each even-numbered year.',
  '2025-07-01',
);
const NONPARTY_WITHDRAWAL = cite(
  'Iowa Code 44.9(1)',
  `${CODE}44.9.pdf`,
  '1. In the office of the state commissioner, at least eighty-one days before the date of the election.',
  '2025-07-01',
);
const NONPARTY: readonly Citation[] = [NONPARTY_BEFORE_GENERAL, NONPARTY_BY_PRIMARY];

/**
 * Nonparty nominations (a nonparty organization's convention certificate or a petition, Iowa Code
 * 44.4(1) and 45.4) with the Secretary of State. Under the earlier window it runs from the
 * ninety-ninth to the seventy-third day before the general (a Monday and a Saturday); from 2025
 * from the ninety-ninth day before the primary to 5:00 p.m. on the primary day.
 */
function independent(office: OfficeRef, contest: ContestRef): TrackOut {
  const text = inForce(NONPARTY, contest.date);
  const year = yearOf(contest.date);
  const [opens, closes] =
    text === NONPARTY_BY_PRIMARY
      ? [daysBefore(iaPrimaryDay(year), 99), iaPrimaryDay(year)]
      : [daysBefore(contest.date, 99), daysBefore(contest.date, 73)];
  return {
    ...blankTrack('independent', computed(closes, text)),
    opensOn: computed(opens, text),
    signatures: signatures(office),
    whereToFile: computed(SECRETARY, text),
    withdrawalDeadline:
      text === NONPARTY_BY_PRIMARY
        ? computed(daysBefore(contest.date, 81), NONPARTY_WITHDRAWAL)
        : null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== IA_PARTISAN) {
    // IA_PENSION_TRUSTEE: the system runs its members' ballot; nothing is filed with an election
    // official.
    return [];
  }
  assertServed(yearOf(contest.date));
  switch (contest.kind) {
    case 'primary':
      return [partyPrimary(office, contest)];
    case 'general':
      // No write-in filing exists: write-in votes are counted without one (Iowa Code 43.66).
      return [independent(office, contest)];
    // No runoff is held: an inconclusive primary goes to the party's convention (Iowa Code 43.65),
    // and special elections are never generated (P8-20).
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): the board of state canvassers' canvass, not later than twenty-seven days
// after the election (Iowa Code 50.38), for the primary as for the general.

const STATE_CANVASS = cite(
  'Iowa Code 50.38',
  `${CODE}50.38.pdf`,
  'Not later than twenty-seven days after the day of the election, the secretary of state shall present to the board of state canvassers abstracts of votes cast at the election showing the number of ballots cast for each office and a summary of the results for each office, showing the votes cast in each county.',
  '1995-07-01',
);

function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  if (
    office.trackSet !== IA_PARTISAN ||
    (contest.kind !== 'general' && contest.kind !== 'primary')
  ) {
    return null;
  }
  return computed(addDays(contest.date, 27), STATE_CANVASS);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479, D-614): the seven generic steps in their order, with the
// committee's statement of organization (Iowa Code 68A.201) after the papers.

/** The office types of this family whose run plan the part answers. */
export const IA_STATEWIDE_RUN_PLAN_TYPES: readonly string[] = [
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
  'Iowa Code 39.26',
  `${CODE}39.26.pdf`,
  'Any person seeking election to an elective office under the laws of this state shall be an eligible elector at the time of any election at which the person’s name appears on the ballot.',
  '2002-07-01',
);
const PAPERS = cite(
  'Iowa Code 43.14(1)',
  `${CODE}43.14.pdf`,
  'Nomination papers shall include a petition and an affidavit of candidacy.',
  '2020-07-01',
);
const PETITION_ONLY = cite(
  'Iowa Code 45.2',
  `${CODE}45.2.pdf`,
  'The name of a candidate placed upon the ballot by any other method than by petition shall not be added by petition for the same office in the same election.',
  PETITION_PROOF_FROM,
);
const PETITION_AFFIDAVIT = cite(
  'Iowa Code 45.3',
  `${CODE}45.3.pdf`,
  'Each candidate shall complete and file a signed, notarized affidavit of candidacy. The affidavit shall be filed at the same time as the nomination petition.',
  PETITION_PROOF_FROM,
);
const COMMITTEE = cite(
  'Iowa Code 68A.201(1)(a)',
  `${CODE}68A.201.pdf`,
  'Every committee, as defined in this chapter, shall file a statement of organization within ten days from the date of its organization.',
  '2015-07-01',
);
const CONVENTION = cite(
  'Iowa Code 43.123',
  `${CODE}43.123.pdf`,
  'the nomination of a person for the office of lieutenant governor for the general election in the year 1990 and each four years thereafter shall be held at the state convention of the political party.',
  '1989-07-01',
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
 * The petition is part of the nomination papers filed by the closing day (Iowa Code 43.14(1)), so
 * collecting signatures is anchored to the closing day. The plan with no track is the Lieutenant
 * Governor's party nomination at the state convention (Iowa Code 43.123), which files no paper.
 */
function plan(convention: boolean, petition: boolean): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: petition ? PETITION_AFFIDAVIT.validFrom : RUN_PLAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], note(ELIGIBLE)),
      step('choose_ballot_line', 'partisan', null, [], convention ? note(CONVENTION) : null),
      step(
        'collect_signatures',
        'signatures',
        'closes_on',
        ['petition'],
        note(petition ? PETITION_ONLY : PAPERS),
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        note(petition ? PETITION_AFFIDAVIT : PRIMARY_PAPERS),
      ),
      step('register_committee', 'always', null, ['finance_registration'], note(COMMITTEE)),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], null),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // The affidavit is notarized (Iowa Code 43.18), but no text read states a notary's fee, a
    // required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLAN_TRACKS: ReadonlySet<TrackKind | null> = new Set<TrackKind | null>([
  'party_primary',
  'independent',
  null,
]);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < RUN_PLAN_FROM || !IA_STATEWIDE_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  if (!PLAN_TRACKS.has(track)) {
    return null;
  }
  return plan(
    track === null && officeTypeId === 'statewide-executive-other',
    track === 'independent' && on >= PETITION_AFFIDAVIT.validFrom,
  );
}

// ---------------------------------------------------------------------------------------------
// The part.

export const iaStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [IA_PRIMARY, IA_SENATE, IA_LIEUTENANT_GOVERNOR, IA_PENSION_BOARD],
  trackSets: [IA_PARTISAN, IA_PENSION_TRUSTEE],
  runPlanOfficeTypes: IA_STATEWIDE_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};
