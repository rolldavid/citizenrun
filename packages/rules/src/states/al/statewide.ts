// Alabama's statewide family part (D-950): the Governor, the Lieutenant Governor, the Attorney
// General, the Secretary of State, the State Treasurer, the State Auditor, the Commissioner of
// Agriculture and Industries, the Public Service Commission, both houses of the Legislature and the
// state's seats in Congress, and the member-elected trustees of the Teachers' and Employees'
// Retirement Systems.
// The executive officers are elected in 1902 and every fourth year after (Const. § 114), the
// Legislature in 1906 and every fourth year after (Const. § 46), the seats in Congress every even
// year (2 U.S.C. 7), the commission's president in 1940 and every fourth year until 2028 and its two
// associates in 1942 and every fourth year until 2026 (§ 37-1-3(a)(2) as amended in 2026); from 2028
// a commissioner for each congressional district serves six years, the Seventh District's elected
// first in 2028 and the Second's in 2030, the others in years the Act leaves to the Secretary of
// State and the Governor (§ 37-1-3(b)(3), (c)). Each
// party nominates at the primary: the first Tuesday in March in a presidential year, otherwise the
// fourth Tuesday in May, and from Act 2025-283 the Tuesday in May before Memorial Day
// (§ 17-13-3(a), (b)); the runoff is the fourth Tuesday after it, except in 2024, when Act 2023-501
// set the third Tuesday in April. A party candidate files a declaration of candidacy with the party's
// state chair by 5 p.m. on the 116th day before the primary (§ 17-13-5(a)); an independent files a
// petition with the Secretary of State by 5 p.m. on the day of the primary (§ 17-9-3(a)(3)). The
// Code's own pages do not open without scripts and its data service refused the pipeline's agent,
// so the filing rules are cited to the Secretary of State's calendars and guides, which name each
// section, and the dates of elections to the Constitution and to the enrolled acts.
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { MONDAY, TUESDAY, addDays, nthWeekdayOfMonth, novemberElectionDay } from '../../dates.ts';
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

const STATE = 'AL';

/** The executive officers and the Legislature: every fourth year from 1902 and 1906. */
export const AL_QUADRENNIAL = 'al_quadrennial';
/** The seats in Congress: every even year. */
export const AL_BIENNIAL = 'al_biennial';
/** The Public Service Commission: each seat in the years its section fixes. */
export const AL_PSC = 'al_psc';
/** A party's declaration of candidacy and an independent's petition. */
export const AL_PARTISAN = 'al_partisan';
/**
 * The member-elected trustees of the Teachers' and Employees' Retirement Systems: elected by a
 * ballot of the system's members that its Board of Control conducts by its own rules (§§ 16-25-19,
 * 36-27-23), so no contest and no filing track.
 */
export const AL_PENSION_BOARD = 'al_pension_board';

/** The parties that held the 2026 primary. */
export const AL_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plan this part answers. */
export const AL_STATEWIDE_RUN_PLAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'utility-commission',
  'state-senate',
  'state-house',
] as const;

const LEGISLATURE_TYPES: ReadonlySet<string> = new Set(['state-senate', 'state-house']);

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const EXECUTIVE_FIRST = 1902;
const EVERY_FOURTH = 4;
const PSC_PRESIDENT_FIRST = 1940;
const PSC_PRESIDENT_LAST = 2024;
const PSC_ASSOCIATES_FIRST = 1942;
const PSC_ASSOCIATES_LAST = 2026;
/** A district commissioner elected after 1 June 2026 serves six years (§ 37-1-3(c)). */
const PSC_DISTRICT_EVERY = 6;
const PSC_DISTRICT_7_FIRST = 2028;
const PSC_DISTRICT_2_FIRST = 2030;
/** The declaration of candidacy is due on the 116th day before the primary. */
const DECLARATION_DAYS_BEFORE = 116;
const RUNOFF_DAYS_AFTER = 28;
/** The Tuesday in May before Memorial Day, the last Monday in May. */
const TUESDAY_BEFORE_MONDAY = 6;
const CANVASS_DAYS_AFTER = 22;
const FIVE_PM = '17:00';
const RULES_FROM: IsoDate = '2022-01-01';
/** Act 2025-283 took effect when the Governor signed it. */
const ACT_2025_283_FROM: IsoDate = '2025-05-06';
const RUNOFF_2024_YEAR = 2024;
const MARCH = 3;
const APRIL = 4;
const MAY = 5;

