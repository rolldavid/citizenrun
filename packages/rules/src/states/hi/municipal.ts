// Hawaii's municipal family part (D-950): the City and County of Honolulu, the state's one municipal
// government. Its mayor and council are elected at nonpartisan special elections held with the
// state's primary and general elections; a candidate with a majority at the first special election
// is elected (D-329). Nomination papers are filed with the clerk by the state's deadline. The 33
// neighborhood boards' members are elected by mail in odd-numbered years under the Neighborhood
// Plan, with candidate registration opening by the third Friday of December of the preceding year
// and closing on the third Friday in February (online until 11:59 p.m.; in person by 4:30 p.m.;
// mail postmarked by the deadline and received within seven calendar days by 4:30 p.m.).
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  SATURDAY,
  TUESDAY,
  addDays,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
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

/** The mayor, elected every fourth year following 1992. */
export const HI_MUNI_MAYOR = 'hi_muni_mayor';
/** Council districts I, III, V, VII and IX, elected in 2024 and every fourth year from it. */
export const HI_MUNI_COUNCIL_ODD = 'hi_muni_council_odd';
/** Council districts II, IV, VI and VIII, elected in 2026 and every fourth year from it. */
export const HI_MUNI_COUNCIL_EVEN = 'hi_muni_council_even';
/** The neighborhood boards, elected by mail in odd-numbered years. */
export const HI_MUNI_NEIGHBORHOOD = 'hi_muni_neighborhood';
/** The nomination paper of a candidate for city office: every city election is nonpartisan. */
export const HI_MUNI_NONPARTISAN = 'hi_muni_nonpartisan';

const CHARTER =
  'https://www.honolulu.gov/cor/wp-content/uploads/sites/17/2025/09/Charter-FINAL-9-11-25.pdf';
const NEIGHBORHOOD_PLAN =
  'https://www.honolulu.gov/clerk/wp-content/uploads/sites/43/2024/04/2015-05_FINAL_Web.pdf';
const NEIGHBORHOOD_RUN = 'https://www.honolulu.gov/nco/neighborhood-board-elections/run/';
const HRS = 'https://data.capitol.hawaii.gov/hrscurrent/Vol01_Ch0001-0042F';
const ACT_14_2021 = 'https://data.capitol.hawaii.gov/sessions/session2021/bills/SB1350_CD1_.HTM';
const MANUAL_2026 = 'https://elections.hawaii.gov/wp-content/uploads/2026-Candidates-Manual.pdf';

/**
 * The day from which a text is cited when the act that gave it was not read: the first day of 2022,
 * the first year whose published calendar the fixtures reproduce.
 */
const IN_FORCE_2022: IsoDate = '2022-01-01';
/** Act 14 (2021) section 4 is repealed on 9 November 2022 and section 12-2.5 reenacted (its section 9(2)). */
const ACT_14_LAST_DAY: IsoDate = '2022-11-09';
const REENACTED_FROM: IsoDate = '2022-11-10';
/** The text of section 12-6 in force from 1 January 2028 (the page prints both texts). */
const HRS_12_6_UNTIL: IsoDate = '2027-12-31';
const HRS_12_6_FROM: IsoDate = '2028-01-01';
/** The Neighborhood Plan's election sections, effective 20 October 2008 (their history notes). */
const PLAN_FROM: IsoDate = '2008-10-20';
/** The hour of the filing and withdrawal deadlines (LR-2). */
const FOUR_THIRTY = '16:30';
/** Online candidate registration closes at 11:59 p.m. on the third Friday in February. */
const ELEVEN_FIFTY_NINE = '23:59';
const MAYOR_FEE_CENTS = 50_000;
const OTHER_FEE_CENTS = 25_000;
const SIGNERS_REQUIRED = 15;
/** One-half of one per cent of the voters registered at the last general election (12-6(f)). */
const INDIGENT_PETITION_PERCENT = 0.5;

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

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

// ---------------------------------------------------------------------------------------------
// Contests.

