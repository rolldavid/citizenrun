// New Hampshire's municipal family part (D-950): towns and cities. Every town elects its officers on
// the second Tuesday in March (RSA 669:1, I). A town that has adopted no official ballot system
// elects them by unofficial ballot, nominations by motion at the meeting (RSA 669:11, 669:54), so
// nothing is filed; a town on the non-partisan official ballot takes declarations of candidacy with
// the town clerk from the seventh Wednesday to the Friday of the following week before the election
// (RSA 669:19). Cities elect on the days their charters fix (RSA 44:11): Manchester a primary in
// September and a general in November of odd years, Concord a general in November of odd years with
// a run-off for Mayor on the second Saturday after it.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  SATURDAY,
  TUESDAY,
  WEDNESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  novemberElectionDay,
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

const RSA = 'https://gc.nh.gov/rsa/html';
const RSA_669_1 = `${RSA}/LXIII/669/669-1.htm`;
const RSA_669_6 = `${RSA}/LXIII/669/669-6.htm`;
const RSA_669_11 = `${RSA}/LXIII/669/669-11.htm`;
const RSA_669_13 = `${RSA}/LXIII/669/669-13.htm`;
const RSA_669_19 = `${RSA}/LXIII/669/669-19.htm`;
const RSA_669_22 = `${RSA}/LXIII/669/669-22.htm`;
const RSA_669_54 = `${RSA}/LXIII/669/669-54.htm`;
const RSA_669_60 = `${RSA}/LXIII/669/669-60.htm`;
const RSA_652_20 = `${RSA}/LXIII/652/652-20.htm`;
const RSA_40_14 = `${RSA}/III/40/40-14.htm`;
const RSA_44_11 = `${RSA}/III/44/44-11.htm`;
const MANCHESTER_WHO =
  'https://www.manchesternh.gov/Government/Mayor-and-Aldermen/Aldermen/Who-is-my-Alderman';
const CONCORD_CHARTER = 'https://www.concordnh.gov/DocumentCenter/View/103';

/**
 * The texts quoted stand as the General Court's site and the cities' own sites give them. RSA 669:1
 * was last amended in 2019 (2019, 192:7) and RSA 669:19 in 2011 (2011, 40:1); the Concord charter
 * as posted carries the amendments through 2012. Each is in force for every contest from 2020 on.
 */
const IN_FORCE: IsoDate = '2020-01-01';

/** A town's annual election, the second Tuesday in March (RSA 669:1, I). */
export const NH_MUNI_TOWN = 'nh_muni_town';
/** Manchester: the municipal primary and general of odd years (the city's charter, as it states it). */
export const NH_MUNI_MANCHESTER = 'nh_muni_manchester';
/** Concord's Councilors: the municipal election of odd years (charter § 3). */
export const NH_MUNI_CONCORD = 'nh_muni_concord';
/** Concord's Mayor: the municipal election and its run-off (charter §§ 3, 13). */
export const NH_MUNI_CONCORD_MAYOR = 'nh_muni_concord_mayor';

/** A town confirmed on the unofficial ballot: nominations from the floor (RSA 669:11, 669:54). */
export const NH_MUNI_UNOFFICIAL = 'nh_muni_unofficial';
/**
 * A town whose official-ballot vs. floor-nomination status has not yet been confirmed: shows the
 * statutory RSA 669:19 filing period with instructions to confirm with the town clerk.
 */
export const NH_MUNI_TOWN_CLERK_CHECK = 'nh_muni_town_clerk_check';
/** A town on the non-partisan official ballot: declarations of candidacy (RSA 669:19, 40:14, II). */
export const NH_MUNI_TOWN_BALLOT = 'nh_muni_town_ballot';
/** Concord: filing with the City Clerk by the fiftieth day before the election (charter § 6). */
export const NH_MUNI_CONCORD_FILING = 'nh_muni_concord_filing';
/** Manchester: its charter's filing rule is not read, so no track is given. */
export const NH_MUNI_MANCHESTER_FILING = 'nh_muni_manchester_filing';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: IN_FORCE, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const MARCH = 3;
const SEPTEMBER = 9;

