// Tennessee's courts (D-950): the courts of Shelby County, whose judges the county's election
// commission lists on the ballot of the August county general election. Each date the part gives is
// the date the election commission's published calendar states for that election, cited to that
// calendar; a year with no published calendar read gives no contest and no track, and reads "not
// known yet" (D-380). An office elected by judicial district whose election years no source read
// gives stands on the unscheduled schedule, which gives no contest in any year.
import type { StateRulesPart } from '../../compose.ts';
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
  if (office.trackSet !== TN_COURT_SHELBY) {
    throw new RangeError(`TN courts: unknown track set ${office.trackSet}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== TN_COURT_SHELBY && office.schedule !== TN_COURT_UNSCHEDULED) {
    throw new RangeError(`TN courts: unknown schedule ${office.schedule}`);
  }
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

/**
 * The candidate of an office no party nominated at the county primary qualifies for the August
 * general election by the calendar's qualifying deadline, at noon.
 */
function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertTrackSet(office);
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
      petitionDue: null,
      fee: null,
      signatures: null,
      alternatives: [],
      whereToFile: null,
      withdrawalDeadline: {
        value: election.withdrawalDeadline,
        citation: cite(election, election.quotes.withdrawal),
      },
    },
  ];
}

export const tnCourtsPart: StateRulesPart = {
  family: 'courts',
  schedules: [TN_COURT_SHELBY, TN_COURT_UNSCHEDULED],
  trackSets: [TN_COURT_SHELBY],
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
