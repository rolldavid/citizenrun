// Michigan's school and education boards part (D-950). Local school boards and community college
// boards are elected at the general November election of every even year (MCL 168.642c; a community
// college trustee is a school board member, MCL 168.4(b)); a candidate files a nonpartisan
// nominating petition, or pays $100 in its place, by 4 p.m. of the fifteenth Tuesday before the
// election and may withdraw until 4 p.m. of the third day after (MCL 168.303). The Wayne County
// Community College District's trustees are nominated at the August nonpartisan primary by
// petitions due on the fifteenth Tuesday before it (MCL 389.83), each trustee district in years no
// source read gives, so its contests come only from a result-derived cycle (D-923). The State Board
// of Education and the boards of the University of Michigan, Michigan State University and Wayne
// State University are elected two seats at each general (MCL 168.286, 168.286a), their candidates
// nominated by the parties' fall state conventions with no paper filed for the nomination
// (MCL 168.282, 168.282a); a candidate without party affiliation files a qualifying petition by the
// 110th day before the general (MCL 168.590c). A write-in candidate files a declaration of intent by
// 4 p.m. on the second Friday before the election (MCL 168.737a). A day falling on a Saturday,
// Sunday or legal holiday moves to the next secular day (MCL 168.13).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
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
  FeeRule,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { writeInPlan } from './write-in-plan.ts';

const STATE = 'MI';

/** Local school boards and community college boards: the general November election of each even year. */
export const MI_SCHOOL_BOARD = 'mi_school_board';
/** The Wayne County Community College District's trustee districts: the August primary and the general. */
export const MI_SCHOOL_WCCCD = 'mi_school_wcccd';
/** The State Board of Education and the three university boards: two seats at each general, no primary. */
export const MI_SCHOOL_STATEWIDE_BOARDS = 'mi_school_statewide_boards';
/** A school or community college board candidate's nonpartisan petition or fee, and a write-in declaration. */
export const MI_SCHOOL_NONPARTISAN = 'mi_school_nonpartisan';
/** A Wayne County Community College trustee's nonpartisan petition, and a write-in declaration. */
export const MI_SCHOOL_WCCCD_TRACKS = 'mi_school_wcccd';
/** The convention-nominated boards: no party paper; an independent's petition and a write-in declaration. */
export const MI_SCHOOL_CONVENTION = 'mi_school_convention';

const SCHOOL_BOARD = 'school-board';
const COMMUNITY_COLLEGE_BOARD = 'community-college-board';
const STATE_EDUCATION_BOARD = 'state-education-board';
const UNIVERSITY_REGENT = 'university-regent';

/** The office types whose run plan this part answers. */
export const MI_SCHOOL_RUN_PLAN_TYPES: readonly string[] = [
  SCHOOL_BOARD,
  COMMUNITY_COLLEGE_BOARD,
  STATE_EDUCATION_BOARD,
  UNIVERSITY_REGENT,
];
/** The office types a party's fall state convention nominates (MCL 168.282, 168.282a). */
export const MI_SCHOOL_CONVENTION_TYPES: readonly string[] = [
  STATE_EDUCATION_BOARD,
  UNIVERSITY_REGENT,
];

const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const AUGUST = 8;
const FIFTEEN_TUESDAYS = 105;
const QUALIFYING_DAYS_BEFORE = 110;
const SECOND_FRIDAY_BEFORE = 11;
const WITHDRAWAL_DAYS_AFTER = 3;
const COUNTY_CANVASS_DAYS_AFTER = 14;
const STATE_CANVASS_DAYS_AFTER = 20;
const FOUR_PM = '16:00';
const BOARD_FEE_CENTS = 10_000;
const SMALL_DISTRICT_BELOW = 10_000;
const RULES_FROM: IsoDate = '2022-01-01';

const MCL = (section: string): string =>
  `https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-${section}`;
/** The Bureau of Elections' 2022 Michigan Election Dates booklet, as Cheboygan County publishes it. */
const BOOKLET_2022 =
  'https://www.cheboygancounty.net/wp-content/uploads/2021/12/2022-Election-Dates-Booklet.pdf';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: RULES_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Election days.

