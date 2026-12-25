// New Mexico's school and education boards (D-950): the local school boards and the community
// college boards, elected at the regular local election of the Local Election Act (the first Tuesday
// after the first Monday in November of each odd-numbered year, one contest of kind `general`), their
// declaration-of-candidacy and write-in filing days and their run plan; and the ten districts of the
// Public Education Commission, elected on a partisan ballot at the general election of the even
// years their district's cycle gives (NMSA 1978, § 22-3B-3), with each party's primary, the
// candidate's declaration and nominating petition, the write-in declarations and the independent
// candidate's declaration. The secretary of public education and the university regents are
// appointed, so this part has no schedule for them.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import {
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  selectVersion,
  TUESDAY,
} from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { nmLocalCertification } from '../statutory-certification.ts';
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
import {
  COUNTY_CLERK_OFFICER,
  GENERAL_WITHDRAWAL,
  GENERAL_WRITE_IN,
  INDEPENDENT_DAY,
  LAWS_2023_FROM,
  OTHER_FILING_DAY,
  OTHER_SIGNATURES,
  PETITION_OFFICE_NO_FEE,
  PRIMARY_WITHDRAWAL,
  PRIMARY_WRITE_IN,
  PRIMARY_WRITE_IN_PETITION,
  partisanContests,
  twentyThirdDayAfterPrimary,
} from './statewide.ts';

const STATE = 'NM';

/** The regular local election: school boards and community college boards. */
export const NM_SCHOOL_LOCAL_ELECTION = 'nm_school_local_election';
/** The declaration of candidacy on the filing day, and the write-in declaration. */
export const NM_SCHOOL_LOCAL_NONPARTISAN = 'nm_school_local_nonpartisan';
/** The Public Education Commission's districts: each party's primary and the general election of the district's years. */
export const NM_SCHOOL_PEC = 'nm_school_pec';
/** The commission's tracks: party_primary, write_in and independent, as for a district office of the Primary Election Law. */
export const NM_SCHOOL_PEC_PARTISAN = 'nm_school_pec_partisan';

/** The New Mexico Compilation Commission's unannotated Chapter 1 (the Election Code). */
const CHAPTER_1 = 'https://nmonesource.com/nmos/nmsa-unanno/en/18502/1/document.do';

/**
 * The earliest contest this part gives: the 2021 regular local election, the first one fixtured.
 * The Act's earlier regular local election (2019) and the school board elections before the Act are
 * not modelled, so no contest is given before 2021.
 */
const FROM: IsoDate = '2021-01-01';
const FIRST_YEAR = 2021;