const SOS = 'https://www.sos.alabama.gov/sites/default/files';
const AL_ADMIN_CALENDAR_2024 = `${SOS}/election-2024/2024AdminCalendar.pdf`;
/** The Secretary of State's Administrative Calendar of the 2026 statewide election. */
export const AL_ADMIN_CALENDAR_2026 = `${SOS}/election-2026/AdminCalendar%20-2026.pdf`;
/** The Secretary of State's 2026 Independent Candidate Ballot Access sheet. */
const INDEPENDENT_2026 = `${SOS}/election-2026/2026%20Independent%20Candidate%20Ballot%20Access.pdf`;
/** The Secretary of State's 2026 FCPA Candidate Filing Guide. */
const FILING_GUIDE_2026 = `${SOS}/election-2026/2026CandidateFilingGuide.pdf`;
const ACTS = 'https://alison.legislature.state.al.us/files/pdf/SearchableInstruments';
/** Act 2025-283 (2025 Regular Session HB258), enrolled. */
const ACT_2025_283 = `${ACTS}/2025RS/HB258-enr.pdf`;
/** 2025 Regular Session HB258 as introduced, whose synopsis states the law it changed. */
const HB258_INTRODUCED = `${ACTS}/2025RS/HB258-int.pdf`;
/** Act 2023-501 (2023 Regular Session HB339), enrolled. */
const ACT_2023_501 = `${ACTS}/2023RS/HB339-enr.pdf`;
/** The Power to the People Act (2026 Regular Session HB475), enrolled. */
const PSC_ACT_2026 = `${ACTS}/2026RS/HB475-enr.pdf`;
/** The Constitution of Alabama of 2022, statewide provisions, as the Legislature publishes it. */
const CONSTITUTION =
  'https://alison.legislature.state.al.us/files/pdf/lsa/proposed-constitution/2022-constitution-statewide.pdf';
const US_CODE_2_7 =
  'https://www.govinfo.gov/content/pkg/USCODE-2023-title2/html/USCODE-2023-title2-chap1-sec7.htm';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom = RULES_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

const PRIMARY_WITHDRAWAL_76 = cite(
  'Ala. Code § 17-6-21(c)',
  AL_ADMIN_CALENDAR_2024,
  'The deadline for persons who do not wish to accept nomination in a primary is 76 days before the date of the election. [§ 17-6-21(c)]',
  RULES_FROM,
  '2024-12-31',
);
const PRIMARY_WITHDRAWAL_71 = cite(
  'Ala. Code § 17-6-21(c)',
  AL_ADMIN_CALENDAR_2026,
  'The deadline for persons who do not wish to accept nomination in a primary is 71 days before the date of the election. [§ 17-6-21(c)]',
  '2025-01-01',
);
const GENERAL_WITHDRAWAL_71 = cite(
  'Ala. Code § 17-6-21(c)',
  AL_ADMIN_CALENDAR_2026,
  'The last day candidates can withdraw their name from ballot is 71 days before the date of the election. [§ 17-6-21(c)]',
  '2025-01-01',
);

