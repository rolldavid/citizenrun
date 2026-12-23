// Tennessee's courts (D-950): the courts of Shelby County, whose judges the county's election
// commission lists on the ballot of the August county general election, and the three appellate
// courts, whose judges stand in a retention election by the voters of the state (Tenn. Const. art.
// VI, sec. 3). Each date the part gives the Shelby County courts is the date the election
// commission's published calendar states for that election, cited to that calendar; a year with no
// published calendar read gives no contest and no track, and reads "not known yet" (D-380). A
// retention question is a yes-or-no vote (O-E): no party, and no filing track the part writes.
// The appellate courts' questions stand at the August election of 2022, which the published list
// shows, and of every eighth year after: each full eight-year term begins on September 1 after the
// election (art. VII, sec. 5) and ends on the same date for every judge of a court however late
// the judge was confirmed (Tenn. Code Ann. 17-4-104), and every judge seeking a new term stands at
// the regular August election immediately preceding its end (17-4-105), so every seat of each court
// is voted on in the same year (D-923). A question of another year (a judge confirmed to a vacancy)
// arrives as a notice (D-330). An office elected by judicial district whose election years no
// source read gives stands on the unscheduled schedule, which gives no contest in any year.
import type { StateRulesPart } from '../../compose.ts';
import { THURSDAY, nthWeekdayOfMonth } from '../../dates.ts';
import type {
  Citation,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackOut,
} from '../../types.ts';

export const TN_COURT_SHELBY = 'tn_court_shelby';
/** An office whose election years no source read gives: no contest, "not known yet" (D-380). */
export const TN_COURT_UNSCHEDULED = 'tn_court_unscheduled';
/** The appellate courts' retention questions: schedule and track set (no filing track). */
export const TN_COURT_RETENTION = 'tn_court_retention';

const NOON = '12:00';

/** One August election as the Shelby County Election Commission's key dates publish it. */
type PublishedAugust = {
  readonly year: number;
  readonly electionDate: IsoDate;
  readonly petitionOpens: IsoDate;
  readonly qualifyingDeadline: IsoDate;
  readonly withdrawalDeadline: IsoDate;
  /** True when the calendar lists the Shelby County courts among the offices on the ballot. */
  readonly courtsOnTheBallot: boolean;
  readonly url: string;
  readonly title: string;
  readonly quotes: {
    readonly election: string;
    readonly petitions: string;
    readonly qualifying: string;
    readonly withdrawal: string;
  };
};

const SHELBY = 'https://www.electionsshelbytn.gov/wp-content/uploads';

export const PUBLISHED_AUGUST: readonly PublishedAugust[] = [
  {
    year: 2022,
    electionDate: '2022-08-04',
    petitionOpens: '2022-02-07',
    qualifyingDeadline: '2022-04-07',
    withdrawalDeadline: '2022-04-14',
    courtsOnTheBallot: true,
    url: `${SHELBY}/2025/09/Key-Dates-and-Offices-to-be-Elected-August-2022-Election-with-Arlington-and-Revised-Senate-Date_0.pdf`,
    title: 'Shelby County Election Commission, Key Dates and Offices to be Elected, August 4, 2022',
    quotes: {
      election:
        'County General Election and State/Federal Primary Election—Thursday, August 4, 2022 Offices on the ballot: Circuit Court Judge, Division I',
      petitions: 'First Day to Pick up Petitions Monday, February 7, 2022',
      qualifying:
        'Qualifying Deadline Thursday, April 7, 2022 12:00 Noon** for all except State Senate',
      withdrawal: 'Withdrawal Deadline Thursday, April 14, 2022',
    },
  },
  {
    year: 2024,
    electionDate: '2024-08-01',
    petitionOpens: '2024-02-05',
    qualifyingDeadline: '2024-04-04',
    withdrawalDeadline: '2024-04-11',
    courtsOnTheBallot: false,
    url: `${SHELBY}/2025/09/Key-Dates-Aug-1-2024-w-logo-rev-02.02.24.pdf`,
    title: 'Shelby County Election Commission, Key Dates, August 1, 2024',
    quotes: {
      election: 'Election Day: Thursday, August 1, 2024',
      petitions: 'First Day to Pick Up Petitions: Monday, February 5, 2024',
      qualifying: 'Qualifying Deadline: Thursday, April 4, 2024 @ 12 NOON',
      withdrawal: 'Withdrawal Deadline: Thursday, April 11, 2024 @ 12 NOON',
    },
  },
  {
    year: 2026,
    electionDate: '2026-08-06',
    petitionOpens: '2026-01-09',
    qualifyingDeadline: '2026-03-10',
    withdrawalDeadline: '2026-03-17',
    courtsOnTheBallot: false,
    url: `${SHELBY}/2026/05/Key-Dates-and-Offices-to-be-Elected-August-2026-UPDATED-5.11.26-inter.pdf`,
    title: 'Shelby County Election Commission, Key Dates and Offices to be Elected, August 6, 2026',
    quotes: {
      election: 'Election Day Thursday, August 6, 2026',
      petitions: 'First Day to Pick up Petitions Friday, January 9, 2026',
      qualifying: 'Qualifying Deadline Tuesday, March 10, 2026, 12:00 Noon',
      withdrawal: 'Withdrawal Deadline Tuesday, March 17, 2026, 12:00 Noon',
    },
  },
];

