// Tennessee's municipal family part (D-950): the elections of the municipalities whose election
// commission publishes them as held with the regular August or November election, and the
// nominating petitions of a municipal election held with the regular August election
// (Tenn. Code Ann. 2-5-101(a)(4), as amended by 2024 Pub. Ch. 822 from 6 November 2024). A
// municipality's own election day is set by its charter, which this part does not read, so the
// charter schedule gives no contest (D-330). Municipal elections are nonpartisan, so every paper is
// a nominating petition for the general election.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import {
  THURSDAY,
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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

/** A body whose election day its charter sets: no contest (D-330). */
export const TN_MUNI_CHARTER = 'tn_muni_charter';
/** A municipality that elects at the regular August election, in even-numbered years. */
export const TN_MUNI_AUGUST = 'tn_muni_august';
/** A municipality that elects at the regular November election, in even-numbered years. */
export const TN_MUNI_NOVEMBER = 'tn_muni_november';
/** The nonpartisan nominating petition and the write-in certificate of a municipal candidate. */
export const TN_MUNI_NONPARTISAN = 'tn_muni_nonpartisan';

/** The Senate amendment that became 2024 Pub. Ch. 822; it prints both texts of 2-5-101(a)(4). */
const SA0906 = 'https://www.capitol.tn.gov/Bills/113/Amend/SA0906.pdf';
/** The Tennessee Blue Book's text of the Constitution, as a Knox County court publishes it. */
const CONSTITUTION = 'https://criminalcourt.knoxcounty.org/assets/pdfs/Tennessee-Constitution.pdf';
const USC_2_7 = 'https://uscode.house.gov/us/usc/t2/s7/';
/** The Williamson County Election Commission's candidate questions, which name the sections. */
const WILLIAMSON_FAQ = 'https://www.williamsoncounty-tn.gov/2136/Candidate-FAQ';
/** The Hamilton County Election Commission's candidate guide, which names the sections. */
const HAMILTON_GUIDE =
  'https://elect.hamiltontn.gov/CandidateInfo/QualificationsforElectedOfficesinTN.aspx';

/**
 * The day from which a text is cited when the act that gave it was not read: the first day of 2022,
 * the first year whose published calendar the fixtures reproduce.
 */
const IN_FORCE_2022 = '2022-01-01';
/** 2024 Pub. Ch. 822 (Senate Bill 145, House Bill 133) took effect on 6 November 2024. */
const PC_822_FROM = '2024-11-06';
const PC_822_BEFORE = '2024-11-05';
/** The noon of every deadline below, in the county's prevailing (local) time (LR-2). */
const NOON = '12:00';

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

// ---------------------------------------------------------------------------------------------
// Contests.

const AUGUST_DAY = cite(
  'Tenn. Const. art. VII, sec. 5',
  CONSTITUTION,
  'Elections for judicial and other civil officers shall be held on the first Thursday in August, one thousand eight hundred and seventy, and forever thereafter on the first Thursday in August next preceding the expiration of their respective terms of service.',
  IN_FORCE_2022,
);
const NOVEMBER_DAY = cite(
  '2 U.S.C. 7',
  USC_2_7,
  'The Tuesday next after the 1st Monday in November, in every even numbered year, is established as the day for the election, in each of the States and Territories of the United States, of Representatives and Delegates to the Congress commencing on the 3d day of January next thereafter.',
  IN_FORCE_2022,
);

const isEven = (year: number): boolean => Number.isInteger(year) && year % 2 === 0;

/** The first Thursday in August of an even-numbered year: the regular August election. */
export function augustElectionDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, THURSDAY, 1);
}