const FIRST_SPECIAL_MAJORITY = cite(
  'Revised Charter of Honolulu § 13-116(2)(c)',
  CHARTER,
  'If there are three or more candidates for any city elective office, the names of the candidates shall be placed on the ballot for the first special election. If any candidate receives a majority of votes cast in the first special election for that office, that candidate shall be deemed elected.',
  IN_FORCE_2022,
);
const SPECIAL_ELECTIONS = cite(
  'Revised Charter of Honolulu § 13-116(1)',
  CHARTER,
  'Except as otherwise provided in this charter, such special elections shall be held in conjunction with the primary and general elections of the applicable year; a special election held in conjunction with the primary election shall be designated the first special election and a special election held in conjunction with the general election shall be designated the second special election.',
  IN_FORCE_2022,
);
const NEIGHBORHOOD_ELECTION = cite(
  'Neighborhood Plan § 2-17-304(a)',
  NEIGHBORHOOD_PLAN,
  'The ballot return deadline shall be the third Friday in May of the election year.',
  PLAN_FROM,
);

/** Whether `year` elects the mayor: every fourth year following 1992 (Charter § 13-116(1)). */
function mayorYear(year: number): boolean {
  return year > 1992 && (year - 1992) % 4 === 0;
}

/**
 * Whether `year` elects the schedule's council districts: the council every second year from 2002
 * (Charter § 13-116(1)) for four-year terms (§ 3-102), the odd districts in 2024 and the even ones
 * in 2026 (the Office of Elections' 2024 and 2026 candidate's manuals).
 */
function councilYear(schedule: string, year: number): boolean {
  const first = schedule === HI_MUNI_COUNCIL_ODD ? 2024 : 2026;
  return year >= 2002 && (((year - first) % 4) + 4) % 4 === 0;
}

/** The second Saturday of August of an even-numbered year: the primary (HRS § 12-2). */
export function primaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 8, SATURDAY, 2);
}