/**
 * The retention question of each appellate court on a published August ballot, by template key:
 * the line of the Shelby County Election Commission's list that names it.
 */
export const RETENTION_LINES: Readonly<Record<string, string>> = {
  'supreme-court-justice': 'Judicial Retention Questions, Supreme Court',
  'court-of-appeals-judge':
    'Judicial Retention Question, Court of Appeals, Eastern Division Judicial Retention Question, Court of Appeals, Middle Division Judicial Retention Question, Court of Appeals, Western Division',
  'court-of-criminal-appeals-judge':
    'Judicial Retention Question, Court of Criminal Appeals, Eastern Division Judicial Retention Question, Court of Criminal Appeals, Middle Division Judicial Retention Question, Court of Criminal Appeals, Western Division',
};

/** The published Augusts whose ballot lists the appellate courts' retention questions. */
export const RETENTION_YEARS: readonly number[] = [2022];

/** The first year of the appellate courts' eight-year retention cycle the part serves. */
export const RETENTION_CYCLE_FROM = 2022;
/** The appellate courts' terms: eight years (Tenn. Const. art. VI, sec. 3). */
export const RETENTION_EVERY = 8;

/** The constitution as the Knox County Criminal Court publishes it. */
const CONSTITUTION = 'https://criminalcourt.knoxcounty.org/assets/pdfs/Tennessee-Constitution.pdf';

/** The day of the August election that ends each eight-year cycle after 2022 (art. VII, sec. 5). */
const AUGUST_ELECTION_DAY: Citation = {
  citation: 'Tenn. Const. art. VII, sec. 5',
  sourceUrl: CONSTITUTION,
  quote:
    'Elections for judicial and other civil officers shall be held on the first Thursday in August, one thousand eight hundred and seventy, and forever thereafter on the first Thursday in August next preceding the expiration of their respective terms of service.',
  validFrom: '2022-01-01',
  validTo: null,
};

/** The line of the 2022 list that opens the page the retention questions are on. */
const RETENTION_PAGE = 'Thursday, August 4, 2022 Offices on the Ballot, Continued';

function cite(election: PublishedAugust, quote: string): Citation {
  return {
    citation: election.title,
    sourceUrl: election.url,
    quote,
    validFrom: `${String(election.year)}-01-01`,
    validTo: `${String(election.year)}-12-31`,
  };
}

function publishedFor(year: number): PublishedAugust | undefined {
  return PUBLISHED_AUGUST.find((election) => election.year === year);
}