function general(date: IsoDate, dateCitation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation, electsOutright: false };
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { year } = input;
  switch (input.office.schedule) {
    case TN_MUNI_CHARTER:
      return [];
    case TN_MUNI_AUGUST:
      return isEven(year) ? [general(augustElectionDate(year), AUGUST_DAY)] : [];
    case TN_MUNI_NOVEMBER:
      return isEven(year) ? [general(novemberElectionDay(year), NOVEMBER_DAY)] : [];
    default:
      throw new RangeError(`tn municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Nominating petitions (2-5-101(a)(4)) and write-in certificates (2-7-133).

type AugustDeadline = { readonly date: (year: number) => IsoDate; readonly citation: Citation };

const PETITIONS_FIRST_THURSDAY_IN_APRIL = cite(
  'Tenn. Code Ann. 2-5-101(a)(4)',
  SA0906,
  "Candidates in municipal elections held in conjunction with the regular August election shall file their nominating petitions no later than twelve o'clock (12:00) noon, prevailing time, on the first Thursday in April.",
  IN_FORCE_2022,
  PC_822_BEFORE,
);
const PETITIONS_SECOND_TUESDAY_IN_MARCH = cite(
  'Tenn. Code Ann. 2-5-101(a)(4)',
  SA0906,
  "Candidates in municipal elections held in conjunction with the regular August election shall file their nominating petitions no later than twelve o'clock (12:00) noon, prevailing time, on the second Tuesday in March.",
  PC_822_FROM,
);

const AUGUST_PETITIONS: readonly Versioned<AugustDeadline>[] = [
  {
    validFrom: IN_FORCE_2022,
    validTo: PC_822_BEFORE,
    rule: {
      date: (year) => nthWeekdayOfMonth(year, 4, THURSDAY, 1),
      citation: PETITIONS_FIRST_THURSDAY_IN_APRIL,
    },
  },
  {
    validFrom: PC_822_FROM,
    validTo: null,
    rule: {
      date: (year) => nthWeekdayOfMonth(year, 3, TUESDAY, 2),
      citation: PETITIONS_SECOND_TUESDAY_IN_MARCH,
    },
  },
];

const WRITE_IN = cite(
  'Tenn. Code Ann. 2-7-133',
  WILLIAMSON_FAQ,
  'If an individual wishes to become a write-in candidate, they must file a certificate of write-in candidacy no later than 12:00 noon prevailing time fifty (50) days before the date of the election. Otherwise, any other names which are written in for election to an elected office will not be counted in the official results. (See T.C.A. § 2-7-133)',
  IN_FORCE_2022,
);
const WRITE_IN_DAYS = 50;

const WITHDRAWAL = cite(
  'Tenn. Code Ann. 2-5-204(b)(1)',
  HAMILTON_GUIDE,
  'The general withdrawal deadline is 12:00 noon on the seventh day after the qualifying deadline (T.C.A. § 2-5-204(b)(1)).',
  IN_FORCE_2022,
);
const WITHDRAWAL_DAYS_AFTER = 7;
const NO_FEE = cite(
  'Tenn. Code Ann. 2-5-101',
  HAMILTON_GUIDE,
  'The State of Tennessee does not use filing fees.',
  IN_FORCE_2022,
);
const SIGNERS = cite(
  'Tenn. Code Ann. 2-5-101(b)',
  HAMILTON_GUIDE,
  'Requires 25 valid signatures (excluding the candidate) of eligible voters.',
  IN_FORCE_2022,
);
const SIGNERS_REQUIRED = 25;
const CODE_2026 =
  'https://capitol.tn.gov/Archives/Joint/publications/TNCodeBills/2026/TNCodeBill_Volume1_2026.pdf';
const HB1933_2018 = 'https://www.capitol.tn.gov/Bills/110/Bill/HB1933.pdf';
const PETITION_ISSUE = cite(
  'Tenn. Code Ann. 2-5-102(b)(5)',
  HB1933_2018,
  "Nominating petitions must not be issued by any administrator, deputy, county election commissioner, or employee of the coordinator's office more than sixty (60) days before the qualifying deadline for the office for which the petition is issued",
  IN_FORCE_2022,
);
const WHERE_MUNICIPAL = cite(
  'Tenn. Code Ann. 2-5-104(c)',
  CODE_2026,
  "Each candidate for municipal office shall file the candidate's original nominating petition with the county election commission where the municipality is located. If the municipality is located in more than one (1) county, the candidate shall file the nominating petition with the county election commission of the county responsible for holding the election pursuant to § 6-53-101.",
  IN_FORCE_2022,
);
const WRITE_IN_NOTICE = cite(
  'Tenn. Code Ann. 2-7-133(i)(1)',
  CODE_2026,
  'The notice shall be on a form prescribed by the coordinator of elections and shall not require signatures of any person other than the write-in candidate requesting ballots be counted. Upon timely receiving the notice required by this subsection, the county election commission shall promptly inform the state coordinator of elections, the registry of election finance, as well as all other candidates participating in the affected election. A write-in candidate may withdraw the notice by filing a letter of withdrawal in the same manner as the original notice was filed no later than the fifth day before the election.',
  IN_FORCE_2022,
);
const PETITION_ISSUE_DAYS = 60;
const WRITE_IN_WITHDRAWAL_DAYS = 5;

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** Whether the contest is the regular August election of its year. */
function isAugustElection(contest: ContestRef): boolean {
  const year = yearOf(contest.date);
  return isEven(year) && contest.date === augustElectionDate(year);
}

/** The noon deadline for the nominating petitions of a municipal election held in August. */
export function augustPetitionDeadline(electionDate: IsoDate): Computed<IsoDate> {
  const rule = selectVersion(AUGUST_PETITIONS, electionDate);
  return computed(rule.date(yearOf(electionDate)), rule.citation);
}

function track(kind: TrackKind, closesOn: Computed<IsoDate>): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: computed(NOON, closesOn.citation),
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
 * A municipal election held with the regular August election takes the nominating petition, due by
 * noon on the cited day (the petition is the candidate's qualifying paper, so it is due when the
 * filing closes), and the write-in certificate, due by noon fifty days before the election. The
 * petition deadline of any other municipal election (2-5-101(a)(1)) was not read in an official
 * text, so such a contest gives no track: its papers read "not known yet", never write-in alone.
 */
function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  if (input.office.trackSet !== TN_MUNI_NONPARTISAN) {
    throw new RangeError(`tn municipal: unknown track set ${input.office.trackSet}`);
  }
  const { contest } = input;
  if (contest.kind !== 'general' || !isAugustElection(contest) || contest.date < IN_FORCE_2022) {
    return [];
  }
  const due = augustPetitionDeadline(contest.date);
  const petition: TrackOut = {
    ...track('nonpartisan', due),
    petitionOpens: computed(daysBefore(due.value, PETITION_ISSUE_DAYS), PETITION_ISSUE),
    petitionDue: due,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'fixed', count: SIGNERS_REQUIRED }, SIGNERS),
    whereToFile: computed('the county election commission', WHERE_MUNICIPAL),
    withdrawalDeadline: computed(addDays(due.value, WITHDRAWAL_DAYS_AFTER), WITHDRAWAL),
  };
  const writeIn: TrackOut = {
    ...track('write_in', computed(daysBefore(contest.date, WRITE_IN_DAYS), WRITE_IN)),
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN_NOTICE),
    whereToFile: computed('the county election commission', WRITE_IN_NOTICE),
    withdrawalDeadline: computed(
      daysBefore(contest.date, WRITE_IN_WITHDRAWAL_DAYS),
      WRITE_IN_NOTICE,
    ),
  };
  return [petition, writeIn];
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps; the petition is due on its track's
// `petitionDue`, so no step moves.

/** The office types whose run plan this part answers. */
export const TN_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council'] as const;

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(TN_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind !== 'nonpartisan' ||
    on < IN_FORCE_2022
  ) {
    return null;
  }
  return {
    state: 'TN',
    validFrom: IN_FORCE_2022,
    steps: GENERIC_RUN_PLAN_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      note: null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** Tennessee's municipal family: the August and November municipal elections and their papers. */
export const tnMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [TN_MUNI_CHARTER, TN_MUNI_AUGUST, TN_MUNI_NOVEMBER],
  trackSets: [TN_MUNI_NONPARTISAN],
  runPlanOfficeTypes: [...TN_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // The canvass and certification sections (Title 2, chapter 8) were not read in an official
  // text: no date (D-322).
  certificationDate: () => null,
  runPlan,
};
