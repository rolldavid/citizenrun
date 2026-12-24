// Connecticut's municipal family part (D-950): the biennial municipal election of the odd years
// on the Tuesday after the first Monday of November, or on the first Monday of May where the
// legislative body has chosen it, with its primary on the fifty-sixth day before; the registrars
// of voters, elected at the state election of the even years with the August state primary; the
// primary petition of a candidate the town committee, caucus or convention did not endorse, the
// nominating petition and the write-in registration; and the run plans of the family's office
// types.
//
// A major party's town committee, caucus or convention endorses its municipal candidates
// (Conn. Gen. Stat. § 9-390(a)); every other enrolled candidate files a primary petition with the
// registrars (§§ 9-405, 9-406). The endorsement is no filing track, so the primary petition is the
// one party_primary track and the run plan's collect_signatures step quotes § 9-390(a) (08
// PIPE-rules-api; 03b section 4.14).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { ctMunicipalCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  SUNDAY,
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  weekdayOf,
} from '../../dates.ts';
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
import { nominationForms, nominationOffices } from './nomination.ts';

const STATE = 'CT';

/** A municipality on the November date: the odd-year municipal election and its primary. */
export const CT_MUNI_NOVEMBER = 'ct_muni_november';
/** A municipality whose legislative body chose the first Monday of May. */
export const CT_MUNI_MAY = 'ct_muni_may';
/** The registrars of voters: the state election of the even years and the August primary. */
export const CT_MUNI_REGISTRAR = 'ct_muni_registrar';
/** A municipal office's tracks: the primary petition, the nominating petition and the write-in. */
export const CT_MUNI_PARTISAN = 'ct_muni_partisan';
/** The registrars' tracks: the same three, on the state election's days. */
export const CT_MUNI_REGISTRAR_TRACKS = 'ct_muni_registrar';

/** The office types whose run plan this part answers. */
export const CT_MUNI_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'mayor',
  'city-council',
  'township-board',
  'city-officer',
  'township-officer',
];

const CHAPTER_146 = 'https://www.cga.ct.gov/current/pub/chap_146.htm';
const CHAPTER_153 = 'https://www.cga.ct.gov/current/pub/chap_153.htm';
const CHAPTER_155 = 'https://www.cga.ct.gov/current/pub/chap_155.htm';
/** The General Statutes as revised to January 1, 2021: § 9-164 before June Sp. Sess. P.A. 21-2. */
const CHAPTER_146_REV_2021 = 'https://www.cga.ct.gov/2021/pub/chap_146.htm';
/** The General Statutes as revised to January 1, 2023: §§ 9-373a and 9-453i before the 2023 acts. */
const CHAPTER_153_REV_2023 = 'https://www.cga.ct.gov/2023/pub/chap_153.htm';

/** Contests and tracks serve 2021 and later. */
const SERVED_FROM: IsoDate = '2021-01-01';
const FIRST_YEAR = 2021;
const LAST_YEAR = 2100;
/** June Sp. Sess. P.A. 21-2: § 9-164(a) as now in force, "On and after January 1, 2022". */
const MUNICIPAL_DATE_FROM: IsoDate = '2022-01-01';
/** P.A. 23-178, effective from passage, approved June 28, 2023: § 9-453i(a) as now in force. */
const PETITION_PLACES_FROM: IsoDate = '2023-06-28';
/** P.A. 23-5, § 9, as P.A. 23-204 changed its effective date: § 9-373a counts from early voting. */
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

