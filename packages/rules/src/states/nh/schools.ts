// New Hampshire's school and education boards (D-950). School district officers are elected by the
// non-partisan official ballot (RSA 671:30). The default election day is the second Tuesday in March:
// the town election (RSA 669:1), at which a district may elect its officers (RSA 671:22, II), and the
// official ballot session of a district that adopted it (RSA 40:13, VII). Candidates file declarations of
// candidacy in the filing period of the town election, which begins on the seventh Wednesday and ends on
// the Friday of the following week before the election (RSA 671:19, 669:19), before 5 o'clock on the last
// day (RSA 652:20), moved to the next business day when that day is a weekend or state holiday
// (RSA 652:18, II). A city school district elects on the date its charter or special act sets, and the
// interstate district on the date its articles of agreement set, so no date is computed for either (D-330).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import { TUESDAY, addDays, nthWeekdayOfMonth, roll } from '../../dates.ts';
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

const STATE = 'NH';

/** The school district election on the second Tuesday in March. */
export const NH_SCHOOL_ANNUAL = 'nh_school_annual';
/** An election on the date a city charter, special act or articles of agreement set: no computed date. */
export const NH_SCHOOL_LOCAL = 'nh_school_local';
/** A declaration of candidacy filed in the filing period (RSA 671:19, 669:19). */
export const NH_SCHOOL_DECLARATION = 'nh_school_declaration';

const RSA_671 = 'https://gc.nh.gov/rsa/html/LXIII/671/671-mrg.htm';
const RSA_669 = 'https://gc.nh.gov/rsa/html/LXIII/669/669-mrg.htm';
const RSA_652 = 'https://gc.nh.gov/rsa/html/LXIII/652/652-mrg.htm';
const RSA_40_13 = 'https://gc.nh.gov/rsa/html/III/40/40-13.htm';

/** The earliest contest this part's rules are fixtured for. */
const FROM: IsoDate = '2022-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

export const TOWN_ELECTION_DAY = cite(
  'RSA 669:1, I',
  RSA_669,
  'All towns shall hold an election annually for the election of town officers on the second Tuesday in March, except those towns which have adopted an alternative date under RSA 40:14 or those towns which have adopted the provisions of RSA 31:94-a and have, by majority vote at a previous town meeting, decided to elect officers on the second Tuesday in May.',
);
export const ELECTION_AT_TOWN_ELECTION = cite(
  'RSA 671:22, II',
  RSA_671,
  'Any school district as defined in paragraph I may at any annual or special meeting under an article in the warrant for such meeting vote to elect its district officers by separate ballot at the town election in such town, and may rescind such action in like manner.',
);
export const OFFICIAL_BALLOT_SESSION = cite(
  'RSA 40:13, VII',
  RSA_40_13,
  'The second session of the annual meeting, which is the official ballot voting day as defined in RSA 652:16-g, to elect officers of the local political subdivision by official ballot, to vote on questions required by law to be inserted on said official ballot, and to vote on all warrant articles from the first session on official ballot, shall be held on the second Tuesday in March, the second Tuesday in April, or the second Tuesday in May, as applicable unless it is postponed in accordance with RSA 40:4, II(b) and RSA 669:1.',
);
export const SCHOOL_FILING = cite(
  'RSA 671:19',
  RSA_671,
  'All the provisions of RSA 669:19-669:22 relative to filing for office and withdrawal of candidacy for a non-partisan town election shall apply to school district elections except that in those statutes where there is a reference to a town or a town clerk, it shall be read to refer to a school district or a school district clerk.',
);
export const FILING_PERIOD = cite(
  'RSA 669:19',
  RSA_669,
  'The filing period shall begin on the seventh Wednesday and end on the Friday of the following week before the town election.',
);
const LAST_DAY_IN_PERSON = cite(
  'RSA 669:19',
  RSA_669,
  'All candidates who file on the last day of the filing period shall do so in person before the town clerk.',
);
export const END_OF_DAY = cite(
  'RSA 652:20',
  RSA_652,
  "Whenever the election laws require a filing with or an action by an official, such filing or action shall be performed before 5 o'clock in the afternoon of the stipulated day.",
);
export const LAST_DAY_ROLL = cite(
  'RSA 652:18, II',
  RSA_652,
  'However, when the last day for performing any act under the election laws is a Saturday, Sunday or official state holiday, the act required shall be deemed to be duly performed if it is performed on the following business day.',
);
const WITHDRAWAL = cite(
  'RSA 669:22',
  RSA_669,
  'Where a candidate had duly filed according to RSA 669:19 for a non-partisan town election or where a party nominee has been certified to the clerk as provided in RSA 669:50 for a partisan town election, no withdrawal or declination of a candidate shall be accepted by the town clerk subsequent to the last dates for filing except if the candidate dies or shall make oath that he does not qualify for the public office for which he or she is filed because of age, domicile, or incapacitating physical disability acquired subsequent to his or her filing.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The second Tuesday in March of a year: the default school district election day. */
export function schoolElectionDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 3, TUESDAY, 2);
}