function assertTrackSet(office: OfficeRef): void {
  if (office.trackSet !== TN_COURT_SHELBY && office.trackSet !== TN_COURT_RETENTION) {
    throw new RangeError(`TN courts: unknown track set ${office.trackSet}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (
    office.schedule !== TN_COURT_SHELBY &&
    office.schedule !== TN_COURT_UNSCHEDULED &&
    office.schedule !== TN_COURT_RETENTION
  ) {
    throw new RangeError(`TN courts: unknown schedule ${office.schedule}`);
  }
}

/**
 * The appellate court's retention question (O-E): on the August election of a year whose published
 * list names it, and of every eighth year after the cycle's first, on the first Thursday in August.
 */
function retentionContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const line = RETENTION_LINES[office.templateKey];
  if (
    line === undefined ||
    year < RETENTION_CYCLE_FROM ||
    (year - RETENTION_CYCLE_FROM) % RETENTION_EVERY !== 0
  ) {
    return [];
  }
  const election = publishedFor(year);
  if (election !== undefined && RETENTION_YEARS.includes(year)) {
    return [
      {
        date: election.electionDate,
        kind: 'retention',
        party: null,
        electsOutright: false,
        dateCitation: cite(election, `${RETENTION_PAGE} … ${line}`),
      },
    ];
  }
  return [
    {
      date: nthWeekdayOfMonth(year, 8, THURSDAY, 1),
      kind: 'retention',
      party: null,
      electsOutright: false,
      dateCitation: AUGUST_ELECTION_DAY,
    },
  ];
}

/**
 * The county general election of a year whose published calendar lists the courts on its ballot;
 * none for the unscheduled schedule.
 */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  if (office.schedule === TN_COURT_UNSCHEDULED) {
    return [];
  }
  if (office.schedule === TN_COURT_RETENTION) {
    return retentionContests(office, year);
  }
  const election = publishedFor(year);
  if (election === undefined || !election.courtsOnTheBallot) {
    return [];
  }
  return [
    {
      date: election.electionDate,
      kind: 'general',
      party: null,
      electsOutright: false,
      dateCitation: cite(election, election.quotes.election),
    },
  ];
}

const HAMILTON_GUIDE =
  'https://elect.hamiltontn.gov/CandidateInfo/QualificationsforElectedOfficesinTN.aspx';
const CODE_2026 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2026/TNCodeBill_Volume1_2026.pdf';
const NO_FEE: Citation = {
  citation: 'Tenn. Code Ann. § 2-5-101',
  sourceUrl: HAMILTON_GUIDE,
  quote: 'The State of Tennessee does not use filing fees.',
  validFrom: '2022-01-01',
  validTo: null,
};
const SIGNERS: Citation = {
  citation: 'Tenn. Code Ann. § 2-5-101(b)',
  sourceUrl: HAMILTON_GUIDE,
  quote: 'Requires 25 valid signatures (excluding the candidate) of eligible voters.',
  validFrom: '2022-01-01',
  validTo: null,
};
const WHERE_COUNTY: Citation = {
  citation: 'Tenn. Code Ann. § 2-5-104(a)',
  sourceUrl: CODE_2026,
  quote:
    "Each independent or primary candidate, other than those filing under § 2-5-103, and those filing under subsection (b) or subsection (c), shall file the candidate's original nominating petition with the chair or the administrator of elections of the county election commission in the county in which the candidate is a resident and shall file certified duplicates of the nominating petition with the chairs or administrators of the county election commissions in all counties wholly or partially within the area served by the office which the candidate seeks.",
  validFrom: '2022-01-01',
  validTo: null,
};
const SIGNERS_REQUIRED = 25;

/**
 * The candidate of an office no party nominated at the county primary qualifies for the August
 * general election by the calendar's qualifying deadline, at noon.
 */
function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertTrackSet(office);
  if (office.trackSet === TN_COURT_RETENTION) {
    return [];
  }
  const election = publishedFor(Number(contest.date.slice(0, 4)));
  if (
    election === undefined ||
    contest.kind !== 'general' ||
    contest.date !== election.electionDate
  ) {
    return [];
  }
  const qualifying = cite(election, election.quotes.qualifying);
  return [
    {
      track: 'independent',
      opensOn: null,
      closesOn: { value: election.qualifyingDeadline, citation: qualifying },
      closesTime: { value: NOON, citation: qualifying },
      petitionOpens: {
        value: election.petitionOpens,
        citation: cite(election, election.quotes.petitions),
      },
      petitionDue: { value: election.qualifyingDeadline, citation: qualifying },
      fee: { value: { kind: 'none' }, citation: NO_FEE },
      signatures: { value: { kind: 'fixed', count: SIGNERS_REQUIRED }, citation: SIGNERS },
      alternatives: [],
      whereToFile: { value: 'the county election commission', citation: WHERE_COUNTY },
      withdrawalDeadline: {
        value: election.withdrawalDeadline,
        citation: cite(election, election.quotes.withdrawal),
      },
    },
  ];
}

export const tnCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [TN_COURT_SHELBY, TN_COURT_UNSCHEDULED, TN_COURT_RETENTION],
  trackSets: [TN_COURT_SHELBY, TN_COURT_RETENTION],
  // No run plan of its own: the generic template serves the courts' office types.
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office }) => {
    assertSchedule(office);
    return null;
  },
  runPlan: () => null,
};
