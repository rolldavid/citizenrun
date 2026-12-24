// Pennsylvania's municipal family part (D-950): the officers of every city, borough, town and
// township, elected at the municipal election in November of odd years (25 P.S. § 2752) and
// nominated at the municipal primary on the third Tuesday of May (25 P.S. § 2754). A party
// candidate circulates and files nomination petitions with the county board of elections from the
// thirteenth to the tenth Tuesday before the primary (25 P.S. §§ 2868, 2873); a political body or
// minor party candidate files nomination papers from the tenth Wednesday before the primary to the
// deadline the Department of State publishes, August 1, moved off a weekend or holiday (25 P.S.
// § 2913, 1 Pa.C.S. § 1908). A unit whose home rule charter sets other offices is a local
// exception (D-330): the state default is given.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { PA_MUNI_FIRST_YEAR } from './cycle-data.ts';
import { paCountyCertification } from '../statutory-certification.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

/** The Election Code (Act of June 3, 1937, P.L.1333, No.320) on the General Assembly's site. */
const ELECTION_CODE = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1937/0/0320..HTM';
/** 1 Pa.C.S. § 1908 on the General Assembly's site. */
const STATUTORY_CONSTRUCTION =
  'https://www.palegis.us/statutes/consolidated/view-statute?txtType=HTM&ttl=01&div=0&chapter=19&section=8&subsctn=0&iFrame=true';
/** The Department of State's 2025 Municipal Election Calendar. */
const CALENDAR_2025 =
  'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/programs/voting-and-elections/running-for-office/2025/2025-municipal-election-calendar.pdf';

/**
 * Every sentence cited here stands as the Election Code's compiler's notes date its last amendment
 * (section 912.1 on November 27, 2019, the latest); the calendars the fixtures reproduce start in
 * 2021, so each is cited from the day after that amendment.
 */
const IN_FORCE = '2019-11-27';

/** The municipal primary and the municipal election of odd years. */
export const PA_MUNI_REGULAR = 'pa_muni_regular';
/** Borough, town and township officers: ten signers and no filing fee. */
export const PA_MUNI_BOROUGH_TOWNSHIP = 'pa_muni_borough_township';
/** Officers of a city of the third class: one hundred signers and a $25 fee. */
export const PA_MUNI_THIRD_CLASS_CITY = 'pa_muni_third_class_city';
/** Officers of a city of the first class (Philadelphia): a $100 fee. */
export const PA_MUNI_FIRST_CLASS_CITY = 'pa_muni_first_class_city';
/** An office whose city's class this family does not place: the windows, with no fee or count. */
export const PA_MUNI_OTHER = 'pa_muni_other';

const TRACK_SETS = [
  PA_MUNI_BOROUGH_TOWNSHIP,
  PA_MUNI_THIRD_CLASS_CITY,
  PA_MUNI_FIRST_CLASS_CITY,
  PA_MUNI_OTHER,
] as const;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: IN_FORCE, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Contests.

const MAY = 5;
/** The parties that nominate at the primary; a minor political party nominates by papers (§ 2872.2). */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

const MUNICIPAL_PRIMARY = cite(
  '25 P.S. § 2754',
  ELECTION_CODE,
  'There shall be a Municipal primary preceding each municipal election which shall be held on the third Tuesday of May in all odd-numbered years. Candidates for all offices to be filled at the ensuing municipal election shall be nominated at the Municipal primary.',
);
const MUNICIPAL_ELECTION = cite(
  '25 P.S. § 2752',
  ELECTION_CODE,
  'The municipal election shall be held biennially on the Tuesday next following the first Monday of November in each odd-numbered year. All judges of courts of record of the various judicial districts and counties, and all county, city, borough, township, ward, school district, poor district and election officers shall be elected at the municipal election.',
);

function isMunicipalYear(year: number): boolean {
  return Number.isInteger(year) && year % 2 === 1;
}