function cityContests(year: number): readonly ContestOut[] {
  return [
    {
      date: primaryDate(year),
      kind: 'primary',
      party: null,
      dateCitation: FIRST_SPECIAL_MAJORITY,
      electsOutright: true,
    },
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: SPECIAL_ELECTIONS,
      electsOutright: false,
    },
  ];
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { year } = input;
  if (!Number.isInteger(year)) {
    return [];
  }
  switch (input.office.schedule) {
    case HI_MUNI_MAYOR:
      return year >= yearOf(IN_FORCE_2022) && mayorYear(year) ? cityContests(year) : [];
    case HI_MUNI_COUNCIL_ODD:
    case HI_MUNI_COUNCIL_EVEN:
      return year >= yearOf(IN_FORCE_2022) && councilYear(input.office.schedule, year)
        ? cityContests(year)
        : [];
    case HI_MUNI_NEIGHBORHOOD: {
      // Every seat is up at the same time in odd-numbered years (Neighborhood Plan § 2-14-102(b)).
      const date = nthWeekdayOfMonth(year, 5, FRIDAY, 3);
      return year % 2 === 1 && date >= PLAN_FROM
        ? [
            {
              date,
              kind: 'general',
              party: null,
              dateCitation: NEIGHBORHOOD_ELECTION,
              electsOutright: false,
            },
          ]
        : [];
    }
    default:
      throw new RangeError(`hi municipal: unknown schedule ${input.office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Nomination papers.

type OpeningRule = { readonly month: number; readonly citation: Citation };

const PAPERS_FROM_MARCH = cite(
  'HRS § 12-2.5, as amended by Act 14, SLH 2021 (S.B. 1350, C.D. 1, section 4)',
  ACT_14_2021,
  'Nomination papers shall be made available from the first working day of [February] March in every even-numbered year',
  IN_FORCE_2022,
  ACT_14_LAST_DAY,
);
const PAPERS_FROM_FEBRUARY = cite(
  'HRS § 12-2.5',
  `${HRS}/HRS0012/HRS_0012-0002_0005.htm`,
  'Nomination papers shall be made available from the first working day of February in every even-numbered year',
  REENACTED_FROM,
);

const OPENING: readonly Versioned<OpeningRule>[] = [
  {
    validFrom: IN_FORCE_2022,
    validTo: ACT_14_LAST_DAY,
    rule: { month: 3, citation: PAPERS_FROM_MARCH },
  },
  { validFrom: REENACTED_FROM, validTo: null, rule: { month: 2, citation: PAPERS_FROM_FEBRUARY } },
];

const FILING_DEADLINE: readonly Versioned<Citation>[] = [
  {
    validFrom: IN_FORCE_2022,
    validTo: HRS_12_6_UNTIL,
    rule: cite(
      'HRS § 12-6(a)',
      `${HRS}/HRS0012/HRS_0012-0006.htm`,
      'For members of Congress, state offices, county offices, and the board of trustees for the office of Hawaiian affairs, nomination papers shall be filed with the chief election officer, or clerk in case of county offices, not later than 4:30 p.m. on the first Tuesday in June.',
      IN_FORCE_2022,
      HRS_12_6_UNTIL,
    ),
  },
  {
    validFrom: HRS_12_6_FROM,
    validTo: null,
    rule: cite(
      'HRS § 12-6(a) (effective January 1, 2028)',
      `${HRS}/HRS0012/HRS_0012-0006.htm`,
      'For members of Congress, state offices, county offices, and the board of trustees for the office of Hawaiian affairs, nomination papers shall be filed with the chief election officer, or clerk in case of county offices, no later than 4:30 p.m. on the first Tuesday in June',
      HRS_12_6_FROM,
    ),
  },
];

const FEE_MAYOR = cite(
  'HRS § 12-6(c)(3)',
  `${HRS}/HRS0012/HRS_0012-0006.htm`,
  'For mayor--$500; and',
  IN_FORCE_2022,
);
const FEE_OTHER = cite(
  'HRS § 12-6(c)(4)',
  `${HRS}/HRS0012/HRS_0012-0006.htm`,
  'For all other offices--$250.',
  IN_FORCE_2022,
);
const INDIGENT_PETITION = cite(
  'HRS § 12-6(f)',
  `${HRS}/HRS0012/HRS_0012-0006.htm`,
  'The chief election officer or clerk shall waive the filing fee in the case of a person who declares, by affidavit, that the person is indigent and who has filed a petition signed by currently registered voters who constitute at least one-half of one per cent of the total voters registered at the last preceding general election in the respective district or districts which correspond to the specific office for which the indigent person is a candidate.',
  IN_FORCE_2022,
);
const SIGNERS = cite(
  'HRS § 12-5(b)',
  `${HRS}/HRS0012/HRS_0012-0005.htm`,
  'Nomination papers for candidates for either branch of the legislature and for county office shall be signed by not less than fifteen registered voters of the district or county or subdivision thereof for which the person nominated is a candidate.',
  IN_FORCE_2022,
);
const WITHDRAWAL = cite(
  'HRS § 11-117(a)',
  `${HRS}/HRS0011/HRS_0011-0117.htm`,
  'Any candidate may withdraw in writing not later than 4:30 p.m. on the day immediately following the close of filing for any reason',
  IN_FORCE_2022,
);
const WHERE_TO_FILE = cite(
  'Office of Elections, Candidate’s Manual, 2026 Elections',
  MANUAL_2026,
  'Nomination papers for county offices can only be filed at the respective County Elections Division.',
  IN_FORCE_2022,
);

// Neighborhood Board candidate registration (Neighborhood Plan §§ 2-17-204, 2-17-208, 2-17-305;
// City and County of Honolulu Neighborhood Commission Office, 2027 Candidate Registration page).
const NB_OPENS = cite(
  'Neighborhood Plan § 2-17-204(c)',
  NEIGHBORHOOD_PLAN,
  'The candidate registration form shall be released no later than the third Friday of December in the year preceding the election.',
  PLAN_FROM,
);
const NB_CLOSES = cite(
  'Neighborhood Plan § 2-17-204(d)',
  NEIGHBORHOOD_PLAN,
  'The candidate registration deadline shall be the third Friday in February of the election year. Any affidavit filed in person or delivered other than by United States mail must be received by the commission office by 4:30 p.m. on the candidate registration deadline. When filed by United States mail, the envelope containing the affidavit shall be postmarked by candidate registration deadline and must be received by the office by 4:30 p.m. on the seventh calendar day thereafter to be accepted.',
  PLAN_FROM,
);
const NB_ONLINE_CLOSE_TIME = cite(
  'Honolulu Neighborhood Commission Office, Neighborhood Board Elections (Candidates)',
  NEIGHBORHOOD_RUN,
  'Online: Register by 11:59 p.m. In person: Bring your paper form to the NCO by 4:30 p.m. By mail: Your form must be postmarked by February 19 and reach the NCO by 4:30 p.m. on February 26.',
  '2026-12-18',
);
const NB_FREE_AND_NO_SIGNATURES = cite(
  'Honolulu Neighborhood Commission Office, Neighborhood Board Elections (Candidates)',
  NEIGHBORHOOD_RUN,
  'No. It’s free to run, and there are no petitions or signatures to collect. Just register as a candidate by the deadline.',
  PLAN_FROM,
);
const NB_WHERE_TO_FILE = cite(
  'Neighborhood Plan § 2-17-204(b)',
  NEIGHBORHOOD_PLAN,
  'An individual qualified to register as a candidate for the board election shall register by filing with the commission office a candidate registration affidavit on a form provided by the commission office.',
  PLAN_FROM,
);
const NB_WITHDRAWAL = cite(
  'Neighborhood Plan § 2-17-208(a)',
  NEIGHBORHOOD_PLAN,
  'The withdrawal deadline shall be the tenth calendar day after the candidate registration deadline. Any candidate may withdraw in writing filed with the commission office by 4:30 p.m. on the withdrawal deadline.',
  PLAN_FROM,
);
const NB_UNCONTESTED = cite(
  'Neighborhood Plan § 2-17-305(c)',
  NEIGHBORHOOD_PLAN,
  'If ballots are not mailed out for a specific neighborhood district or subdistrict election due to its being an uncontested race, the chief elections officer shall certify the unopposed candidates in the uncontested races as elected pursuant to section 2-17-309.',
  PLAN_FROM,
);

/** The third Friday in May of an odd-numbered year: Neighborhood Board ballot return deadline. */
export function neighborhoodElectionDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, FRIDAY, 3);
}

/**
 * Neighborhood Board candidate registration track (Neighborhood Plan §§ 2-17-204, 2-17-208):
 * opens by the third Friday of December in the preceding year, closes on the third Friday of
 * February (online until 11:59 p.m., in person by 4:30 p.m., mail postmarked by the deadline and
 * received within seven calendar days by 4:30 p.m.), with no fee and no petition signatures.
 * Candidate withdrawal closes at 4:30 p.m. on the tenth calendar day after registration closes
 * (rolled to the next business day when that day falls on a weekend or holiday).
 */
function neighborhoodTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    year % 2 !== 1 ||
    contest.date < PLAN_FROM ||
    contest.date !== neighborhoodElectionDate(year)
  ) {
    return [];
  }
  const opens = computed(nthWeekdayOfMonth(year - 1, 12, FRIDAY, 3), NB_OPENS);
  const closesDate = nthWeekdayOfMonth(year, 2, FRIDAY, 3);
  const closes = computed(closesDate, NB_CLOSES);
  const withdrawal = computed(
    roll(addDays(closesDate, 10), 'next_business_day', holidays(year)),
    NB_WITHDRAWAL,
  );
  const closesTime =
    contest.date >= '2027-01-01'
      ? computed(ELEVEN_FIFTY_NINE, NB_ONLINE_CLOSE_TIME)
      : computed(FOUR_THIRTY, NB_CLOSES);
  return [
    {
      track: 'nonpartisan',
      opensOn: opens,
      closesOn: closes,
      closesTime,
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, NB_FREE_AND_NO_SIGNATURES),
      signatures: computed({ kind: 'none' }, NB_FREE_AND_NO_SIGNATURES),
      alternatives: [],
      whereToFile: computed(
        'Honolulu Neighborhood Commission Office (online, in person, or by mail)',
        NB_WHERE_TO_FILE,
      ),
      withdrawalDeadline: withdrawal,
    },
  ];
}

const CITY_SCHEDULES: readonly string[] = [
  HI_MUNI_MAYOR,
  HI_MUNI_COUNCIL_ODD,
  HI_MUNI_COUNCIL_EVEN,
];

/** The first working day of the month the version names, in the contest's year (HRS § 12-2.5). */
export function papersAvailable(contestDate: IsoDate, holidays: StateHolidays): Computed<IsoDate> {
  const rule = selectVersion(OPENING, contestDate);
  const year = yearOf(contestDate);
  const first = `${String(year)}-${String(rule.month).padStart(2, '0')}-01`;
  return computed(roll(first, 'next_business_day', holidays(year)), rule.citation);
}

/** 4:30 p.m. on the first Tuesday in June of the contest's year (HRS § 12-6(a)). */
export function filingDeadline(contestDate: IsoDate): Computed<IsoDate> {
  const citation = selectVersion(FILING_DEADLINE, contestDate);
  return computed(nthWeekdayOfMonth(yearOf(contestDate), 6, TUESDAY, 1), citation);
}

/**
 * The nomination paper of a city office's first special election (the primary): issued from the
 * first working day of February (March in 2022), it carries the voters' signatures and is filed
 * with the clerk by 4:30 p.m. on the first Tuesday in June. The second special election takes no
 * paper of its own, and a contest before 2022 has no text read for it.
 */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { office, contest } = input;
  if (office.trackSet !== HI_MUNI_NONPARTISAN) {
    throw new RangeError(`hi municipal: unknown track set ${office.trackSet}`);
  }
  if (office.schedule === HI_MUNI_NEIGHBORHOOD) {
    return neighborhoodTracks(contest, holidays);
  }
  if (
    !CITY_SCHEDULES.includes(office.schedule) ||
    contest.kind !== 'primary' ||
    contest.date < IN_FORCE_2022 ||
    contest.date !== primaryDate(yearOf(contest.date))
  ) {
    return [];
  }
  const opens = papersAvailable(contest.date, holidays);
  const closes = filingDeadline(contest.date);
  const fee =
    office.officeTypeId === 'mayor'
      ? computed({ kind: 'fixed' as const, cents: MAYOR_FEE_CENTS }, FEE_MAYOR)
      : computed({ kind: 'fixed' as const, cents: OTHER_FEE_CENTS }, FEE_OTHER);
  return [
    {
      track: 'nonpartisan',
      opensOn: opens,
      closesOn: closes,
      closesTime: computed(FOUR_THIRTY, closes.citation),
      petitionOpens: opens,
      petitionDue: closes,
      fee,
      signatures: computed({ kind: 'fixed', count: SIGNERS_REQUIRED }, SIGNERS),
      alternatives: [
        {
          kind: 'petition_in_lieu_of_fee',
          signatures: computed(
            { kind: 'percent_of_registered', percent: INDIGENT_PETITION_PERCENT },
            INDIGENT_PETITION,
          ),
        },
      ],
      whereToFile: computed('Honolulu Elections Division', WHERE_TO_FILE),
      withdrawalDeadline: computed(addDays(closes.value, 1), WITHDRAWAL),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps; the signatures are on the nomination
// paper, which is due on its track's `petitionDue`, so no step moves.

/** The office types whose run plan this part answers. */
export const HI_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council', 'city-officer'] as const;

function noteOf(citation: Citation) {
  return {
    quote: citation.quote,
    sourceUrl: citation.sourceUrl,
    ruleCitation: citation.citation,
  };
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(HI_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind !== 'nonpartisan' ||
    on < IN_FORCE_2022
  ) {
    return null;
  }
  if (officeTypeId === 'city-officer') {
    const notes: Partial<Record<string, ReturnType<typeof noteOf>>> = {
      prepare_declaration: noteOf(NB_WHERE_TO_FILE),
      file_paperwork: noteOf(on >= '2026-12-18' ? NB_ONLINE_CLOSE_TIME : NB_CLOSES),
      confirm_on_ballot: noteOf(NB_UNCONTESTED),
    };
    return {
      state: 'HI',
      validFrom: on >= '2026-12-18' ? '2026-12-18' : IN_FORCE_2022,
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
  return {
    state: 'HI',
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

/** Hawaii's municipal family: the City and County of Honolulu's elections and nomination papers. */
export const hiMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [HI_MUNI_MAYOR, HI_MUNI_COUNCIL_ODD, HI_MUNI_COUNCIL_EVEN, HI_MUNI_NEIGHBORHOOD],
  trackSets: [HI_MUNI_NONPARTISAN],
  runPlanOfficeTypes: [...HI_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  // The certification section (HRS § 11-155) gives no computable date: none (D-322).
  certificationDate: () => null,
  runPlan,
};
