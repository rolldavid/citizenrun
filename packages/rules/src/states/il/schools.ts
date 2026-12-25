// Illinois's school and education boards (D-950, D-951): the filing track set of a community
// college board of trustees. Its trustees are elected at the consolidated election (110 ILCS
// 805/3-7(a)), so the office takes the base's `il_consolidated` schedule; its nominating petitions
// are filed with the secretary of the board (110 ILCS 805/3-7.10), not with the county clerk who
// takes a school district's papers, within the consolidated election window of 10 ILCS 5/10-6(2),
// which P.A. 103-600 moved 28 days earlier. Write-in declarations follow 10 ILCS 5/17-16.1; a day
// that falls on a State holiday or a weekend moves to the next business day (10 ILCS 5/1-6(a)).
import { addDays, daysBefore, roll, selectVersion } from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import type { Citation, Computed, ContestRef, IsoDate, TrackOut } from '../../types.ts';

const ILCS = 'https://ilga.gov/Documents/legislation/ilcs/documents/';
/** P.A. 102-15, the text of Section 10-6 before P.A. 103-600. */
const PA_102_15 = 'https://ilga.gov/Documents/legislation/publicacts/102/102-0015.htm';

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

/** The community college board's nominating papers, filed with the board's secretary. */
export const IL_SCHOOL_COLLEGE_NONPARTISAN = 'il_school_college_nonpartisan';

/** P.A. 103-600 (Section 10-6) took effect 1 July 2024. */
const PA_103_600_FROM = '2024-07-01';

const LOCAL_PAPERS_OLD = cite(
  '10 ILCS 5/10-6(2)',
  PA_102_15,
  '(2) not more than 113 nor less than 106 days prior to the consolidated election; or',
  '2022-01-01',
  '2024-06-30',
);
const LOCAL_PAPERS = cite(
  '10 ILCS 5/10-6',
  `${ILCS}001000050K10-6.htm`,
  '(2) not more than 141 nor less than 134 days prior to the consolidated election; or',
  PA_103_600_FROM,
);

type Window = { readonly from: number; readonly to: number; readonly citation: Citation };

const COLLEGE_WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: '2022-01-01',
    validTo: '2024-06-30',
    rule: { from: 113, to: 106, citation: LOCAL_PAPERS_OLD },
  },
  {
    validFrom: PA_103_600_FROM,
    validTo: null,
    rule: { from: 141, to: 134, citation: LOCAL_PAPERS },
  },
];

const WITH_BOARD_SECRETARY = cite(
  '110 ILCS 805/3-7.10',
  `${ILCS}011008050K3-7.10.htm`,
  'All petitions for the nomination of members of a board of trustees shall be filed with the secretary of the board within the time provided for by the general election law.',
  '2022-01-01',
);
const ARTICLE_10_CIRCULATION = cite(
  '10 ILCS 5/10-4',
  `${ILCS}001000050K10-4.htm`,
  'Except as otherwise provided in this Code, no petition sheet shall be circulated more than 90 days preceding the last day provided in Section 10-6 for the filing of such petition.',
  '2022-01-07',
);

const PETITION_CLOSING_HOUR = cite(
  '10 ILCS 5/1-4(a)',
  `${ILCS}001000050K1-4.htm`,
  'In any case in which this Act prescribes a period of time within which petitions for nomination must be filed, the office in which petitions must be filed shall remain open for the receipt of such petitions until 5:00 P.M. on the last day of the filing period.',
  '2021-06-17',
);

const WRITE_IN_ELECTION = cite(
  '10 ILCS 5/17-16.1',
  `${ILCS}001000050K17-16.1.htm`,
  'Except as otherwise provided in this Code, write-in votes shall be counted only for persons who have filed notarized declarations of intent to be write-in candidates with the proper election authority or authorities not later than 61 days prior to the election.',
  '2021-06-17',
);
const WRITE_IN_WHERE = cite(
  '10 ILCS 5/17-16.1',
  `${ILCS}001000050K17-16.1.htm`,
  'with the proper election authority or authorities',
  '2021-06-17',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** 10 ILCS 5/1-6(a): a first or last day on a State holiday or a weekend moves to the next business day. */
function businessDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  const year = yearOf(d);
  const calendar: HolidayCalendar = {
    state: 'IL',
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
  return roll(d, 'next_business_day', calendar);
}

function track(
  kind: TrackOut['track'],
  opensOn: Computed<IsoDate> | null,
  closesOn: Computed<IsoDate>,
  whereToFile: Computed<string>,
): TrackOut {
  return {
    track: kind,
    opensOn,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    // Petition-only filing; Illinois charges no statutory filing fee.
    fee: computed({ kind: 'none' }, closesOn.citation),
    signatures: null,
    alternatives: [],
    whereToFile,
    withdrawalDeadline: null,
  };
}

function collegeTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  // Trustees are elected at the consolidated election alone: no primary nominates them.
  if (contest.kind !== 'general') {
    return [];
  }
  const window = selectVersion(COLLEGE_WINDOWS, contest.date);
  const closesOn = computed(
    businessDay(daysBefore(contest.date, window.to), holidays),
    window.citation,
  );
  const nonpartisanBase: TrackOut = {
    ...track(
      'nonpartisan',
      computed(businessDay(daysBefore(contest.date, window.from), holidays), window.citation),
      closesOn,
      computed('the secretary of the board of trustees', WITH_BOARD_SECRETARY),
    ),
    closesTime: computed('17:00', PETITION_CLOSING_HOUR),
  };
  const nonpartisan: TrackOut =
    yearOf(contest.date) >= 2023
      ? {
          ...nonpartisanBase,
          petitionOpens: computed(daysBefore(closesOn.value, 90), ARTICLE_10_CIRCULATION),
          petitionDue: closesOn,
        }
      : nonpartisanBase;
  return [
    nonpartisan,
    {
      ...track(
        'write_in',
        null,
        computed(businessDay(daysBefore(contest.date, 61), holidays), WRITE_IN_ELECTION),
        computed('the election authority', WRITE_IN_WHERE),
      ),
      signatures: computed({ kind: 'none' }, WRITE_IN_ELECTION),
    },
  ];
}

const CONSOLIDATED_CANVASS = cite(
  '10 ILCS 5/22-17',
  `${ILCS}001000050K22-17.htm`,
  '(a) Except as provided in subsection (b), the canvass of votes cast at the consolidated election shall be conducted by the election authority within 21 days after the close of such elections.',
  '2016-06-30',
);

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general') {
    return null;
  }
  return computed(addDays(contest.date, 21), CONSOLIDATED_CANVASS);
}

export const ilSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [],
  trackSets: [IL_SCHOOL_COLLEGE_NONPARTISAN],
  runPlanOfficeTypes: [],
  // The part adds no schedule: its offices are elected on the base's schedules.
  contests: () => [],
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet !== IL_SCHOOL_COLLEGE_NONPARTISAN) {
      throw new RangeError(`il schools: unknown track set ${office.trackSet}`);
    }
    return collegeTracks(contest, holidays);
  },
  // Consolidated election canvass: 21 days after close of election (10 ILCS 5/22-17).
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan: () => null,
};