/** The third Tuesday of May of an odd year: the municipal primary (25 P.S. § 2754). */
export function municipalPrimaryDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, MAY, TUESDAY, 3);
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  if (input.office.schedule !== PA_MUNI_REGULAR) {
    throw new RangeError(`pa municipal: unknown schedule ${input.office.schedule}`);
  }
  const { office, year } = input;
  if (!isMunicipalYear(year)) {
    return [];
  }
  if (office.templateKey === 'philadelphia-council-district' && (year - 1991) % 4 !== 0) {
    return [];
  }
  if (office.jurisdictionKey != null) {
    const first = PA_MUNI_FIRST_YEAR.get(`${office.jurisdictionKey}|${office.templateKey}`);
    if (first !== undefined && (year - first) % 4 !== 0) {
      return [];
    }
  }
  const primary = municipalPrimaryDate(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: MUNICIPAL_PRIMARY,
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: MUNICIPAL_ELECTION,
      electsOutright: false,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// Nomination petitions (party candidates) and nomination papers (political bodies and minor
// political parties).

const PETITION_WINDOW = cite(
  '25 P.S. § 2868',
  ELECTION_CODE,
  'No nomination petition shall be circulated prior to the thirteenth Tuesday before the primary, and no signature shall be counted unless it bears a date affixed not earlier than the thirteenth Tuesday nor later than the tenth Tuesday prior to the primary.',
);
const PETITION_DUE = cite(
  '25 P.S. § 2873(d)',
  ELECTION_CODE,
  'All nomination petitions shall be filed on or before the tenth Tuesday prior to the primary.',
);
const PETITION_WHERE = cite(
  '25 P.S. § 2873(a)',
  ELECTION_CODE,
  'Nomination petitions in all other cases shall be filed with the county boards of election of the respective counties.',
);
const PETITION_WITHDRAWAL = cite(
  '25 P.S. § 2874',
  ELECTION_CODE,
  "Such withdrawals, to be effective, must be received in the office of the Secretary of the Commonwealth not later than 5 o'clock P. M. on the fifteenth day next succeeding the last day for filing nomination petitions in said office, and in the office of any county board of elections, not later than the ordinary closing hour of said office on the fifteenth day next succeeding the last day for filing nomination petitions in said office.",
);
const PAPERS_OPEN = cite(
  '25 P.S. § 2913(b)',
  ELECTION_CODE,
  'No nomination paper shall be circulated prior to the tenth Wednesday prior to the primary,',
);
/**
 * The last day for nomination papers is the Department's: the Election Code's own date (the second
 * Friday after the primary, 25 P.S. § 2913(c)) is not the one it publishes, so the date is cited
 * to the Department's calendar, which names the sections (the fallback of a calendar that states
 * the rule and its section).
 */
const PAPERS_DUE = cite(
  '25 P.S. §§ 2872.2 and 2911',
  CALENDAR_2025,
  'Last day to circulate and file nomination papers nominating minor political party candidates or political body candidates (including independent candidates) under the provisions of Sections 912.2 and 951 of the Election Code, 25 P.S. §§ 2872.2 and 2911.',
);
const PAPERS_ROLL = cite(
  '1 Pa.C.S. § 1908',
  STATUTORY_CONSTRUCTION,
  'Whenever the last day of any such period shall fall on Saturday or Sunday, or on any day made a legal holiday by the laws of this Commonwealth or of the United States, such day shall be omitted from the computation.',
);
const PAPERS_WHERE = cite(
  '25 P.S. § 2913(a)',
  ELECTION_CODE,
  'Nomination papers for all other candidates shall be filed with the county boards of elections of the respective counties.',
);
const PAPERS_WITHDRAWAL = cite(
  '25 P.S. § 2938(b)',
  ELECTION_CODE,
  'Such written withdrawals shall be filed with the Secretary of the Commonwealth or the county board of elections, as the case may be, not later than the ordinary closing hour of said office on the seventh day next succeeding the last day for filing nomination papers for said office.',
);
const PAPERS_FEE = cite(
  '25 P.S. § 2914',
  ELECTION_CODE,
  'Each nomination paper nominating a candidate or a group of candidates for office shall be accompanied by a certified check or money order drawn in the proper amount to cover the filing fees for each candidate nominated therein but in no case less than the sum of five dollars ($5.00),',
);
const LAST_DAY_ROLL = cite(
  '25 P.S. § 2603(e)',
  ELECTION_CODE,
  'Provided, however, That if the last day upon which any act may be done, paper filed, or notice given, shall fall on a Sunday or a legal holiday, the next following ordinary business day shall be considered as the last day for said purpose.',
);

const SIGNERS_OTHER = cite(
  '25 P.S. § 2872.1(36)',
  ELECTION_CODE,
  'All other public and party offices: Ten.',
);
const SIGNERS_THIRD_CLASS_CITY = cite(
  '25 P.S. § 2872.1(23)',
  ELECTION_CODE,
  'Public or party offices to be filled by a vote of the electors in cities of the third class at large: One hundred.',
);
const SIGNERS_FIRST_CLASS_AT_LARGE = cite(
  '25 P.S. § 2872.1(17)',
  ELECTION_CODE,
  'Public or party offices to be filled by a vote of the electors in cities of the first class at large: One thousand.',
);
const SIGNERS_FIRST_CLASS_DISTRICT = cite(
  '25 P.S. § 2872.1(31)',
  ELECTION_CODE,
  'Office of district council member in a city of the first class: Seven hundred fifty.',
);
const NO_FEE = cite(
  '25 P.S. § 2873(b.2)',
  ELECTION_CODE,
  'A filing fee shall not be paid for a nomination petition for any public office for which no compensation is provided by law, nor for any nomination petition for any public officer in any borough, town or township',
);
const FEE_THIRD_CLASS_CITY = cite(
  '25 P.S. § 2873(b.1)(4.1)',
  ELECTION_CODE,
  'If for nonschool board offices for any third class city official, the sum of twenty-five dollars ($25.00).',
);
const FEE_FIRST_CLASS_CITY = cite(
  '25 P.S. § 2873(b.1)(4)',
  ELECTION_CODE,
  'If for the offices of Senator or Representative in the General Assembly, for any office to be filled by the electors of an entire county, for the office of district councilman in a city of the first class and for any office other than school district office to be filled by the electors of an entire city, the sum of one hundred dollars ($100.00), except as provided in paragraph 4.1.',
);

/** Thirteen and ten Tuesdays before the primary (25 P.S. § 2868). */
const THIRTEENTH_TUESDAY_DAYS = 91;
const TENTH_TUESDAY_DAYS = 70;
/** The tenth Wednesday before a Tuesday primary (25 P.S. § 2913(b)). */
const TENTH_WEDNESDAY_DAYS = 69;
/** The fifteenth day after the petitions' last day (25 P.S. § 2874). */
const PETITION_WITHDRAWAL_DAYS = 15;
/** The seventh day after the papers' last day (25 P.S. § 2938(b)). */
const PAPERS_WITHDRAWAL_DAYS = 7;
/** August 1: the Department's last day for nomination papers. */
const AUGUST = '08';
const PAPERS_DUE_DAY = '01';

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The calendar of `year` with the holidays of the year after it. */
function rollCalendar(holidays: StateHolidays, year: number): HolidayCalendar {
  const now = holidays(year);
  return { ...now, holidays: [...now.holidays, ...holidays(year + 1).holidays] };
}

/** A last day on a Sunday or a legal holiday moves to the next business day (§ 2603(e)). */
function lastDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', rollCalendar(holidays, yearOf(d)));
}