const SCHOOL_GENERAL = cite(
  'MCL 168.642c',
  MCL('168-642c'),
  'A school district shall hold its regular election for the office of school board member at the general November election.',
);
const WCCCD_PRIMARY = cite(
  'MCL 389.83(2)',
  MCL('389-83'),
  'A candidate for trustee shall be nominated at a nonpartisan primary election conducted under the Michigan election law.',
);
const STATE_BOARD_YEARS = cite(
  'MCL 168.286a',
  MCL('168-286a'),
  'Two members of the state board of education shall be elected for 8-year terms at the general election in 1966 and in every general election thereafter.',
);
const UNIVERSITY_BOARD_YEARS = cite(
  'MCL 168.286',
  MCL('168-286'),
  'Two members of the board of regents of the University of Michigan shall be elected at the general election in 1966 and in every general election thereafter. Two members of the board of trustees of Michigan State University and 2 members of the board of governors of Wayne State University shall be elected at the general election in 1964 and in every general election thereafter.',
);
/** MCL 168.282a: the fall state convention nominates the State Board of Education's candidates. */
export const MI_SCHOOL_STATE_BOARD_CONVENTION = cite(
  'MCL 168.282a',
  MCL('168-282a'),
  'At its fall state convention of 1966, and every 2 years thereafter, each political party may nominate 2 candidates for membership on the state board of education.',
);
/** MCL 168.282: the fall state convention nominates the university boards' candidates. */
export const MI_SCHOOL_UNIVERSITY_CONVENTION = cite(
  'MCL 168.282',
  MCL('168-282'),
  'At its fall state convention each political party may nominate 2 candidates for membership on the board of regents of the University of Michigan, 2 candidates for membership on the board of trustees of Michigan State University and 2 candidates for membership on the board of governors of Wayne State University.',
);

function served(year: number): boolean {
  return Number.isInteger(year) && year >= FIRST_SERVED_YEAR && year <= LAST_SERVED_YEAR;
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The August primary of a year: the Tuesday after the first Monday in August (MCL 168.641(1)(b)). */
export function miSchoolPrimary(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, AUGUST, MONDAY, 1), TUESDAY);
}

function general(year: number, dateCitation: Citation): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation,
    electsOutright: false,
  };
}