const MUNICIPAL_DATE_BEFORE_2022 = cite(
  'Conn. Gen. Stat. § 9-164(a) (rev. 2021)',
  CHAPTER_146_REV_2021,
  'there shall be held in each municipality, biennially, a municipal election on the first Monday of May or the Tuesday after the first Monday of November, of the odd-numbered years, whichever date the legislative body of such municipality determines, provided, if no action is taken by the legislative body to so designate the date of such election, such election shall be held on the Tuesday after the first Monday of November of the odd-numbered years.',
  SERVED_FROM,
  daysBefore(MUNICIPAL_DATE_FROM, 1),
);
const MUNICIPAL_DATE = cite(
  'Conn. Gen. Stat. § 9-164(a)(1)(A)',
  CHAPTER_146,
  'there shall be held in each municipality, biennially, a municipal election on the Tuesday after the first Monday of November of the odd-numbered years, except that such municipal election may be held on the first Monday of May of the odd-numbered years if the legislative body of such municipality so determines by a three-fourths vote.',
  MUNICIPAL_DATE_FROM,
);
const MUNICIPAL_PRIMARY = cite(
  'Conn. Gen. Stat. § 9-423(b)',
  CHAPTER_153,
  'The primaries of all parties for nomination to an office to be voted upon at a municipal election shall be held on the fifty-sixth day preceding the day of the election.',
);
const LABOR_DAY_RULE = cite(
  'Conn. Gen. Stat. § 9-376(a)(2)',
  CHAPTER_153,
  'If the day fixed for any primary falls on the Tuesday immediately following Labor Day, the primary shall be held on the next succeeding Tuesday.',
);
const HOLIDAY_RULE = cite(
  'Conn. Gen. Stat. § 9-376(a)(1)',
  CHAPTER_153,
  'If the day fixed for any primary falls on a Sunday or a legal holiday or on a day on which the tenets of a religion forbid secular activity, the primary shall be held on the next succeeding day other than a Sunday or a legal or such religious holiday.',
);
const REGISTRARS_ELECTED = cite(
  'Conn. Gen. Stat. § 9-190a',
  CHAPTER_146,
  'the registrars of voters in each municipality which elects registrars of voters shall be elected at the state election to be held in 1964, and biennially thereafter',
);
const STATE_PRIMARY = cite(
  'Conn. Gen. Stat. § 9-423(a)',
  CHAPTER_153,
  'The primaries of all parties for nomination to an office to be voted upon at a state election shall be held on the second Tuesday in August in the year in which such state election is held.',
);

const MUNICIPAL_PETITION_DAY = cite(
  'Conn. Gen. Stat. § 9-405(a)(1)',
  CHAPTER_153,
  "Candidacies of persons other than party-endorsed candidates for nomination by a political party to a municipal office to be voted upon at a municipal election, or for election as town committee members shall be filed with the registrar, as provided in section 9-406, not later than four o'clock p.m. on the thirty-fourth day preceding the day of the primary of such party for the nomination of candidates for such office or for the election of town committee members.",
);
const STATE_ELECTION_PETITION_DAY = cite(
  'Conn. Gen. Stat. § 9-405(a)(2)',
  CHAPTER_153,
  "Candidacies of persons, other than party-endorsed candidates, for nomination by a political party to a municipal office to be voted upon at a state election shall be filed with the registrars, as provided in section 9-406, not later than four o'clock p.m. on the sixty-third day preceding the day of the primary for such office.",
);
const PRIMARY_SIGNATURES = cite(
  'Conn. Gen. Stat. § 9-406',
  CHAPTER_153,
  'a petition signed by (1) at least five per cent of the electors whose names appear upon the last-completed enrollment list of such party in such municipality or in such political subdivision, senatorial district or assembly district, or (2) such lesser number of such electors as such party by its rules prescribes',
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
/**
 * § 9-453d: the lesser of one per cent of the last vote for the office and 7,500. One per cent of
 * a municipality's vote is under 7,500 in every Connecticut municipality, so the share of the last
 * vote is written (P6 item 4's "the lesser of" rule, as the statewide family writes district offices).
 */
const NOMINATING_SIGNATURES = cite(
  'Conn. Gen. Stat. § 9-453d',
  CHAPTER_153,
  'Each petition shall be signed by a number of qualified electors equal to the lesser of (1) one per cent of the votes cast for the same office or offices at the last-preceding election, or the number of qualified electors prescribed by section 9-380 with regard to newly-created offices, or (2) seven thousand five hundred.',
);
const NOMINATING_PETITION_PLACE = cite(
  'Conn. Gen. Stat. § 9-453i(c)',
  CHAPTER_153,
  'Each page of a nominating petition proposing a candidate at an election shall be so submitted either (1) to the town clerk of the town in which the signers reside, or (2) to the Secretary of the State',
);

/** § 9-373a: the write-in registration, before and after P.A. 23-5 (in force January 1, 2024). */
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
    throw new RangeError(`${STATE}: no municipal rules for ${String(year)}`);
  }
}