/** The Department's August 1, moved off a Saturday, Sunday or holiday (1 Pa.C.S. § 1908). */
export function papersDueDate(year: number, holidays: StateHolidays): IsoDate {
  return roll(
    `${String(year)}-${AUGUST}-${PAPERS_DUE_DAY}`,
    'next_business_day',
    rollCalendar(holidays, year),
  );
}

type Terms = {
  readonly signatures: Computed<SignatureRule> | null;
  readonly petitionFee: Computed<FeeRule> | null;
  readonly paperFee: Computed<FeeRule> | null;
};

function firstClassCitySignatures(office: OfficeRef): Computed<SignatureRule> | null {
  if (
    office.officeTypeId === 'mayor' ||
    office.templateKey === 'philadelphia-mayor' ||
    office.templateKey === 'philadelphia-council-at-large'
  ) {
    return computed({ kind: 'fixed', count: 1000 }, SIGNERS_FIRST_CLASS_AT_LARGE);
  }
  if (office.templateKey === 'philadelphia-council-district') {
    return computed({ kind: 'fixed', count: 750 }, SIGNERS_FIRST_CLASS_DISTRICT);
  }
  return null;
}

function termsOf(office: OfficeRef): Terms {
  switch (office.trackSet) {
    case PA_MUNI_BOROUGH_TOWNSHIP:
      return {
        signatures: computed({ kind: 'fixed', count: 10 }, SIGNERS_OTHER),
        petitionFee: computed({ kind: 'none' }, NO_FEE),
        // A paper's fee is the petition's for the office, and never less than $5 (§ 2914).
        paperFee: computed({ kind: 'fixed', cents: 500 }, PAPERS_FEE),
      };
    case PA_MUNI_THIRD_CLASS_CITY:
      return {
        signatures: computed({ kind: 'fixed', count: 100 }, SIGNERS_THIRD_CLASS_CITY),
        petitionFee: computed({ kind: 'fixed', cents: 2500 }, FEE_THIRD_CLASS_CITY),
        paperFee: computed({ kind: 'fixed', cents: 2500 }, FEE_THIRD_CLASS_CITY),
      };
    case PA_MUNI_FIRST_CLASS_CITY:
      return {
        signatures: firstClassCitySignatures(office),
        petitionFee: computed({ kind: 'fixed', cents: 10000 }, FEE_FIRST_CLASS_CITY),
        paperFee: computed({ kind: 'fixed', cents: 10000 }, FEE_FIRST_CLASS_CITY),
      };
    case PA_MUNI_OTHER:
      return { signatures: null, petitionFee: null, paperFee: null };
    default:
      throw new RangeError(`pa municipal: unknown track set ${office.trackSet}`);
  }
}