const PRESIDENTIAL_PRIMARY = cite(
  'Ala. Code § 17-13-3(b)',
  ACT_2025_283,
  '(b) In years in which a presidential primary is conducted, the primary election shall be the first Tuesday in March.',
);
const MAY_PRIMARY = cite(
  'Ala. Code § 17-13-3(a), as amended by Act 2025-283',
  ACT_2025_283,
  'to change the primary election in off-presidential years to the Tuesday in May preceding Memorial Day.',
  ACT_2025_283_FROM,
);
const MAY_PRIMARY_BEFORE = cite(
  'Ala. Code § 17-13-3(a) (before Act 2025-283)',
  HB258_INTRODUCED,
  'Under existing law, the primary in off-presidential years is held on the fourth Tuesday in May.',
  RULES_FROM,
  '2025-05-05',
);
const RUNOFF = cite(
  'Ala. Code § 17-13-3(a)',
  ACT_2025_283,
  'When necessary, as provided in this chapter, a second or runoff primary election shall be held on the fourth Tuesday following the primary election.',
);
const RUNOFF_2024 = cite(
  'Act 2023-501, § 1(b)',
  ACT_2023_501,
  '(b) For purposes of subsection (a) of Section 17-13-3, Code of Alabama 1975, and notwithstanding any other law to the contrary, the second or runoff primary election shall be held on the third Tuesday in April.',
  '2024-01-01',
  '2024-12-31',
);
const EXECUTIVE_ELECTION = cite(
  'Ala. Const. § 114',
  CONSTITUTION,
  'of state, state treasurer, and commissioner of agriculture and industries shall be elected by the qualified electors of the state at the same time and places appointed for the election of members of the legislature in the year nineteen hundred and two, and in every fourth year thereafter.',
);
const LEGISLATURE_ELECTION = cite(
  'Ala. Const. § 46(a)',
  CONSTITUTION,
  'In the year nineteen hundred and six, and in every fourth year thereafter, all the senators and representatives shall be elected.',
);
const FEDERAL_GENERAL = cite(
  '2 U.S.C. 7',
  US_CODE_2_7,
  'The Tuesday next after the 1st Monday in November, in every even numbered year, is established as the day for the election, in each of the States and Territories of the United States, of Representatives and Delegates to the Congress commencing on the 3d day of January next thereafter.',
);
const PSC_PRESIDENT = cite(
  'Ala. Code § 37-1-3(a)(2), as amended by the Power to the People Act (2026)',
  PSC_ACT_2026,
  'At the general election held in November 1940, and every four years thereafter until the general election held in November 2028, a president of the commission shall be elected by the qualified electors of this state;',
);
const PSC_ASSOCIATES = cite(
  'Ala. Code § 37-1-3(a)(2), (b)(3)a., as amended by the Power to the People Act (2026)',
  PSC_ACT_2026,
  'and at the general election to be held in the state on the first Tuesday after the first Monday held in November, 1942, and every four years thereafter until the general election held in November 2026, two associates, who, with the president, shall constitute the commission, shall be elected by the qualified electors of the state.',
);
const PSC_DISTRICT_7 = cite(
  'Ala. Code § 37-1-3(b)(3)b., (c), as amended by the Power to the People Act (2026)',
  PSC_ACT_2026,
  'b. At the general election held in November 2028, one commissioner shall be elected to replace the commissioner previously known as president of the commission and two commissioners shall be elected to replace the two commissioners who were appointed to serve a two-year term. The commissioners shall be elected by congressional districts, including one commissioner who must represent the Seventh Congressional District.',
);
const PSC_DISTRICT_2 = cite(
  'Ala. Code § 37-1-3(b)(3)c., (c), as amended by the Power to the People Act (2026)',
  PSC_ACT_2026,
  'c. At the general election held in November 2030, two commissioners shall be elected to replace the two commissioners who were appointed to serve a four-year term. The commissioners shall be elected by congressional districts, including one commissioner who must represent the Second Congressional District.',
);
const DECLARATION = cite(
  'Ala. Code § 17-13-5(a)',
  AL_ADMIN_CALENDAR_2026,
  'Candidates seeking nomination by a party primary must file declaration of candidacy with state party chairman (if seeking federal, state, circuit, district, or legislative office) or county party chairman (if seeking county office) no later than this day by 5 PM; 116 days before the election. [§ 17-13-5(a)]',
);
const PETITION = cite(
  'Ala. Code § 17-9-3(a)(3)',
  AL_ADMIN_CALENDAR_2026,
  'The last day to file petitions with probate judge for county offices and with Secretary of State for other offices to obtain ballot access as an independent candidate is no later than 5 PM on the day of the primary election. [§ 17-9-3(a)(3)]',
);
const NO_FEE = cite(
  'Ala. Code § 17-9-3 (Secretary of State, 2026 Independent Candidate Ballot Access)',
  INDEPENDENT_2026,
  'There is no qualifying fee.',
);
const PETITION_SIGNERS = cite(
  'Ala. Code § 17-9-3(a)(3) (Secretary of State, 2026 Independent Candidate Ballot Access)',
  INDEPENDENT_2026,
  'The number of valid signatures on the petition must equal or exceed at least 3 percent of the qualified electors who cast ballots for the office of governor in the last general election in the political jurisdiction for which the independent candidate is seeking ballot access: statewide, countywide, or district.',
);
const PETITION_WITH_SECRETARY = cite(
  'Ala. Code § 17-9-3 (Secretary of State, 2026 Independent Candidate Ballot Access)',
  INDEPENDENT_2026,
  'Petitions for state and federal offices must be filed in the Elections Division of the Office of the Secretary of State',
);
const CANVASS = cite(
  'Ala. Code § 17-12-17',
  AL_ADMIN_CALENDAR_2026,
  'The last day for the Governor, Secretary of State, and Attorney General to canvass election returns required by law to be sent to Secretary of State is within 22 days after the election. (§ 17-12-17)',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no statewide rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function isPresidentialYear(year: number): boolean {
  return year % EVERY_FOURTH === 0;
}

/** The primary of an even year (§ 17-13-3(a), (b)). */
export function alPrimary(year: number): Computed<IsoDate> {
  if (isPresidentialYear(year)) {
    return { value: nthWeekdayOfMonth(year, MARCH, TUESDAY, 1), citation: PRESIDENTIAL_PRIMARY };
  }
  const memorialDay = nthWeekdayOfMonth(year, MAY, MONDAY, -1);
  const amended = addDays(memorialDay, -TUESDAY_BEFORE_MONDAY);
  if (amended >= ACT_2025_283_FROM) {
    return { value: amended, citation: MAY_PRIMARY };
  }
  return { value: nthWeekdayOfMonth(year, MAY, TUESDAY, 4), citation: MAY_PRIMARY_BEFORE };
}

/** The runoff: the fourth Tuesday after the primary; the third Tuesday in April of 2024. */
function runoffOf(year: number, primary: IsoDate): Computed<IsoDate> {
  if (year === RUNOFF_2024_YEAR) {
    return { value: nthWeekdayOfMonth(year, APRIL, TUESDAY, 3), citation: RUNOFF_2024 };
  }
  return { value: addDays(primary, RUNOFF_DAYS_AFTER), citation: RUNOFF };
}

function contest(
  date: IsoDate,
  kind: ContestOut['kind'],
  party: string | null,
  dateCitation: Citation,
): ContestOut {
  return { date, kind, party, dateCitation, electsOutright: false };
}

/** An even year's contests: each party's primary, each party's runoff and the November election. */
function cycle(year: number, general: Citation): readonly ContestOut[] {
  const primary = alPrimary(year);
  const runoff = runoffOf(year, primary.value);
  return [
    ...AL_PRIMARY_PARTIES.map((party) =>
      contest(primary.value, 'primary', party, primary.citation),
    ),
    ...AL_PRIMARY_PARTIES.map((party) =>
      contest(runoff.value, 'primary_runoff', party, runoff.citation),
    ),
    contest(novemberElectionDay(year), 'general', null, general),
  ];
}

type CommissionSeat = {
  readonly first: number;
  readonly every: number;
  readonly last: number;
  readonly citation: Citation;
};

/**
 * Each commission seat: its first election year, its cycle and its last election year. The
 * districts other than the Seventh and the Second have no seat years: the Act names only those two
 * and leaves the rest to the Secretary of State and the Governor, so they have no contest yet.
 */
const PSC_SEATS: ReadonlyMap<string, CommissionSeat> = new Map([
  [
    'public-service-commission-president',
    {
      first: PSC_PRESIDENT_FIRST,
      every: EVERY_FOURTH,
      last: PSC_PRESIDENT_LAST,
      citation: PSC_PRESIDENT,
    },
  ],
  [
    'public-service-commission-place-1',
    {
      first: PSC_ASSOCIATES_FIRST,
      every: EVERY_FOURTH,
      last: PSC_ASSOCIATES_LAST,
      citation: PSC_ASSOCIATES,
    },
  ],
  [
    'public-service-commission-place-2',
    {
      first: PSC_ASSOCIATES_FIRST,
      every: EVERY_FOURTH,
      last: PSC_ASSOCIATES_LAST,
      citation: PSC_ASSOCIATES,
    },
  ],
  [
    'public-service-commission-district-7',
    {
      first: PSC_DISTRICT_7_FIRST,
      every: PSC_DISTRICT_EVERY,
      last: LAST_SERVED_YEAR,
      citation: PSC_DISTRICT_7,
    },
  ],
  [
    'public-service-commission-district-2',
    {
      first: PSC_DISTRICT_2_FIRST,
      every: PSC_DISTRICT_EVERY,
      last: LAST_SERVED_YEAR,
      citation: PSC_DISTRICT_2,
    },
  ],
]);

function commissionContests(office: OfficeRef, year: number): readonly ContestOut[] {
  const seat = PSC_SEATS.get(office.templateKey);
  if (
    seat === undefined ||
    year < seat.first ||
    year > seat.last ||
    (year - seat.first) % seat.every !== 0
  ) {
    return [];
  }
  return cycle(year, seat.citation);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case AL_QUADRENNIAL:
      assertServed(year);
      if ((year - EXECUTIVE_FIRST) % EVERY_FOURTH !== 0) {
        return [];
      }
      return cycle(
        year,
        LEGISLATURE_TYPES.has(office.officeTypeId) ? LEGISLATURE_ELECTION : EXECUTIVE_ELECTION,
      );
    case AL_BIENNIAL:
      assertServed(year);
      return year % 2 === 0 ? cycle(year, FEDERAL_GENERAL) : [];
    case AL_PSC:
      assertServed(year);
      return commissionContests(office, year);
    case AL_PENSION_BOARD:
      // The system's Board of Control sets each ballot by its own rules.
      return [];
    default:
      return [];
  }
}

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
): Omit<TrackOut, 'fee' | 'signatures' | 'whereToFile'> {
  return {
    track: kind,
    opensOn: openingNotSet(closesOn.citation, '2026-12-24', [closesOn.citation.citation]),
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
  };
}

