// Delaware's municipal family part (D-950): the City of Wilmington's mayor, council and treasurer,
// elected at the general election of every fourth year (Wilmington City Charter § 2-101), whose
// registration and elections "shall in all respects be conducted in conformity with the provisions
// governing general elections" (15 Del. C. § 7521): the September primary and the party filing of
// the second Tuesday in July (§ 3101), the unaffiliated candidate's declaration and petitions by
// September 1 (§ 3002), and the write-in declaration (§ 3402); and every other municipality, whose
// election date, offices and terms are its charter's (§ 7550(h)) and so give no computed contest
// (D-330). The run plans of the family's office types.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  FRIDAY,
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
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

const STATE = 'DE';

/** Wilmington's offices: the general election of every fourth year and its September primary. */
export const DE_MUNI_WILMINGTON = 'de_muni_wilmington';
/** A municipality whose charter sets its election: no computed contest (D-330). */
export const DE_MUNI_CHARTER = 'de_muni_charter';
/** Wilmington's tracks: the party filing, the unaffiliated petition and the write-in declaration. */
export const DE_MUNI_WILMINGTON_TRACKS = 'de_muni_wilmington';
/** A charter municipality's tracks: its charter's, none computed. */
export const DE_MUNI_CHARTER_TRACKS = 'de_muni_charter';

/** The office types whose run plan this part answers. */
export const DE_MUNI_RUN_PLAN_OFFICE_TYPES: readonly string[] = [
  'mayor',
  'city-council',
  'city-officer',
];

const CHAPTER_1 = 'https://delcode.delaware.gov/title15/c001/index.html';
const CHAPTER_30 = 'https://delcode.delaware.gov/title15/c030/index.html';
const CHAPTER_31 = 'https://delcode.delaware.gov/title15/c031/sc01/index.html';
const CHAPTER_34 = 'https://delcode.delaware.gov/title15/c034/index.html';
const CHAPTER_80 = 'https://delcode.delaware.gov/title15/c080/sc01/index.html';
/** A Wilmington City Council resolution of February 19, 2026 that sets out Charter § 2-101. */
const CHARTER_2_101 =
  'https://www.wilmingtoncitycouncil.com/wp-content/uploads/2025/12/A-Resolution-Amending-City-Charter-Section-2-101-re-Special-Elections-for-Council-Vacancies-snd-2.pdf';
/** The Department of Elections' 2016 election calendar: § 3402(c) before 82 Del. Laws c. 170. */
const CALENDAR_2016 =
  'https://elections.delaware.gov/public/calendar/pdfs/2016ElectionCalendar.pdf';