function partyTrack(contest: ContestRef, terms: Terms, holidays: StateHolidays): TrackOut {
  const opens = computed(daysBefore(contest.date, THIRTEENTH_TUESDAY_DAYS), PETITION_WINDOW);
  const unrolledDue = daysBefore(contest.date, TENTH_TUESDAY_DAYS);
  const due = lastDay(unrolledDue, holidays);
  return {
    track: 'party_primary',
    opensOn: opens,
    closesOn: computed(due, due === unrolledDue ? PETITION_DUE : LAST_DAY_ROLL),
    closesTime: null, // "the ordinary closing hour" of the county board: no hour is stated
    petitionOpens: opens,
    petitionDue: computed(due, PETITION_WINDOW),
    fee: terms.petitionFee,
    signatures: terms.signatures,
    alternatives: [],
    whereToFile: computed('the county board of elections', PETITION_WHERE),
    withdrawalDeadline: computed(
      lastDay(addDays(due, PETITION_WITHDRAWAL_DAYS), holidays),
      PETITION_WITHDRAWAL,
    ),
  };
}

function independentTrack(contest: ContestRef, terms: Terms, holidays: StateHolidays): TrackOut {
  const year = yearOf(contest.date);
  const primary = municipalPrimaryDate(year);
  const opens = computed(daysBefore(primary, TENTH_WEDNESDAY_DAYS), PAPERS_OPEN);
  const unrolled = `${String(year)}-${AUGUST}-${PAPERS_DUE_DAY}`;
  const dueDate = papersDueDate(year, holidays);
  const due = computed(dueDate, dueDate === unrolled ? PAPERS_DUE : PAPERS_ROLL);
  return {
    track: 'independent',
    opensOn: opens,
    closesOn: due,
    closesTime: null,
    petitionOpens: opens,
    petitionDue: due,
    fee: terms.paperFee,
    // Two per centum of the largest vote for any officer at the district's last election, and no
    // fewer than a party candidate's (§ 2911(b)): no signature rule expresses that base.
    signatures: null,
    alternatives: [],
    whereToFile: computed('the county board of elections', PAPERS_WHERE),
    withdrawalDeadline: computed(
      lastDay(addDays(dueDate, PAPERS_WITHDRAWAL_DAYS), holidays),
      PAPERS_WITHDRAWAL,
    ),
  };
}

/**
 * A party candidate files petitions for the primary of the candidate's party; a political body's
 * or minor party's candidate files papers for the municipal election. Write-in votes need no
 * paper, so no write-in track is given.
 */
function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const terms = termsOf(input.office);
  const { contest } = input;
  if (!isMunicipalYear(yearOf(contest.date))) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyTrack(contest, terms, holidays)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(contest, terms, holidays)];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps; petitions and papers are both filed
// with the county board of elections.

/** The office types whose run plan this part answers. */
export const PA_MUNI_RUN_PLAN_TYPES = [
  'mayor',
  'city-council',
  'township-board',
  'city-officer',
  'township-officer',
] as const;
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['party_primary', 'independent'];

function runPlanTemplate(): RunPlanTemplate {
  return {
    state: 'PA',
    validFrom: IN_FORCE,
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

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !(PA_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    kind === null ||
    !RUN_PLAN_TRACKS.includes(kind) ||
    on < IN_FORCE
  ) {
    return null;
  }
  return runPlanTemplate();
}

/** Pennsylvania's municipal family: the municipal elections and their petitions and papers. */
export const paMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [PA_MUNI_REGULAR],
  trackSets: [...TRACK_SETS],
  runPlanOfficeTypes: [...PA_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate: ({ contest }) => paCountyCertification(contest),
  runPlan,
};