/**
 * The major parties (Conn. Gen. Stat. § 9-372(5)), whose primaries § 9-423 holds, as the statewide
 * family lists them from the Secretary of the State's 2026 sample primary ballots.
 */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

function municipalDateCitation(election: IsoDate): Citation {
  return election < MUNICIPAL_DATE_FROM ? MUNICIPAL_DATE_BEFORE_2022 : MUNICIPAL_DATE;
}

/** The municipal election of an odd year on the schedule's day (§ 9-164(a)). */
function municipalElection(schedule: string, year: number): IsoDate {
  return schedule === CT_MUNI_MAY
    ? nthWeekdayOfMonth(year, 5, MONDAY, 1)
    : novemberElectionDay(year);
}

/**
 * The day of a municipal primary that the filing days count from: the fifty-sixth day before the
 * election (§ 9-423(b)), a week later when that is the Tuesday after Labor Day (§ 9-376(a)(2), the
 * Secretary of the State's 2021 calendar counting the petitions from the moved day).
 */
function municipalPrimaryBase(election: IsoDate): { date: IsoDate; citation: Citation } {
  const fixed = daysBefore(election, 56);
  const laborDay = nthWeekdayOfMonth(yearOf(fixed), 9, MONDAY, 1);
  if (weekdayOf(fixed) === TUESDAY && fixed === addDays(laborDay, 1)) {
    return { date: addDays(fixed, 7), citation: LABOR_DAY_RULE };
  }
  return { date: fixed, citation: MUNICIPAL_PRIMARY };
}

/** The day the primary is held: off a Sunday or a legal holiday to the next such day (§ 9-376(a)(1)). */
function municipalPrimaryHeld(
  election: IsoDate,
  holidays: StateHolidays,
): { date: IsoDate; citation: Citation } {
  const base = municipalPrimaryBase(election);
  let date = base.date;
  const calendar = holidays(yearOf(date));
  const closed = (d: IsoDate): boolean =>
    weekdayOf(d) === SUNDAY || calendar.holidays.some((h) => h.date === d);
  if (!closed(date)) {
    return base;
  }
  while (closed(date)) {
    date = addDays(date, 1);
  }
  return { date, citation: HOLIDAY_RULE };
}

function primaries(date: IsoDate, citation: Citation): ContestOut[] {
  return PRIMARY_PARTIES.map((party) => ({
    date,
    kind: 'primary',
    party,
    dateCitation: citation,
    electsOutright: false,
  }));
}

function municipalContests(
  schedule: string,
  year: number,
  holidays: StateHolidays,
): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 === 0) {
    return [];
  }
  const election = municipalElection(schedule, year);
  const primary = municipalPrimaryHeld(election, holidays);
  return [
    ...primaries(primary.date, primary.citation),
    {
      date: election,
      kind: 'general',
      party: null,
      dateCitation: municipalDateCitation(election),
      // § 9-173: in all municipal elections a plurality of the votes cast is sufficient to elect.
      electsOutright: true,
    },
  ];
}

function registrarContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  return [
    ...primaries(nthWeekdayOfMonth(year, 8, TUESDAY, 2), STATE_PRIMARY),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: REGISTRARS_ELECTED,
      // § 9-190: the two highest of different parties are elected (and each major party's
      // candidate), not one plurality winner; a plurality elects each seat.
      electsOutright: true,
    },
  ];
}

// --- tracks ---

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

const REGISTRARS = 'The registrars of voters of the municipality';
const SECRETARY = 'The Secretary of the State';

/** The primary petition of a candidate the party did not endorse (§§ 9-405, 9-406). */
function primaryPetition(closes: Computed<IsoDate>): TrackOut {
  return track('party_primary', closes, {
    petitionDue: closes,
    signatures: computed({ kind: 'percent_of_registered', percent: 5 }, PRIMARY_SIGNATURES),
    whereToFile: computed(REGISTRARS, closes.citation),
  });
}