/** Whether `year` is one of the office's result-derived cycle years (D-942 O-A). */
function inDerivedCycle(office: OfficeRef, year: number): boolean {
  const cycle = office.derivedCycle;
  if (cycle === null || !Number.isInteger(cycle.every) || cycle.every < 1) {
    return false;
  }
  return year >= cycle.first && (year - cycle.first) % cycle.every === 0;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  // Every contest of this part falls in an even year: the general November election (MCL 168.2(m)).
  if (!served(year) || year % 2 !== 0) {
    return [];
  }
  switch (office.schedule) {
    case MI_SCHOOL_BOARD:
      return [general(year, SCHOOL_GENERAL)];
    case MI_SCHOOL_STATEWIDE_BOARDS:
      return [
        general(
          year,
          office.officeTypeId === STATE_EDUCATION_BOARD
            ? STATE_BOARD_YEARS
            : UNIVERSITY_BOARD_YEARS,
        ),
      ];
    case MI_SCHOOL_WCCCD: {
      const cycle = office.derivedCycle;
      if (cycle === null || !inDerivedCycle(office, year)) {
        return [];
      }
      return [
        {
          date: miSchoolPrimary(year),
          kind: 'primary',
          party: null,
          dateCitation: WCCCD_PRIMARY,
          electsOutright: false,
        },
        general(year, cycle.citation),
      ];
    }
    default:
      throw new RangeError(`mi schools: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing tracks.

const BOARD_PETITION = cite(
  'MCL 168.303(1)',
  MCL('168-303'),
  "Subject to subsection (8), for an individual's name to appear on the official ballot as a candidate for school board member, the candidate shall file a nominating petition and the affidavit required by section 558 with the school district filing official not later than 4 p.m. on the fifteenth Tuesday before the election date.",
);
const BOARD_SIGNATURES = cite(
  'MCL 168.303(1)(a), (b)',
  MCL('168-303'),
  '(a) If the population of the school district is less than 10,000 according to the most recent federal census, a minimum of 6 and a maximum of 20. (b) If the population of the school district is 10,000 or more according to the most recent federal census, a minimum of 40 and a maximum of 100.',
);
const BOARD_FEE = cite(
  'MCL 168.303(8)',
  MCL('168-303'),
  '(8) Instead of filing nominating petitions, a candidate for school board member may pay a nonrefundable filing fee of $100.00 to the school district filing official.',
);
const BOARD_WITHDRAWAL = cite(
  'MCL 168.303(10)',
  MCL('168-303'),
  'the candidate is not permitted to withdraw unless a written withdrawal notice, signed by the candidate, is filed with the school district filing official not later than 4 p.m. of the third day after the last day for filing the nominating petition.',
);
const BOARD_WHERE = computed(
  'the school district election coordinator: the city or township clerk for a district in one city or township, otherwise the county clerk of the county where most of its registered electors reside',
  cite(
    'MCL 168.301(2)(a); 168.4(e)',
    MCL('168-301'),
    '(a) Receive filing fees or nominating petitions and affidavits of identity from candidates for school board and petitions for special elections.',
  ),
);
const WCCCD_PETITION = cite(
  'MCL 389.83(2)',
  MCL('389-83'),
  'The nominating petitions must contain not less than 250 or more than 500 signatures of registered school electors of the appropriate trustee district and must be filed with the school district filing official for the community college district on or before 4 p.m. of the fifteenth Tuesday before the primary election.',
);
const WCCCD_WITHDRAWAL = cite(
  'MCL 389.153',
  MCL('389-153'),
  'the candidate shall not be permitted to withdraw unless a written notice of withdrawal, signed by the candidate, is served upon the official with whom the nominating petition was filed or his duly authorized agent not later than 4:00 p.m. of the third day after the last day for filing the petition unless the third day falls on a Saturday, Sunday or legal holiday, in which case the notice of withdrawal may be served on the official or his duly authorized agent up to 4:00 p.m. on the next secular day.',
);
const QUALIFYING_NO_FEE = cite(
  'MCL 168.590(2)',
  MCL('168-590'),
  'A person may file a qualifying petition for a partisan office or office of justice of the supreme court. A filing fee shall not be tendered instead of a qualifying petition.',
);
const QUALIFYING_DEADLINE = cite(
  'MCL 168.590c(2)',
  MCL('168-590c'),
  'A qualifying petition for an office elected at the general November election shall be filed not later than 4 p.m. of the one hundred-tenth day before the general election.',
);
const QUALIFYING_WITHDRAWAL = cite(
  'MCL 168.590c(3)',
  MCL('168-590c'),
  'The notice shall be filed not later than 4 p.m. of the third day after the last day for filing a qualifying petition.',
);
const QUALIFYING_WHERE = computed(
  "the Department of State's Bureau of Elections in Lansing",
  cite(
    'MCL 168.590c(1); Michigan Department of State, 2022 Michigan Election Dates',
    BOOKLET_2022,
    'All candidates who seek the above offices file with the Department of State’s Bureau of Elections in Lansing (Note: Incumbent Supreme Court Justice files by affidavit).',
  ),
);
const WRITE_IN = cite(
  'MCL 168.737a(1)',
  MCL('168-737a'),
  'The write-in candidate shall file the declaration of intent to be a write-in candidate with the filing official for that elective office on or before 4 p.m. on the second Friday immediately before the election.',
);
const COUNTY_CANVASS = cite(
  'MCL 168.822(1)',
  MCL('168-822'),
  'must conclude the canvass at the earliest possible time and, except as otherwise provided in section 842(2), in every case no later than the fourteenth day after the election.',
);
const STATE_CANVASS = cite(
  'MCL 168.842(1)',
  MCL('168-842'),
  "the board shall complete the canvass and announce the board's determination not later than the twentieth day after the election.",
);

/** A day the act fixes, moved off a Saturday, Sunday or legal holiday (MCL 168.13). */
function moved(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', holidays(yearOf(date)));
}

/** MCL 168.303(1)'s signatures for the district's census population, or null when it is not known. */
function boardSignatures(office: OfficeRef): Computed<SignatureRule> | null {
  const population = office.population;
  if (population === null) {
    return null;
  }
  const [min, max] = population < SMALL_DISTRICT_BELOW ? [6, 20] : [40, 100];
  return computed({ kind: 'range', min, max }, BOARD_SIGNATURES);
}

/** A school or community college board candidate's petition, or the $100 fee in its place. */
function boardPetition(office: OfficeRef, election: IsoDate, holidays: StateHolidays): TrackOut {
  const closesOn = moved(daysBefore(election, FIFTEEN_TUESDAYS), holidays);
  const petition = boardSignatures(office);
  const fee: Computed<FeeRule> = computed({ kind: 'fixed', cents: BOARD_FEE_CENTS }, BOARD_FEE);
  return {
    track: 'nonpartisan',
    opensOn: openingNotSet(BOARD_PETITION, '2026-12-24', [BOARD_PETITION.citation]),
    closesOn: computed(closesOn, BOARD_PETITION),
    closesTime: computed(FOUR_PM, BOARD_PETITION),
    petitionOpens: null,
    petitionDue: null,
    fee,
    signatures: computed({ kind: 'none' }, BOARD_FEE),
    alternatives:
      petition === null ? [] : [{ kind: 'petition_in_lieu_of_fee', signatures: petition }],
    whereToFile: BOARD_WHERE,
    withdrawalDeadline: computed(
      moved(addDays(closesOn, WITHDRAWAL_DAYS_AFTER), holidays),
      BOARD_WITHDRAWAL,
    ),
  };
}

/** A Wayne County Community College trustee's petition for the August primary (MCL 389.83(2)). */
function wcccdPetition(primary: IsoDate, holidays: StateHolidays): TrackOut {
  const closesOn = moved(daysBefore(primary, FIFTEEN_TUESDAYS), holidays);
  return {
    track: 'nonpartisan',
    opensOn: openingNotSet(WCCCD_PETITION, '2026-12-24', [WCCCD_PETITION.citation]),
    closesOn: computed(closesOn, WCCCD_PETITION),
    closesTime: computed(FOUR_PM, WCCCD_PETITION),
    petitionOpens: null,
    petitionDue: null,
    // Petition-only filing; MCL 389.83 sets no fee option for WCCCD trustees.
    fee: computed({ kind: 'none' }, WCCCD_PETITION),
    signatures: computed({ kind: 'range', min: 250, max: 500 }, WCCCD_PETITION),
    alternatives: [],
    whereToFile: computed(
      'the school district filing official for the community college district',
      WCCCD_PETITION,
    ),
    withdrawalDeadline: computed(
      moved(addDays(closesOn, WITHDRAWAL_DAYS_AFTER), holidays),
      WCCCD_WITHDRAWAL,
    ),
  };
}

/** A candidate without party affiliation's qualifying petition for the general (MCL 168.590c). */
function qualifyingPetition(election: IsoDate, holidays: StateHolidays): TrackOut {
  const closesOn = moved(daysBefore(election, QUALIFYING_DAYS_BEFORE), holidays);
  return {
    track: 'independent',
    opensOn: openingNotSet(QUALIFYING_DEADLINE, '2026-12-24', [QUALIFYING_DEADLINE.citation]),
    closesOn: computed(closesOn, QUALIFYING_DEADLINE),
    closesTime: computed(FOUR_PM, QUALIFYING_DEADLINE),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, QUALIFYING_NO_FEE),
    // MCL 168.590b(2) asks 1% of the last gubernatorial vote, MCL 168.544f and the Bureau's 2022
    // booklet give other counts: not known yet.
    signatures: null,
    alternatives: [],
    whereToFile: QUALIFYING_WHERE,
    withdrawalDeadline: computed(
      moved(addDays(closesOn, WITHDRAWAL_DAYS_AFTER), holidays),
      QUALIFYING_WITHDRAWAL,
    ),
  };
}

/** A write-in candidate's declaration of intent for one election (MCL 168.737a(1)). */
function writeIn(election: IsoDate, holidays: StateHolidays): TrackOut {
  return {
    track: 'write_in',
    opensOn: openingNotSet(WRITE_IN, '2026-12-24', [WRITE_IN.citation]),
    closesOn: computed(moved(daysBefore(election, SECOND_FRIDAY_BEFORE), holidays), WRITE_IN),
    closesTime: computed(FOUR_PM, WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, WRITE_IN),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    whereToFile: computed('the filing official for the elective office', WRITE_IN),
    withdrawalDeadline: null,
  };
}

/** Whether the contest is the general November election of an even year this part serves. */
function isGeneral(c: ContestRef): boolean {
  const year = yearOf(c.date);
  return (
    c.kind === 'general' && served(year) && year % 2 === 0 && c.date === novemberElectionDay(year)
  );
}

function filingTracks(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  switch (office.trackSet) {
    case MI_SCHOOL_NONPARTISAN:
      return isGeneral(c)
        ? [boardPetition(office, c.date, holidays), writeIn(c.date, holidays)]
        : [];
    case MI_SCHOOL_CONVENTION:
      // The convention nominates (MCL 168.282, 168.282a): no party paper.
      return isGeneral(c) ? [qualifyingPetition(c.date, holidays), writeIn(c.date, holidays)] : [];
    case MI_SCHOOL_WCCCD_TRACKS: {
      const year = yearOf(c.date);
      if (c.kind === 'primary' && served(year) && c.date === miSchoolPrimary(year)) {
        return [wcccdPetition(c.date, holidays), writeIn(c.date, holidays)];
      }
      return isGeneral(c) ? [writeIn(c.date, holidays)] : [];
    }
    default:
      throw new RangeError(`mi schools: unknown track set ${office.trackSet}`);
  }
}

/**
 * The canvass of a school election by the board of county canvassers (MCL 168.822(1)), and of the
 * statewide boards' general by the board of state canvassers (MCL 168.842(1)).
 */
function certificationDate(
  office: OfficeRef,
  c: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (!served(yearOf(c.date))) {
    return null;
  }
  if (office.schedule === MI_SCHOOL_STATEWIDE_BOARDS) {
    return isGeneral(c)
      ? computed(moved(addDays(c.date, STATE_CANVASS_DAYS_AFTER), holidays), STATE_CANVASS)
      : null;
  }
  if (
    isGeneral(c) ||
    (office.schedule === MI_SCHOOL_WCCCD &&
      c.kind === 'primary' &&
      c.date === miSchoolPrimary(yearOf(c.date)))
  ) {
    return computed(moved(addDays(c.date, COUNTY_CANVASS_DAYS_AFTER), holidays), COUNTY_CANVASS);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// Run plans.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: RunPlanTemplateStep['note'] = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

function template(steps: RunPlanTemplateStep[]): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: RULES_FROM,
    steps,
    // No section read sets a notary's fee, a paid notice or campaign funds for child care.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/**
 * A filer's plan: the petition is filed with the affidavit, so collecting signatures runs to the
 * filing deadline with the petition's section as its note.
 */
function filerPlan(petition: Citation, fee: Citation | null): RunPlanTemplate {
  return template([
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'closes_on', ['petition'], noteOf(petition)),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    // No registration deadline relative to the filing deadline was read, so the step has no anchor.
    step('register_committee', 'always', null, ['finance_registration']),
    step('pay_filing_fee', 'fee', 'closes_on', [], fee === null ? null : noteOf(fee)),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ]);
}

/**
 * A convention board's plan: no paper is filed for the nomination, so the steps tied to a track
 * have no deadline, and choosing the ballot line carries the convention section.
 */
function conventionPlan(convention: Citation): RunPlanTemplate {
  return template([
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, [], noteOf(convention)),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration']),
    step('register_committee', 'always', null, ['finance_registration']),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ]);
}

function runPlan(
  officeTypeId: string,
  kind: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!MI_SCHOOL_RUN_PLAN_TYPES.includes(officeTypeId) || on < RULES_FROM) {
    return null;
  }
  if (kind === 'write_in') {
    return writeInPlan(WRITE_IN);
  }
  if (MI_SCHOOL_CONVENTION_TYPES.includes(officeTypeId)) {
    if (kind === null) {
      return conventionPlan(
        officeTypeId === STATE_EDUCATION_BOARD
          ? MI_SCHOOL_STATE_BOARD_CONVENTION
          : MI_SCHOOL_UNIVERSITY_CONVENTION,
      );
    }
    return kind === 'independent' ? filerPlan(QUALIFYING_DEADLINE, null) : null;
  }
  return kind === 'nonpartisan' ? filerPlan(BOARD_PETITION, BOARD_FEE) : null;
}

export const miSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [MI_SCHOOL_BOARD, MI_SCHOOL_WCCCD, MI_SCHOOL_STATEWIDE_BOARDS],
  trackSets: [MI_SCHOOL_NONPARTISAN, MI_SCHOOL_WCCCD_TRACKS, MI_SCHOOL_CONVENTION],
  runPlanOfficeTypes: [...MI_SCHOOL_RUN_PLAN_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: c }, holidays) => filingTracks(office, c, holidays),
  certificationDate: ({ office, contest: c }, holidays) => certificationDate(office, c, holidays),
  runPlan,
};