/** Contests and tracks serve 2016 and later: the earliest calendar the fixtures reproduce. */
const SERVED_FROM: IsoDate = '2016-01-01';
const FIRST_YEAR = 2016;
const LAST_YEAR = 2100;
/** 82 Del. Laws c. 170, approved July 30, 2019, in force on enactment: § 3402(c) on September 20. */
const WRITE_IN_SEPTEMBER_20_FROM: IsoDate = '2019-07-30';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const GENERAL_ELECTION = cite(
  'Wilmington City Charter § 2-101',
  CHARTER_2_101,
  'At the general election to be held on the Tuesday next after the first Monday in November, 1968, and on the same day in every fourth year thereafter on which general elections are held,',
);
const PRIMARY_DAY = cite(
  '15 Del. C. § 3101(3)',
  CHAPTER_31,
  'Primary elections for all political parties shall be conducted on the second Tuesday after the first Monday in September.',
);
const FILING_DAY = cite(
  '15 Del. C. § 3101(1)',
  CHAPTER_31,
  'Notification of candidacy shall be on or before 12:00 noon of the second Tuesday in July.',
);
const WITHDRAWAL_DAY = cite(
  '15 Del. C. § 3101(2)',
  CHAPTER_31,
  'Such notification of candidacy may be withdrawn on or before 4:30 p.m. on the first Friday after the second Tuesday in July. In the event the first Friday after the second Tuesday in July is a legal holiday, then the final day to withdraw is the next day which is not a Saturday, Sunday, or a legal holiday.',
);
const WHERE_TO_FILE_PRIMARY = cite(
  '15 Del. C. § 3106(a)(2)',
  CHAPTER_31,
  'All candidates for county or countywide office, members of the General Assembly, or municipal office for any municipality holding its election at the time of the general election shall notify the county chair, or the county chair’s designee, in writing, or the city chair, or the city chair’s designee, if applicable for municipal candidates, of their respective political party in their county of residence on forms prescribed by the State Election Commissioner on or before the deadline under § 3101(1) of this title.',
);
const INDIGENCY_PETITION = cite(
  '15 Del. C. § 3103(d)',
  CHAPTER_31,
  'A person who establishes indigency to the Commissioner may, in lieu of the filing fee, present a nomination petition by the deadline for notification of candidacy, in a form prescribed by the State Election Commissioner, bearing the signatures, in the manner hereinafter prescribed, of 1% of the persons who, at the time such petition is presented, are registered voters in all of the election districts in which such candidate would appear on the ballot.',
);
const UNAFFILIATED_DAY = cite(
  '15 Del. C. § 3002(b)',
  CHAPTER_30,
  'A candidate may not be listed as an unaffiliated candidate on any general election ballot unless the candidate files, on forms promulgated by the State Election Commissioner, on or before the close of the official business day on September 1 of the general election year, a sworn declaration with the State Election Commissioner, if a statewide candidate, or the Department office for the county where the candidate resides, if a nonstatewide candidate',
);
const UNAFFILIATED_SIGNATURES = cite(
  '15 Del. C. § 3002(b)',
  CHAPTER_30,
  'By September 1 of a general election year, the candidate shall file nominating petitions, as prescribed in this chapter, signed by not less than 1% of the total number of voters registered, as of December 31 of the year immediately preceding the general election year in the State, or if a nonstatewide candidate, of those voters registered to vote for that office which such individual seeks.',
);
const UNAFFILIATED_PETITION_OPENS = cite(
  '15 Del. C. § 3002(d)',
  CHAPTER_30,
  'Such petition shall be circulated and executed between January 1 and July 15 of the year in which the general election is held.',
);
const DEADLINE_ROLL = cite(
  '15 Del. C. § 102',
  CHAPTER_1,
  'Except for deadlines that are specifically set on a Saturday, Sunday or a holiday, all deadlines in this title that fall on a Saturday, Sunday or holiday shall be the next official business day at 4:30 p.m.',
);
/** § 3402(c) before 82 Del. Laws c. 170: cited to the Department's calendar that names the section. */
const WRITE_IN_SEPTEMBER_30 = cite(
  '15 Del. C. § 3402(c) (before 82 Del. Laws c. 170)',
  CALENDAR_2016,
  'September 30, 2016 at 4:30 p.m. DEADLINE to file a Write In Candidate Declaration Form for Statewide Offices with the State Election Commissioner and for all other candidates with the Department of Elections. 3402(c)',
  SERVED_FROM,
  daysBefore(WRITE_IN_SEPTEMBER_20_FROM, 1),
);
const WRITE_IN_SEPTEMBER_20 = cite(
  '15 Del. C. § 3402(c)',
  CHAPTER_34,
  'A person shall declare as a write-in candidate for an office by filing a Write-in Candidate Declaration with the State Election Commissioner for a statewide office or the Department office for the county in which the election is to be held for General Assembly, county, or City of Wilmington offices no later than 4:30 p.m. on September 20 in the year of a general election. If September 20 is a Saturday, Sunday, or holiday, the declaration must be filed no later than 4:30 p.m. on the next day that is not a Saturday, Sunday, or holiday.',
  WRITE_IN_SEPTEMBER_20_FROM,
);
const WRITE_IN_WITHDRAWAL = cite(
  '15 Del. C. § 3402(i)',
  CHAPTER_34,
  'A declared write-in candidate may withdraw that candidate’s candidacy by filing a withdrawal form with the office at which that candidate filed the candidate’s Write-in Candidate Declaration no later than 15 days prior to the date of the election.',
);

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_YEAR || year > LAST_YEAR) {
    throw new RangeError(`${STATE}: no municipal rules for ${String(year)}`);
  }
}