/** The nominating petition of a candidate of no party, or of a party with no line (§ 9-453i). */
function nominatingPetition(election: IsoDate, holidays: StateHolidays): TrackOut {
  const citation =
    election < PETITION_PLACES_FROM ? NOMINATING_PETITION_DAY_BEFORE_2023 : NOMINATING_PETITION_DAY;
  const closes = lastDay(daysBefore(election, 90), holidays, citation);
  return track('independent', closes, {
    petitionOpens: election >= '2027-01-01' ? nominationForms(election, holidays) : null,
    petitionDue: closes,
    signatures: computed(
      { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' },
      NOMINATING_SIGNATURES,
    ),
    whereToFile: nominationOffices(election, NOMINATING_PETITION_PLACE),
  });
}

/** The write-in registration with the Secretary (§ 9-373a), counted from early voting from 2024. */
function writeIn(election: IsoDate, holidays: StateHolidays): TrackOut {
  const early = election >= WRITE_IN_EARLY_VOTING_FROM;
  const citation = early ? WRITE_IN : WRITE_IN_BEFORE_EARLY_VOTING;
  // § 9-163aa(a)(1)(B): early voting commences on the fifteenth day before the election,
  // notwithstanding § 9-2; the registration's last day is the fourteenth day before that.
  const last = early ? daysBefore(daysBefore(election, 15), 14) : daysBefore(election, 14);
  return track('write_in', lastDay(last, holidays, citation), {
    opensOn: computed(daysBefore(election, 90), citation),
    signatures: computed({ kind: 'none' }, citation),
    whereToFile: computed(SECRETARY, citation),
  });
}

function municipalTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  if (year % 2 === 0) {
    return [];
  }
  const schedule = office.schedule === CT_MUNI_MAY ? CT_MUNI_MAY : CT_MUNI_NOVEMBER;
  const election = municipalElection(schedule, year);
  if (contest.kind === 'primary') {
    const base = municipalPrimaryBase(election);
    return [primaryPetition(lastDay(daysBefore(base.date, 34), holidays, MUNICIPAL_PETITION_DAY))];
  }
  if (contest.kind === 'general') {
    return [nominatingPetition(contest.date, holidays), writeIn(contest.date, holidays)];
  }
  return [];
}

function registrarTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (contest.kind === 'primary') {
    const primary = nthWeekdayOfMonth(year, 8, TUESDAY, 2);
    return [
      primaryPetition(lastDay(daysBefore(primary, 63), holidays, STATE_ELECTION_PETITION_DAY)),
    ];
  }
  if (contest.kind === 'general') {
    return [nominatingPetition(contest.date, holidays), writeIn(contest.date, holidays)];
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

/** § 9-390(a): the endorsement by town committee, caucus or convention beside the petition. */
const ENDORSEMENT_ROUTES: Note = {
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
  // A party candidate is endorsed by the town committee, caucus or convention, or petitions (§ 9-390).
  const routes = track === 'party_primary' ? ENDORSEMENT_ROUTES : null;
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
    !CT_MUNI_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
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

const MUNICIPAL_SCHEDULES: ReadonlySet<string> = new Set([CT_MUNI_NOVEMBER, CT_MUNI_MAY]);

function contests(
  input: { readonly office: OfficeRef; readonly year: number },
  holidays: StateHolidays,
): readonly ContestOut[] {
  const { schedule } = input.office;
  if (MUNICIPAL_SCHEDULES.has(schedule)) {
    return municipalContests(schedule, input.year, holidays);
  }
  if (schedule === CT_MUNI_REGISTRAR) {
    return registrarContests(input.year);
  }
  throw new RangeError(`${STATE} municipal: unknown schedule ${schedule}`);
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { trackSet } = input.office;
  if (trackSet === CT_MUNI_PARTISAN) {
    return municipalTracks(input.office, input.contest, holidays);
  }
  if (trackSet === CT_MUNI_REGISTRAR_TRACKS) {
    return registrarTracks(input.contest, holidays);
  }
  throw new RangeError(`${STATE} municipal: unknown track set ${trackSet}`);
}

/** Connecticut's municipal family: town, city and borough offices and the registrars of voters. */
export const ctMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [CT_MUNI_NOVEMBER, CT_MUNI_MAY, CT_MUNI_REGISTRAR],
  trackSets: [CT_MUNI_PARTISAN, CT_MUNI_REGISTRAR_TRACKS],
  runPlanOfficeTypes: CT_MUNI_RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate: ({ contest }) => ctMunicipalCertification(contest),
  runPlan,
};