/**
 * A party candidate's declaration of candidacy: with the party's state chair by 5 p.m. on the
 * 116th day before the primary, which is not moved off a holiday (the 2024 calendar dates it on
 * Veterans' Day observed). The qualifying fee is not read from the Code, so it is not given.
 */
function partyPrimary(primary: IsoDate): TrackOut {
  const year = yearOf(primary);
  return {
    ...track('party_primary', {
      value: addDays(primary, -DECLARATION_DAYS_BEFORE),
      citation: DECLARATION,
    }),
    closesTime: { value: FIVE_PM, citation: DECLARATION },
    // Party sets its own qualifying fee; no statewide statutory fee.
    fee: null,
    signatures: { value: { kind: 'none' }, citation: DECLARATION },
    whereToFile: { value: 'The party’s state chair', citation: DECLARATION },
    withdrawalDeadline:
      year <= 2024
        ? { value: addDays(primary, -76), citation: PRIMARY_WITHDRAWAL_76 }
        : { value: addDays(primary, -71), citation: PRIMARY_WITHDRAWAL_71 },
  };
}

/** An independent's petition: with the Secretary of State by 5 p.m. on the day of the primary. */
function independent(general: IsoDate): TrackOut {
  const year = yearOf(general);
  const primary = alPrimary(year);
  return {
    ...track('independent', { value: primary.value, citation: PETITION }),
    closesTime: { value: FIVE_PM, citation: PETITION },
    fee: { value: { kind: 'none' }, citation: NO_FEE },
    signatures: {
      value: { kind: 'percent_of_votes', percent: 3, base: 'last_governor' },
      citation: PETITION_SIGNERS,
    },
    whereToFile: { value: 'Secretary of State', citation: PETITION_WITH_SECRETARY },
    withdrawalDeadline:
      year >= 2025 ? { value: addDays(general, -71), citation: GENERAL_WITHDRAWAL_71 } : null,
  };
}