/** The seventh Wednesday before a Tuesday election: 48 days before it. */
export function filingOpens(election: IsoDate): IsoDate {
  return addDays(election, -48);
}

/** The Friday of the week after the filing period opens: 39 days before the election. */
export function filingCloses(election: IsoDate): IsoDate {
  return addDays(election, -39);
}

function annualContests(year: number): readonly ContestOut[] {
  return [
    {
      date: schoolElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: OFFICIAL_BALLOT_SESSION,
      electsOutright: false,
    },
  ];
}

function isAnnualElection(contest: ContestRef): boolean {
  return contest.kind === 'general' && contest.date === schoolElectionDay(yearOf(contest.date));
}

function declarationTracks(
  contest: ContestRef,
  holidays: Parameters<StateRulesPart['filingTracks']>[1],
): readonly TrackOut[] {
  if (!isAnnualElection(contest)) {
    return [];
  }
  const opens = filingOpens(contest.date);
  const closes = filingCloses(contest.date);
  const lastDay = roll(closes, 'next_business_day', holidays(yearOf(closes)));
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, FILING_PERIOD),
      closesOn: computed(lastDay, lastDay === closes ? FILING_PERIOD : LAST_DAY_ROLL),
      closesTime: computed('17:00', END_OF_DAY),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, SCHOOL_FILING),
      signatures: computed({ kind: 'none' }, SCHOOL_FILING),
      alternatives: [],
      whereToFile: computed('the school district clerk', SCHOOL_FILING),
      withdrawalDeadline: computed(lastDay, WITHDRAWAL),
    },
  ];
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

/** The generic steps in the generic order, with a note on the steps the given sections set. */
function plan(notes: Partial<Record<RunPlanTemplateStep['id'], Citation>>): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: FROM,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => {
      const citation = notes[step.id];
      return {
        ...step,
        formKinds: [...step.formKinds],
        note: citation === undefined ? null : noteOf(citation),
      };
    }),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** A declaration of candidacy filed with the clerk in the filing period, in person on its last day. */
const DECLARATION_PLAN = plan({ file_paperwork: LAST_DAY_IN_PERSON });

const SCHOOL_BOARD = 'school-board';

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < FROM || officeTypeId !== SCHOOL_BOARD) {
    return null;
  }
  return track === 'nonpartisan' ? DECLARATION_PLAN : null;
}

export const nhSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [NH_SCHOOL_ANNUAL, NH_SCHOOL_LOCAL],
  trackSets: [NH_SCHOOL_DECLARATION, NH_SCHOOL_LOCAL],
  runPlanOfficeTypes: [SCHOOL_BOARD],
  contests: ({ office, year }) => {
    if (office.schedule === NH_SCHOOL_ANNUAL) {
      return annualContests(year);
    }
    if (office.schedule === NH_SCHOOL_LOCAL) {
      return [];
    }
    throw new RangeError(`nh schools: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet === NH_SCHOOL_DECLARATION) {
      return declarationTracks(contest, holidays);
    }
    if (office.trackSet === NH_SCHOOL_LOCAL) {
      return [];
    }
    throw new RangeError(`nh schools: unknown track set ${office.trackSet}`);
  },
  certificationDate: () => null,
  runPlan: schoolRunPlan,
};
