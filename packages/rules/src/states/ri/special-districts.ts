// Rhode Island's special-districts family (D-950, D-951). Most fire, water and utility districts
// are incorporated by their own General Assembly acts; four fire districts with read charters or
// official election notices are modeled by name here (Western Coventry, Richmond-Carolina,
// Portsmouth Water and Fire, and Charlestown). Appointed and non-voter boards carry `elected:
// false`, and remaining special districts take PIPE-expand step 3's placeholder office.
import type { StateRulesPart } from '../../compose.ts';
import { MONDAY, WEDNESDAY, daysBefore, nthWeekdayOfMonth } from '../../dates.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  TrackOut,
} from '../../types.ts';

export const RI_DISTRICT_WESTERN_COVENTRY = 'ri_district_western_coventry';
export const RI_DISTRICT_RICHMOND_CAROLINA = 'ri_district_richmond_carolina';
export const RI_DISTRICT_PORTSMOUTH_WATER_FIRE = 'ri_district_portsmouth_water_fire';
export const RI_DISTRICT_CHARLESTOWN_FIRE = 'ri_district_charlestown_fire';

const WCFD_URL = 'https://www.wcfd.net/';
const RCFD_CHARTER_URL = 'https://webserver.rilegislature.gov/BillText18/HouseText18/H7281.pdf';
const PWFD_CHARTER_URL = 'https://portsmouthwater.org/about/pwfd-charter/';

const IN_FORCE: IsoDate = '2018-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: IN_FORCE, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const WCFD_ELECTION = cite(
  'Western Coventry Fire District, Official District Notice (Nov. 15, 2026)',
  WCFD_URL,
  'Western Coventry Fire District will accept Letters of Intent from December 1 through December 31, 2026, for one Board of Directors position with a three-year term. The election will be held at the Annual District Meeting on April 5, 2027.',
);

const RCFD_MEETING = cite(
  'Richmond-Carolina Fire District Charter (2018 H 7281), § 1(III)(A)',
  RCFD_CHARTER_URL,
  'The annual meeting shall be held on the first Monday of June each year at 8:00 p.m., at a location to be specified in the call of the meeting.',
);

const RCFD_FILING = cite(
  'Richmond-Carolina Fire District Charter (2018 H 7281), § 1(V)(A)(1)',
  RCFD_CHARTER_URL,
  'All candidates for elected office must submit their names and the particular office which they are seeking, in writing, to the clerk by 4:30 p.m., thirty (30) days prior to the annual meeting.',
);

const PWFD_ELECTION = cite(
  'Portsmouth Water and Fire District Charter, § 3',
  PWFD_CHARTER_URL,
  'An election of officers shall be held in the district on the second Wednesday in June in every year, beginning in 1966 at such place within the district as may be determined by the administrative board.',
);

const PWFD_FILING = cite(
  'Portsmouth Water and Fire District Charter, § 3',
  PWFD_CHARTER_URL,
  'For a person to become a candidate at an election hereunder, he must secure the signatures of at least 25 registered voters in the district. The petition must be filed in the office of the clerk of the district not later than 4:00 P.M. on the thirtieth day prior to the election',
);