function cite(citation: string, quote: string): Citation {
  return { citation, sourceUrl: CHAPTER_1, quote, validFrom: FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** NMSA 1978, § 1-22-3(A): the regular local election day. */
export const ELECTION_DAY = cite(
  'NMSA 1978, § 1-22-3(A)',
  'A regular local election shall be held on the first Tuesday after the first Monday in November of each odd-numbered year.',
);

/** NMSA 1978, § 1-22-7(A): the filing day and its hours. */
export const FILING_DAY = cite(
  'NMSA 1978, § 1-22-7(A)',
  'A candidate for a position that will be filled at a regular local election shall file a declaration of candidacy with the proper filing officer between 9:00 a.m. and 5:00 p.m. on the seventieth day before the date of the regular local election.',
);
const FILING_DAYS_BEFORE = 70;

/** NMSA 1978, § 1-22-8.1(C): the write-in declaration's day and hours. */
export const WRITE_IN_DAY = cite(
  'NMSA 1978, § 1-22-8.1(C)',
  'A person desiring to be a write-in candidate for an office shall file with the proper filing officer a declaration of intent to be a write-in candidate. The declaration shall be filed between 9:00 a.m. and 5:00 p.m. on the sixty-third day preceding the date of the election.',
);
const WRITE_IN_DAYS_BEFORE = 63;

/** NMSA 1978, § 1-10-6(D): the last day a withdrawal keeps a name off the ballot. */
export const WITHDRAWAL = cite(
  'NMSA 1978, § 1-10-6(D)',
  "A candidate's name shall not be printed on the ballot if at least seventy days before a general election, sixty-three days before a primary election or regular local election or seven days after the filing day for declarations of candidacy for any other election: (1) the candidate files with the proper filing officer a signed and notarized statement of withdrawal as a candidate in that election;",
);
const WITHDRAWAL_DAYS_BEFORE = 63;

/** NMSA 1978, § 1-1-5.9(C): a local candidate files with the county clerk where the candidate resides. */
export const WHERE_TO_FILE = cite(
  'NMSA 1978, § 1-1-5.9(C)',
  'declarations of candidacy and candidate qualification documents by all other candidates, the county clerk of the county in which the candidate resides.',
);
const COUNTY_CLERK = 'the county clerk of the county in which the candidate resides';

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The regular local election day of an odd-numbered `year`. */
export function localElectionDay(year: number): IsoDate {
  return novemberElectionDay(year);
}

function localContests(year: number): readonly ContestOut[] {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year % 2 === 0) {
    return [];
  }
  return [
    {
      date: localElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: ELECTION_DAY,
      electsOutright: false,
    },
  ];
}

function localTracks(contest: ContestRef): readonly TrackOut[] {
  // Only the regular local election of an odd year from the first fixtured one has these papers.
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    year < FIRST_YEAR ||
    year % 2 === 0 ||
    contest.date !== localElectionDay(year)
  ) {
    return [];
  }
  const filingDay = daysBefore(contest.date, FILING_DAYS_BEFORE);
  const writeInDay = daysBefore(contest.date, WRITE_IN_DAYS_BEFORE);
  return [
    {
      track: 'nonpartisan',
      // One filing day: the declaration is taken from 9:00 a.m. to 5:00 p.m. on it.
      opensOn: computed(filingDay, FILING_DAY),
      closesOn: computed(filingDay, FILING_DAY),
      closesTime: computed('17:00', FILING_DAY),
      petitionOpens: null,
      petitionDue: null,
      // The Local Election Act sets no fee; the Act's petition "if required" is local.
      fee: computed({ kind: 'none' }, FILING_DAY),
      signatures: null,
      alternatives: [],
      whereToFile: computed(COUNTY_CLERK, WHERE_TO_FILE),
      withdrawalDeadline: computed(daysBefore(contest.date, WITHDRAWAL_DAYS_BEFORE), WITHDRAWAL),
    },
    {
      track: 'write_in',
      opensOn: computed(writeInDay, WRITE_IN_DAY),
      closesOn: computed(writeInDay, WRITE_IN_DAY),
      closesTime: computed('17:00', WRITE_IN_DAY),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, WRITE_IN_DAY),
      signatures: computed({ kind: 'none' }, WRITE_IN_DAY),
      alternatives: [],
      whereToFile: computed(COUNTY_CLERK, WHERE_TO_FILE),
      withdrawalDeadline: null,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The Public Education Commission (NMSA 1978, §§ 22-3B-2 to 22-3B-16).

// 22-3B-3: "Members of the public education commission shall be elected for staggered terms of four
// years" (A), at the general election (B); districts two, three, five, six and seven "at the 2022 and
// subsequent general elections" (C), and districts one, four, eight, nine and ten "at the 2024 and
// subsequent general elections" (D). The district is the number in the entry's key.
const PEC_TERM = 4;

const PEC_KEY = /^public-education-commission-district-(\d+)$/;

/** The commission district an entry's key names, or null. */
export function pecDistrict(templateKey: string): number | null {
  const match = PEC_KEY.exec(templateKey);
  const district = match?.[1] === undefined ? null : Number(match[1]);
  return district !== null && district >= 1 && district <= 10 ? district : null;
}

/** The first general election of a district's cycle: 2022 (22-3B-3(C)) or 2024 (22-3B-3(D)). */
export function pecFirstYear(district: number): number | null {
  if ([2, 3, 5, 6, 7].includes(district)) {
    return 2022;
  }
  return [1, 4, 8, 9, 10].includes(district) ? 2024 : null;
}

/** Staggered four-year terms (22-3B-3(A)): every fourth year from the district's first. */
function isPecYear(office: OfficeRef, year: number): boolean {
  const district = pecDistrict(office.templateKey);
  const first = district === null ? null : pecFirstYear(district);
  return (
    first !== null && Number.isInteger(year) && year >= first && (year - first) % PEC_TERM === 0
  );
}

function pecContests(office: OfficeRef, year: number): readonly ContestOut[] {
  return isPecYear(office, year) ? partisanContests(year) : [];
}

const PEC_CLOSE = '17:00';
const PEC_WHERE = computed(
  'the county clerk of the county in which the candidate resides',
  COUNTY_CLERK_OFFICER,
);

/**
 * The declaration of candidacy and nominating petition on the second Tuesday of March (1-8-26(B)),
 * filed with the county clerk (1-1-5.9(C)). The petition is two percent of the total vote of the
 * candidate's party in the district (1-8-33(C)(1), as amended by Laws 2023, ch. 39); its floor of
 * twenty-five voters is the least a candidate needs, so the rule is the percentage. Earlier contests
 * carry no signature rule (the earlier text was not read).
 */
function pecPartyPrimary(contest: ContestRef): TrackOut {
  const year = yearOf(contest.date);
  const date = nthWeekdayOfMonth(year, 3, TUESDAY, 2);
  const day = computed(date, OTHER_FILING_DAY);
  return {
    track: 'party_primary',
    opensOn: day,
    closesOn: day,
    closesTime: computed(PEC_CLOSE, OTHER_FILING_DAY),
    petitionOpens: null,
    petitionDue: day,
    fee: contest.date >= LAWS_2023_FROM ? computed({ kind: 'none' }, PETITION_OFFICE_NO_FEE) : null,
    signatures:
      contest.date < LAWS_2023_FROM
        ? null
        : computed(
            { kind: 'percent_of_votes', percent: 2, base: 'last_governor' },
            OTHER_SIGNATURES,
          ),
    alternatives: [],
    whereToFile: PEC_WHERE,
    withdrawalDeadline: computed(nthWeekdayOfMonth(year, 4, TUESDAY, 1), PRIMARY_WITHDRAWAL),
  };
}

/** The primary write-in on the third Tuesday in March (1-8-36.1(C)); the general one on the twenty-third day after the primary (1-8-66(A)). */
function pecWriteIn(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const primary = contest.kind === 'primary';
  const citation = selectVersion(primary ? PRIMARY_WRITE_IN : GENERAL_WRITE_IN, contest.date);
  const date = primary
    ? nthWeekdayOfMonth(year, 3, TUESDAY, 3)
    : twentyThirdDayAfterPrimary(year, holidays);
  const day = computed(date, citation);
  const after2023 = contest.date >= LAWS_2023_FROM;
  return {
    track: 'write_in',
    opensOn: day,
    closesOn: day,
    closesTime: computed(PEC_CLOSE, citation),
    petitionOpens: null,
    petitionDue: after2023 ? day : null,
    fee: after2023 ? computed({ kind: 'none' }, PETITION_OFFICE_NO_FEE) : null,
    signatures: !after2023
      ? null
      : primary
        ? computed(
            { kind: 'percent_of_votes', percent: 2, base: 'last_governor' },
            PRIMARY_WRITE_IN_PETITION,
          )
        : computed({ kind: 'percent_of_votes', percent: 1, base: 'last_governor' }, citation),
    alternatives: [],
    whereToFile: PEC_WHERE,
    withdrawalDeadline: primary
      ? computed(nthWeekdayOfMonth(year, 4, TUESDAY, 1), PRIMARY_WITHDRAWAL)
      : computed(daysBefore(contest.date, 70), GENERAL_WITHDRAWAL),
  };
}

/**
 * The independent candidate's declaration and petition on the twenty-third day after the primary
 * (1-8-52(A)). The petition's count for this office is not modelled: the text of 1-8-51 in force
 * since 16 June 2023 was not read for it, so `signatures` is null.
 */
function pecIndependent(contest: ContestRef, holidays: StateHolidays): TrackOut {
  const day = computed(twentyThirdDayAfterPrimary(yearOf(contest.date), holidays), INDEPENDENT_DAY);
  return {
    track: 'independent',
    opensOn: day,
    closesOn: day,
    closesTime: computed(PEC_CLOSE, INDEPENDENT_DAY),
    petitionOpens: null,
    petitionDue: day,
    fee: contest.date >= LAWS_2023_FROM ? computed({ kind: 'none' }, PETITION_OFFICE_NO_FEE) : null,
    signatures: null,
    alternatives: [],
    whereToFile: PEC_WHERE,
    withdrawalDeadline: computed(daysBefore(contest.date, 70), GENERAL_WITHDRAWAL),
  };
}

function pecTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  // Only a contest of one of the district's own years has these papers.
  const year = yearOf(contest.date);
  if (!isPecYear(office, year)) {
    return [];
  }
  switch (contest.kind) {
    case 'primary':
      return [pecPartyPrimary(contest), pecWriteIn(contest, holidays)];
    case 'general':
      return contest.date === novemberElectionDay(year)
        ? [pecIndependent(contest, holidays), pecWriteIn(contest, holidays)]
        : [];
    case 'primary_runoff':
    case 'general_runoff':
    case 'special':
    case 'retention':
      return [];
  }
}

/** The generic steps in the generic order, each with its generic anchor (03b section 4.14). */
function boardTemplate(): RunPlanTemplate {
  const steps: RunPlanTemplateStep[] = GENERIC_RUN_PLAN_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
  }));
  return {
    state: STATE,
    validFrom: FROM,
    steps,
    // The declaration is sworn before a notary (1-22-8), but no section read sets the notary's fee;
    // none sets a required notice or the use of campaign funds for care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SCHOOL_BOARD = 'school-board';
const COLLEGE_BOARD = 'community-college-board';
const RUN_PLAN_TYPES: readonly string[] = [SCHOOL_BOARD, COLLEGE_BOARD];
const BOARD_TEMPLATE = boardTemplate();

function schoolRunPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!RUN_PLAN_TYPES.includes(officeTypeId) || on < FROM) {
    return null;
  }
  return track === 'nonpartisan' || track === 'write_in' ? BOARD_TEMPLATE : null;
}

export const nmSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [NM_SCHOOL_LOCAL_ELECTION, NM_SCHOOL_PEC],
  trackSets: [NM_SCHOOL_LOCAL_NONPARTISAN, NM_SCHOOL_PEC_PARTISAN],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => {
    switch (office.schedule) {
      case NM_SCHOOL_LOCAL_ELECTION:
        return localContests(year);
      case NM_SCHOOL_PEC:
        return pecContests(office, year);
      default:
        throw new RangeError(`nm schools: unknown schedule ${office.schedule}`);
    }
  },
  filingTracks: ({ office, contest }, holidays) => {
    switch (office.trackSet) {
      case NM_SCHOOL_LOCAL_NONPARTISAN:
        return localTracks(contest);
      case NM_SCHOOL_PEC_PARTISAN:
        return pecTracks(office, contest, holidays);
      default:
        throw new RangeError(`nm schools: unknown track set ${office.trackSet}`);
    }
  },
  certificationDate: ({ contest }) => nmLocalCertification(contest),
  runPlan: schoolRunPlan,
};