const TOWN_ELECTION_DAY = cite(
  'RSA 669:1, I',
  RSA_669_1,
  'All towns shall hold an election annually for the election of town officers on the second Tuesday in March, except those towns which have adopted an alternative date under RSA 40:14 or those towns which have adopted the provisions of RSA 31:94-a and have, by majority vote at a previous town meeting, decided to elect officers on the second Tuesday in May.',
);
const MANCHESTER_DAYS = cite(
  'City of Manchester, Who is my Alderman? (City Charter)',
  MANCHESTER_WHO,
  'The municipal primary elections are held on the third Tuesday of September in each odd numbered year followed by the municipal general elections held on the Tuesday following the first Monday in November of the same year.',
);
const CONCORD_DAY = cite(
  'Concord City Charter § 3',
  CONCORD_CHARTER,
  'The election officers in each ward whose duty it is to conduct regular biennial elections shall conduct a municipal election at the expense of the City in the same manner as a regular biennial election, on the Tuesday following the first Monday in November of the odd numbered years.',
);
const CONCORD_RUNOFF = cite(
  'Concord City Charter § 13',
  CONCORD_CHARTER,
  'If no candidate for Mayor receives a majority of votes cast and counted for that office at the regular municipal election, the result shall be determined between the two (2) candidates receiving the highest number of votes, by a special run-off election to be held on the second Saturday following the regular election.',
);

/** The second Tuesday of March of `year`. */
export function secondTuesdayOfMarch(year: number): IsoDate {
  return nthWeekdayOfMonth(year, MARCH, TUESDAY, 2);
}

/** The second Saturday after a Tuesday election. */
export function secondSaturdayAfter(election: IsoDate): IsoDate {
  return addDays(firstWeekdayAfter(election, SATURDAY), 7);
}