/** The papers of a contest: a party's declaration for its primary, an independent's petition for the general. */
function filingTracks(office: OfficeRef, c: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== AL_PARTISAN) {
    return [];
  }
  const year = yearOf(c.date);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  if (c.kind === 'primary') {
    return [partyPrimary(c.date)];
  }
  if (c.kind === 'general') {
    return [independent(c.date)];
  }
  return [];
}

/** The Governor, the Secretary of State and the Attorney General canvass within 22 days. */
function certificationDate(office: OfficeRef, c: ContestRef): Computed<IsoDate> | null {
  if (office.trackSet !== AL_PARTISAN) {
    return null;
  }
  assertServed(yearOf(c.date));
  return { value: addDays(c.date, CANVASS_DAYS_AFTER), citation: CANVASS };
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

const COMMITTEE: Note = {
  quote: 'The committee form must be filed within five (5) days of becoming a candidate.',
  sourceUrl: FILING_GUIDE_2026,
  ruleCitation: 'Ala. Code § 17-5-4',
};
const PETITION_IS_THE_FILING: Note = {
  quote:
    'Those not qualifying through a political party may obtain ballot access by submitting a petition on or before 5 PM on the date of the statewide primary election.',
  sourceUrl: FILING_GUIDE_2026,
  ruleCitation: 'Ala. Code § 17-9-3(a)(3)',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/** The run-plan template of a party's candidate and of an independent candidate. */
function plan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps: [
      step('check_eligibility', 'always', null, []),
      step('choose_ballot_line', 'partisan', null, []),
      // The independent's petition is the filing itself, due when the track closes.
      step('collect_signatures', 'signatures', 'closes_on', ['petition'], PETITION_IS_THE_FILING),
      step('prepare_declaration', 'always', 'closes_on', ['declaration']),
      // The committee is due five days after becoming a candidate; no fixed day is set.
      step('register_committee', 'always', null, ['finance_registration'], COMMITTEE),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', []),
      step('confirm_on_ballot', 'always', null, []),
    ],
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
    !(AL_STATEWIDE_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    (kind !== 'party_primary' && kind !== 'independent') ||
    on < RULES_FROM
  ) {
    return null;
  }
  return plan();
}

export const alStatewidePart: StateRulesPart = {
  family: 'statewide',
  schedules: [AL_QUADRENNIAL, AL_BIENNIAL, AL_PSC, AL_PENSION_BOARD],
  trackSets: [AL_PARTISAN, AL_PENSION_BOARD],
  runPlanOfficeTypes: [...AL_STATEWIDE_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }) => filingTracks(office, c),
  certificationDate: ({ office, contest: c }) => certificationDate(office, c),
  runPlan,
};

/** The section that fixes the declaration deadline, as the 2026 calendar states it. */
export const AL_DECLARATION_CITATION: Citation = DECLARATION;