/** Wilmington elects in every fourth year from 1968 (Charter § 2-101): the leap years. */
const isWilmingtonYear = (year: number): boolean => (year - 1968) % 4 === 0;

/** The major parties, whose primaries Chapter 31 holds (15 Del. C. § 3101A). */
const PRIMARY_PARTIES: readonly string[] = ['democratic', 'republican'];

/** The second Tuesday after the first Monday in September (§ 3101(3)). */
function primaryDay(year: number): IsoDate {
  const firstMonday = nthWeekdayOfMonth(year, 9, MONDAY, 1);
  return addDays(firstWeekdayAfter(firstMonday, TUESDAY), 7);
}

function wilmingtonContests(year: number): readonly ContestOut[] {
  assertServed(year);
  if (!isWilmingtonYear(year)) {
    return [];
  }
  const primary = primaryDay(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      // § 3107: a plurality in the party's primary makes the party's nominee, not an officer.
      electsOutright: false,
    })),
    {
      date: novemberElectionDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_ELECTION,
      electsOutright: true,
    },
  ];
}

// --- tracks ---

const NOON = '12:00';
const HALF_FOUR = '16:30';

function emptyTrack(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

const CITY_CHAIR =
  'The city chair of the candidate’s party, with the filing fee to the Department of Elections office for New Castle County';
const COUNTY_OFFICE = 'The Department of Elections office for New Castle County';

/**
 * The party filing: notice by noon on the second Tuesday in July (§ 3101(1)), withdrawal by the
 * first Friday after (§ 3101(2)). The fee is the one the party's city executive committee sets, at
 * most 1% of the term's salary (§ 3103(a)(3) and (b)): no amount is computed.
 */
function partyFiling(year: number, holidays: StateHolidays): TrackOut {
  const closes = nthWeekdayOfMonth(year, 7, TUESDAY, 2);
  const withdrawal = roll(firstWeekdayAfter(closes, FRIDAY), 'next_business_day', holidays(year));
  return {
    ...emptyTrack('party_primary', computed(closes, FILING_DAY)),
    closesTime: computed(NOON, FILING_DAY),
    // Party city executive committee sets the fee (§ 3103(a)(3), (b)).
    fee: null,
    signatures: computed({ kind: 'none' }, WHERE_TO_FILE_PRIMARY),
    alternatives: [
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: computed({ kind: 'percent_of_registered', percent: 1 }, INDIGENCY_PETITION),
      },
    ],
    whereToFile: computed(CITY_CHAIR, WHERE_TO_FILE_PRIMARY),
    withdrawalDeadline: computed(withdrawal, WITHDRAWAL_DAY),
  };
}

/** The unaffiliated candidate: declaration and petitions by September 1, moved by § 102. */
function unaffiliated(year: number, holidays: StateHolidays): TrackOut {
  const fixed = `${String(year)}-09-01`;
  const due = roll(fixed, 'next_business_day', holidays(year));
  const moved = due !== fixed;
  const closes = computed(due, moved ? DEADLINE_ROLL : UNAFFILIATED_DAY);
  return {
    ...emptyTrack('independent', closes),
    // § 102 states the hour only for a moved deadline; § 3002(b) says the close of business.
    closesTime: moved ? computed(HALF_FOUR, DEADLINE_ROLL) : null,
    petitionOpens: computed(`${String(year)}-01-01`, UNAFFILIATED_PETITION_OPENS),
    petitionDue: closes,
    fee: computed({ kind: 'none' }, UNAFFILIATED_DAY),
    signatures: computed({ kind: 'percent_of_registered', percent: 1 }, UNAFFILIATED_SIGNATURES),
    whereToFile: computed(COUNTY_OFFICE, UNAFFILIATED_DAY),
  };
}

/** The write-in declaration: September 30, then September 20 (§ 3402(c)), off a weekend or holiday. */
function writeIn(election: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(election);
  const before = election < WRITE_IN_SEPTEMBER_20_FROM;
  const citation = before ? WRITE_IN_SEPTEMBER_30 : WRITE_IN_SEPTEMBER_20;
  const fixed = `${String(year)}-09-${before ? '30' : '20'}`;
  const closes = computed(roll(fixed, 'next_business_day', holidays(year)), citation);
  return {
    ...emptyTrack('write_in', closes),
    closesTime: computed(HALF_FOUR, citation),
    fee: computed({ kind: 'none' }, citation),
    signatures: computed({ kind: 'none' }, citation),
    whereToFile: computed(COUNTY_OFFICE, citation),
    withdrawalDeadline: computed(daysBefore(election, 15), WRITE_IN_WITHDRAWAL),
  };
}

function wilmingtonTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  assertServed(year);
  if (!isWilmingtonYear(year)) {
    return [];
  }
  if (contest.kind === 'primary') {
    return [partyFiling(year, holidays)];
  }
  if (contest.kind === 'general') {
    return [unaffiliated(year, holidays), writeIn(contest.date, holidays)];
  }
  return [];
}

// --- run plans (PIPE-runplan-format, D-479) ---

type Note = NonNullable<RunPlanTemplateStep['note']>;

const REGISTRATION: Note = {
  quote:
    'A candidate shall establish a candidate committee. There shall only be 1 candidate committee for any candidate, although such candidate committee may have subcommittees.',
  sourceUrl: CHAPTER_80,
  ruleCitation: '15 Del. C. § 8003(a)',
};

/** The generic steps in the generic order, with the registration step after the declaration. */
function steps(): RunPlanTemplateStep[] {
  const step = (
    id: RunPlanTemplateStep['id'],
    when: RunPlanTemplateStep['when'],
    anchor: RunPlanTemplateStep['anchor'],
    formKinds: RunPlanTemplateStep['formKinds'],
    note: Note | null = null,
  ): RunPlanTemplateStep => ({
    id,
    when,
    anchor,
    offsetDays: 0,
    ruleCitation: null,
    formKinds,
    note,
  });
  return [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // § 8003 names no day for the candidate committee: no anchor.
    step('register_committee', 'always', null, ['finance_registration'], REGISTRATION),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ];
}

const RUN_PLAN_TRACKS: readonly (TrackKind | null)[] = ['party_primary', 'independent', 'write_in'];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !DE_MUNI_RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: steps(),
    // No section read states a notary's fee, a paid notice or a rule on campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  const { schedule } = input.office;
  if (schedule === DE_MUNI_WILMINGTON) {
    return wilmingtonContests(input.year);
  }
  if (schedule === DE_MUNI_CHARTER) {
    // § 7550(h): each charter's date and offices; left to the municipality's notices (D-330).
    assertServed(input.year);
    return [];
  }
  throw new RangeError(`${STATE} municipal: unknown schedule ${schedule}`);
}

function filingTracks(
  input: { readonly office: OfficeRef; readonly contest: ContestRef },
  holidays: StateHolidays,
): readonly TrackOut[] {
  const { trackSet } = input.office;
  if (trackSet === DE_MUNI_WILMINGTON_TRACKS) {
    return wilmingtonTracks(input.contest, holidays);
  }
  if (trackSet === DE_MUNI_CHARTER_TRACKS) {
    return [];
  }
  throw new RangeError(`${STATE} municipal: unknown track set ${trackSet}`);
}

/** Delaware's municipal family: Wilmington on the state calendar, every other municipality by charter. */
export const deMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [DE_MUNI_WILMINGTON, DE_MUNI_CHARTER],
  trackSets: [DE_MUNI_WILMINGTON_TRACKS, DE_MUNI_CHARTER_TRACKS],
  runPlanOfficeTypes: DE_MUNI_RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  // § 7521: the Department canvasses Wilmington's vote and certifies; no section read gives a day (D-322).
  certificationDate: () => null,
  runPlan,
};

export {
  DE_CHARTER_FILING_RULES,
  DE_MUNI_SOLICITATION_CITATION,
  DE_MUNI_WEEKEND_ROLL_CITATION,
  deMunicipalitySlug,
  deSolicitationNoticeDay,
  lookupDeCharterRule,
  lookupDeCharterRuleByUnitKey,
  resolveDeMunicipalFiling,
} from './charter-filing.ts';
export type {
  DeCharterDeadlineFormula,
  DeCharterFilingRule,
  DeSolicitationNoticeInput,
  DeSolicitationSeat,
  ResolvedDeMunicipalFiling,
} from './charter-filing.ts';