function isOdd(year: number): boolean {
  return year % 2 === 1;
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { office, year } = input;
  switch (office.schedule) {
    case NH_MUNI_TOWN:
      // A plurality elects on the official ballot (RSA 669:13); a majority on the unofficial
      // ballot, the meeting balloting again until one is reached (RSA 669:60).
      return [
        {
          date: secondTuesdayOfMarch(year),
          kind: 'general',
          party: null,
          dateCitation: TOWN_ELECTION_DAY,
          electsOutright: true,
        },
      ];
    case NH_MUNI_MANCHESTER:
      if (!isOdd(year)) {
        return [];
      }
      return [
        {
          date: nthWeekdayOfMonth(year, SEPTEMBER, TUESDAY, 3),
          kind: 'primary',
          party: null,
          dateCitation: MANCHESTER_DAYS,
          electsOutright: false,
        },
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: MANCHESTER_DAYS,
          electsOutright: true,
        },
      ];
    case NH_MUNI_CONCORD:
      // The candidates with the highest number of votes are declared elected (charter § 7).
      return isOdd(year)
        ? [
            {
              date: novemberElectionDay(year),
              kind: 'general',
              party: null,
              dateCitation: CONCORD_DAY,
              electsOutright: true,
            },
          ]
        : [];
    case NH_MUNI_CONCORD_MAYOR: {
      if (!isOdd(year)) {
        return [];
      }
      const election = novemberElectionDay(year);
      return [
        {
          date: election,
          kind: 'general',
          party: null,
          dateCitation: CONCORD_DAY,
          electsOutright: false,
        },
        {
          date: secondSaturdayAfter(election),
          kind: 'general_runoff',
          party: null,
          dateCitation: CONCORD_RUNOFF,
          electsOutright: true,
        },
      ];
    }
    default:
      throw new RangeError(`nh municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

const BALLOT_OR_FLOOR = cite(
  'RSA 669:11',
  RSA_669_11,
  'If a town has not voted at a previous town meeting to adopt an official ballot system as provided in RSA 669:12 or 669:13, such town shall elect its officers by means of the unofficial ballot system as provided in RSA 669:54-669:60.',
);
const DECLARATION = cite(
  'RSA 669:19',
  RSA_669_19,
  'In a town which has adopted the nonpartisan ballot system as provided in RSA 669:13, all candidates shall file a declaration of candidacy with the town clerk during the filing period for town candidates.',
);
const FILING_PERIOD = cite(
  'RSA 669:19',
  RSA_669_19,
  'The filing period shall begin on the seventh Wednesday and end on the Friday of the following week before the town election.',
);
const END_OF_DAY = cite(
  'RSA 652:20',
  RSA_652_20,
  "Whenever the election laws require a filing with or an action by an official, such filing or action shall be performed before 5 o'clock in the afternoon of the stipulated day.",
);
const NO_WITHDRAWAL = cite(
  'RSA 669:22',
  RSA_669_22,
  'Where a candidate had duly filed according to RSA 669:19 for a non-partisan town election or where a party nominee has been certified to the clerk as provided in RSA 669:50 for a partisan town election, no withdrawal or declination of a candidate shall be accepted by the town clerk subsequent to the last dates for filing',
);
const CONCORD_FILING = cite(
  'Concord City Charter § 6',
  CONCORD_CHARTER,
  "The ballot shall contain the names, in random order selected by the City Clerk without party designation, of all who file with the City Clerk as candidates for the office of Mayor, Ward City Councilor or City Councilor-at-large not later than five o'clock in the afternoon of the fiftieth day before the election.",
);
const CONCORD_FEE = cite(
  'Concord City Charter § 6',
  CONCORD_CHARTER,
  'Each candidate shall pay the City Clerk a fee of five dollars ($5.00) except one on whose behalf a petition shall have been filed by at least fifty (50) qualified voters.',
);

/** The seventh Wednesday before a Tuesday election, and the Friday of the following week. */
export function townFilingPeriod(election: IsoDate): { opens: IsoDate; closes: IsoDate } {
  if (weekdayOf(election) !== TUESDAY) {
    throw new RangeError(`nh municipal: ${election} is not a Tuesday`);
  }
  const opens = daysBefore(election, 6 + 6 * 7);
  const closes = addDays(opens, 9);
  if (weekdayOf(opens) !== WEDNESDAY || weekdayOf(closes) !== FRIDAY) {
    throw new RangeError(`nh municipal: ${opens} to ${closes} is not a Wednesday to a Friday`);
  }
  return { opens, closes };
}

/** The fiftieth day before a Tuesday election: a Monday. */
export function fiftiethDayBefore(election: IsoDate): IsoDate {
  const day = daysBefore(election, 50);
  if (weekdayOf(day) !== MONDAY) {
    throw new RangeError(`nh municipal: ${day} is not a Monday`);
  }
  return day;
}

const FIVE_PM = '17:00';

function townBallotTrack(election: IsoDate): TrackOut {
  const { opens, closes } = townFilingPeriod(election);
  return {
    track: 'nonpartisan',
    opensOn: computed(opens, FILING_PERIOD),
    closesOn: computed(closes, FILING_PERIOD),
    closesTime: computed(FIVE_PM, END_OF_DAY),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, DECLARATION),
    signatures: computed({ kind: 'none' }, DECLARATION),
    alternatives: [],
    whereToFile: computed('the town clerk', DECLARATION),
    withdrawalDeadline: computed(closes, NO_WITHDRAWAL),
  };
}

function townClerkCheckTrack(election: IsoDate): TrackOut {
  const { opens, closes } = townFilingPeriod(election);
  return {
    track: 'nonpartisan',
    opensOn: computed(opens, FILING_PERIOD),
    closesOn: computed(closes, FILING_PERIOD),
    closesTime: computed(FIVE_PM, END_OF_DAY),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, DECLARATION),
    signatures: computed({ kind: 'none' }, DECLARATION),
    alternatives: [],
    whereToFile: computed(
      'ask the town clerk (official-ballot towns file under RSA 669:19; unofficial-ballot towns nominate from the floor under RSA 669:54)',
      BALLOT_OR_FLOOR,
    ),
    withdrawalDeadline: computed(closes, NO_WITHDRAWAL),
  };
}

function concordTrack(election: IsoDate): TrackOut {
  const closes = fiftiethDayBefore(election);
  return {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: computed(closes, CONCORD_FILING),
    closesTime: computed(FIVE_PM, CONCORD_FILING),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: 500 }, CONCORD_FEE),
    signatures: computed({ kind: 'none' }, CONCORD_FEE),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'fixed', count: 50 }, CONCORD_FEE),
      },
    ],
    whereToFile: computed('the City Clerk', CONCORD_FILING),
    withdrawalDeadline: null,
  };
}

function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  const { office, contest } = input;
  switch (office.trackSet) {
    case NH_MUNI_UNOFFICIAL:
      // Nominations by motion at the town meeting: nothing is filed (RSA 669:54).
      return [];
    case NH_MUNI_TOWN_CLERK_CHECK:
      return contest.kind === 'general' ? [townClerkCheckTrack(contest.date)] : [];
    case NH_MUNI_MANCHESTER_FILING:
      // The charter's filing period is not read (the codification's host refused), so no track.
      return [];
    case NH_MUNI_TOWN_BALLOT:
      return contest.kind === 'general' ? [townBallotTrack(contest.date)] : [];
    case NH_MUNI_CONCORD_FILING:
      return contest.kind === 'general' ? [concordTrack(contest.date)] : [];
    default:
      throw new RangeError(`nh municipal: unknown track set ${office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps; a town plan with notes quoting the
// town election law, and the generic plan for city offices, whose filing each charter sets.

/** The day the quoted texts are taken as in force (IN_FORCE). */
export const NH_MUNI_RUN_PLAN_FROM: IsoDate = IN_FORCE;

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const TOWN_CLERK_CHECK = cite(
  'RSA 669:11, 669:19, 669:54',
  RSA_669_19,
  'Ask the town clerk by the seventh Wednesday before the March town election (20 January 2027) whether the town uses the nonpartisan official ballot (RSA 669:19) or floor nominations at town meeting (RSA 669:54).',
);
const TOWN_NOTES: Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>> = {
  check_eligibility: note(
    cite(
      'RSA 669:6',
      RSA_669_6,
      'Unless otherwise provided by law, no person shall hold an elective town office who does not have his domicile within the town.',
    ),
  ),
  choose_ballot_line: note(TOWN_CLERK_CHECK),
  prepare_declaration: note(DECLARATION),
  file_paperwork: note(FILING_PERIOD),
  confirm_on_ballot: note(
    cite(
      'RSA 669:13',
      RSA_669_13,
      'A plurality shall elect in towns using the non-partisan ballot system.',
    ),
  ),
};

/** The office types whose run plan this part answers. */
export const NH_MUNI_TOWN_RUN_PLAN_TYPES = ['township-board', 'township-officer'] as const;
export const NH_MUNI_CITY_RUN_PLAN_TYPES = ['mayor', 'city-council', 'city-officer'] as const;

function template(
  notes: Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>>,
): RunPlanTemplate {
  return {
    state: 'NH',
    validFrom: NH_MUNI_RUN_PLAN_FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: notes[step.id] ?? null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  _track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < NH_MUNI_RUN_PLAN_FROM) {
    return null;
  }
  if ((NH_MUNI_TOWN_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return template(TOWN_NOTES);
  }
  if ((NH_MUNI_CITY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return template({});
  }
  return null;
}

/** Every source this part cites, for the family record and the tests. */
export const NH_MUNI_SOURCES = {
  RSA_669_1,
  RSA_669_11,
  RSA_669_19,
  RSA_669_54,
  RSA_669_60,
  RSA_652_20,
  RSA_40_14,
  RSA_44_11,
  MANCHESTER_WHO,
  CONCORD_CHARTER,
} as const;

/** New Hampshire's municipal family: town and city officers. */
export const nhMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [NH_MUNI_TOWN, NH_MUNI_MANCHESTER, NH_MUNI_CONCORD, NH_MUNI_CONCORD_MAYOR],
  trackSets: [
    NH_MUNI_TOWN_CLERK_CHECK,
    NH_MUNI_TOWN_BALLOT,
    NH_MUNI_CONCORD_FILING,
    NH_MUNI_MANCHESTER_FILING,
  ],
  runPlanOfficeTypes: [...NH_MUNI_TOWN_RUN_PLAN_TYPES, ...NH_MUNI_CITY_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // No section read gives a computable day by which a town or city election's result is final
  // (D-322).
  certificationDate: () => null,
  runPlan,
};