const SCHEDULES = [
  RI_DISTRICT_WESTERN_COVENTRY,
  RI_DISTRICT_RICHMOND_CAROLINA,
  RI_DISTRICT_PORTSMOUTH_WATER_FIRE,
  RI_DISTRICT_CHARLESTOWN_FIRE,
] as const;

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case RI_DISTRICT_WESTERN_COVENTRY:
      // Official 2027 notice fixes April 5, 2027; other years are set by annual call.
      return year === 2027
        ? [
            {
              date: '2027-04-05',
              kind: 'general',
              party: null,
              dateCitation: WCFD_ELECTION,
              electsOutright: true,
            },
          ]
        : [];
    case RI_DISTRICT_RICHMOND_CAROLINA:
      return [
        {
          date: nthWeekdayOfMonth(year, 6, MONDAY, 1),
          kind: 'general',
          party: null,
          dateCitation: RCFD_MEETING,
          electsOutright: true,
        },
      ];
    case RI_DISTRICT_PORTSMOUTH_WATER_FIRE:
      return [
        {
          date: nthWeekdayOfMonth(year, 6, WEDNESDAY, 2),
          kind: 'general',
          party: null,
          dateCitation: PWFD_ELECTION,
          electsOutright: true,
        },
      ];
    case RI_DISTRICT_CHARLESTOWN_FIRE:
      // Charter § 4 elects staggered engineers at the annual meeting; no fixed calendar date is cited.
      return [];
    default:
      throw new RangeError(`RI special districts: unknown schedule ${office.schedule}`);
  }
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (contest.kind !== 'general') return [];
  switch (office.trackSet) {
    case RI_DISTRICT_WESTERN_COVENTRY:
      if (contest.date !== '2027-04-05') return [];
      return [
        {
          track: 'nonpartisan',
          opensOn: computed('2026-12-01', WCFD_ELECTION),
          closesOn: computed('2026-12-31', WCFD_ELECTION),
          closesTime: computed('23:59', WCFD_ELECTION),
          petitionOpens: null,
          petitionDue: null,
          fee: computed({ kind: 'none' }, WCFD_ELECTION),
          signatures: computed({ kind: 'none' }, WCFD_ELECTION),
          alternatives: [],
          whereToFile: computed('Western Coventry Fire District Clerk', WCFD_ELECTION),
          withdrawalDeadline: null,
        },
      ];
    case RI_DISTRICT_RICHMOND_CAROLINA: {
      const expected = nthWeekdayOfMonth(yearOf(contest.date), 6, MONDAY, 1);
      if (contest.date !== expected) return [];
      return [
        {
          track: 'nonpartisan',
          opensOn: null,
          closesOn: computed(daysBefore(contest.date, 30), RCFD_FILING),
          closesTime: computed('16:30', RCFD_FILING),
          petitionOpens: null,
          petitionDue: null,
          fee: computed({ kind: 'none' }, RCFD_FILING),
          signatures: computed({ kind: 'none' }, RCFD_FILING),
          alternatives: [],
          whereToFile: computed('Richmond-Carolina Fire District Clerk', RCFD_FILING),
          withdrawalDeadline: null,
        },
      ];
    }
    case RI_DISTRICT_PORTSMOUTH_WATER_FIRE: {
      const expected = nthWeekdayOfMonth(yearOf(contest.date), 6, WEDNESDAY, 2);
      if (contest.date !== expected) return [];
      const deadline = daysBefore(contest.date, 30);
      return [
        {
          track: 'nonpartisan',
          opensOn: null,
          closesOn: computed(deadline, PWFD_FILING),
          closesTime: computed('16:00', PWFD_FILING),
          petitionOpens: null,
          petitionDue: computed(deadline, PWFD_FILING),
          fee: computed({ kind: 'none' }, PWFD_FILING),
          signatures: computed({ kind: 'fixed', count: 25 }, PWFD_FILING),
          alternatives: [],
          whereToFile: computed('Clerk of the Portsmouth Water and Fire District', PWFD_FILING),
          withdrawalDeadline: null,
        },
      ];
    }
    case RI_DISTRICT_CHARLESTOWN_FIRE:
      return [];
    default:
      throw new RangeError(`RI special districts: unknown track set ${office.trackSet}`);
  }
}

export const riSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [...SCHEDULES],
  trackSets: [...SCHEDULES],
  runPlanOfficeTypes: [],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office }) => {
    if (!(SCHEDULES as readonly string[]).includes(office.schedule)) {
      throw new RangeError(`RI special districts: unknown schedule ${office.schedule}`);
    }
    return null;
  },
  runPlan: () => null,
};
