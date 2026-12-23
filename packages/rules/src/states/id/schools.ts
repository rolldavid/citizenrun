// Idaho's school and education boards (D-950). School district trustees are elected by trustee
// zone on the Tuesday after the first Monday in November of odd years (Idaho Code 33-503(1)), and
// community college trustees in even years (33-2106(2)) on that November day; both are nominated
// by petitions under the Uniform District Election Law (34-1404), with write-in declarations
// (34-1407) and withdrawals (34-1405A), in the text 2025 H0278 (ch. 113) gave them from 1 July
// 2025 and 2026 S1376 (ch. 235) amended from 1 July 2026. The Superintendent of Public Instruction
// is a partisan state office elected every fourth year (Const. art. IV, § 1) after the May primary
// (34-601). The State Board of Education, which is also the University of Idaho's Board of Regents,
// is appointed (33-101, 33-102).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  LocalTime,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';
import { subdivisionIntentPlan } from './write-in-plan.ts';

const STATE = 'ID';
const CODE = 'https://legislature.idaho.gov/statutesrules/idstat/';

/** The November election of school district trustees, in odd years. */
export const ID_SCHOOL_TRUSTEE = 'id_school_trustee';
/** The November election of community college trustees, in even years. */
export const ID_SCHOOL_COLLEGE = 'id_school_college';
/**
 * A partisan school office, as schedule and track set: the even-year party primaries and general
 * election, with the declaration for a party's nomination, the independent declaration and
 * petition, and the write-in declaration. Which even years an office is elected in follows from
 * its template's stagger group.
 */
export const ID_SCHOOL_PARTISAN = 'id_school_partisan';

/** The first school trustee election the part serves. */
const FIRST_TRUSTEE_YEAR = 2025;
const TRUSTEE_FROM: IsoDate = '2025-01-01';
/** The first community college election the part serves. */
const FIRST_COLLEGE_YEAR = 2024;
const COLLEGE_FROM: IsoDate = '2024-01-01';
/** 2025 H0278 (ch. 113): the district filing window, write-in and withdrawal days in force. */
const H0278_FROM: IsoDate = '2025-07-01';
const BEFORE_S1376: IsoDate = '2026-06-30';
/** 2026 S1376 (ch. 235): the petition is filed with the county clerk. */
const S1376_FROM: IsoDate = '2026-07-01';
/** The first partisan cycle the part serves. */
const PARTISAN_FROM: IsoDate = '2026-01-01';

const URL_33_503 = `${CODE}Title33/T33CH5/SECT33-503/`;
const URL_33_2106 = `${CODE}Title33/T33CH21/SECT33-2106/`;
const URL_33_501 = `${CODE}Title33/T33CH5/SECT33-501/`;
const URL_34_1404 = `${CODE}Title34/T34CH14/SECT34-1404/`;
const URL_34_1405A = `${CODE}Title34/T34CH14/SECT34-1405A/`;
const URL_34_1407 = `${CODE}Title34/T34CH14/SECT34-1407/`;
const URL_34_601 = `${CODE}Title34/T34CH6/SECT34-601/`;
const URL_34_613 = `${CODE}Title34/T34CH6/SECT34-613/`;
const URL_34_626 = `${CODE}Title34/T34CH6/SECT34-626/`;
const URL_34_702 = `${CODE}Title34/T34CH7/SECT34-702/`;
const URL_34_702A = `${CODE}Title34/T34CH7/SECT34-702A/`;
const URL_34_704 = `${CODE}Title34/T34CH7/SECT34-704/`;
const URL_34_705 = `${CODE}Title34/T34CH7/SECT34-705/`;
const URL_34_708 = `${CODE}Title34/T34CH7/SECT34-708/`;
const URL_34_717 = `${CODE}Title34/T34CH7/SECT34-717/`;
const URL_H0278 =
  'https://legislature.idaho.gov/wp-content/uploads/sessioninfo/2025/legislation/H0278.pdf';
const CANVASS_2026 =
  'https://archive.voteidaho.gov/results/2026/primary/canvass_report_2026_primary.pdf';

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

/** The act falls on a Saturday, Sunday or legal holiday: it is done on the day following (34-116). */
function moved(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', holidays(yearOf(d)));
}

const FIVE_PM: LocalTime = '17:00';

// ---------------------------------------------------------------------------------------------
// Dates of the elections.

const TRUSTEE_DAY = cite(
  'Idaho Code § 33-503(1)',
  URL_33_503,
  'The election of school district trustees including those in charter districts shall be on the Tuesday following the first Monday in November in odd-numbered years.',
  TRUSTEE_FROM,
);
// 34-106(1) allows the third Tuesday in May and the November day; every community college has
// held its trustee elections on the November day of even years (D-330).
const COLLEGE_DAY = cite(
  'Idaho Code § 33-2106(2), § 34-106(1)(b)',
  URL_33_2106,
  'Elections of trustees of community college districts shall be biennially, in even-numbered years, and shall be held on a date authorized in section 34-106 , Idaho Code.',
  COLLEGE_FROM,
);
const PRIMARY_DAY = cite(
  'Idaho Code § 34-601(1)',
  URL_34_601,
  '(1) A primary election shall be held on the third Tuesday in May, 2012, and every two (2) years thereafter on the above-mentioned Tuesday.',
  PARTISAN_FROM,
);
const GENERAL_DAY = cite(
  'Idaho Code § 34-601(2)',
  URL_34_601,
  '(2) A general election shall be held on the first Tuesday after the first Monday of November, 2012, and every two (2) years thereafter on the above-mentioned Tuesday.',
  PARTISAN_FROM,
);

/** The third Tuesday in May of an even year (34-601(1)). */
export function primaryDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

/**
 * The parties that held a primary for the Superintendent of Public Instruction: the Secretary of
 * State's canvass of the 19 May 2026 primary lists the office under the Democratic and Republican
 * primaries. A later year takes the last listed year's parties until a newer canvass is read.
 */
const PRIMARY_PARTIES: ReadonlyMap<number, readonly string[]> = new Map([
  [2026, ['democratic', 'republican']],
]);
const LAST_LISTED_YEAR = 2026;
const PARTIES_LISTED = cite(
  'Idaho Secretary of State, 2026 Primary Election Canvass Report',
  CANVASS_2026,
  'Superintendent of Public Instruction - Democratic',
  PARTISAN_FROM,
);

function partiesOf(year: number): readonly string[] {
  return PRIMARY_PARTIES.get(Math.min(year, LAST_LISTED_YEAR)) ?? [];
}

function november(year: number, dateCitation: Citation): ContestOut {
  return {
    date: novemberElectionDay(year),
    kind: 'general',
    party: null,
    dateCitation,
    electsOutright: false,
  };
}

function trusteeContests(year: number): readonly ContestOut[] {
  return year >= FIRST_TRUSTEE_YEAR && year % 2 === 1 ? [november(year, TRUSTEE_DAY)] : [];
}

function collegeContests(year: number): readonly ContestOut[] {
  return year >= FIRST_COLLEGE_YEAR && year % 2 === 0 ? [november(year, COLLEGE_DAY)] : [];
}

function partisanContests(year: number): readonly ContestOut[] {
  if (year % 2 !== 0 || year < yearOf(PARTISAN_FROM)) {
    return [];
  }
  const primary = primaryDay(year);
  return [
    ...partiesOf(year).map((party): ContestOut => ({
      date: primary,
      kind: 'primary',
      party,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    })),
    november(year, GENERAL_DAY),
  ];
}

// ---------------------------------------------------------------------------------------------
// The trustee's nominating petition, write-in declaration and withdrawal (34-1404, 34-1407,
// 34-1405A), for a school district or a community college district.

const PETITION_WINDOW = cite(
  'Idaho Code § 34-1404(4)',
  URL_34_1404,
  '(4) The nomination petition shall be filed beginning at 8:00 a.m. on the twelfth Monday before the election and no later than 5:00 p.m. on the tenth Friday before such election.',
  H0278_FROM,
);
const FIVE_SIGNERS = cite(
  'Idaho Code § 34-1404(1)',
  URL_34_1404,
  'the signature of not less than five (5) electors of the candidate’s specific zone or district of the political subdivision',
  H0278_FROM,
);
const FILES_WITH_COUNTY_CLERK = cite(
  'Idaho Code § 34-1404(1)',
  URL_34_1404,
  'the signature of not less than five (5) electors of the candidate’s specific zone or district of the political subdivision and shall be filed with the county clerk.',
  S1376_FROM,
);
const FILES_WITH_DISTRICT_CLERK = cite(
  'Idaho Code § 34-1404(1) (2025 H0278, ch. 113)',
  URL_H0278,
  'shall be filed with the clerk of the political subdivision',
  H0278_FROM,
  BEFORE_S1376,
);
const TRUSTEE_WRITE_IN = cite(
  'Idaho Code § 34-1407(1)',
  URL_34_1407,
  'The declaration of intent shall be filed with the clerk of the political subdivision by no later than 5:00 p.m. on the ninth Friday before the date of the election.',
  H0278_FROM,
);
const TRUSTEE_WITHDRAWAL = cite(
  'Idaho Code § 34-1405A',
  URL_34_1405A,
  'A candidate may not withdraw later than 5:00 p.m. on the ninth Friday before an election.',
  H0278_FROM,
);

type TrusteeFiling = {
  readonly whereToFile: Computed<string>;
};

/** Where the petition is filed: the district's clerk under H0278, the county clerk from S1376. */
const TRUSTEE_FILINGS: readonly Versioned<TrusteeFiling>[] = [
  {
    validFrom: H0278_FROM,
    validTo: BEFORE_S1376,
    rule: {
      whereToFile: computed('the clerk of the political subdivision', FILES_WITH_DISTRICT_CLERK),
    },
  },
  {
    validFrom: S1376_FROM,
    validTo: null,
    rule: { whereToFile: computed('the county clerk', FILES_WITH_COUNTY_CLERK) },
  },
];

function trusteeTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    contest.date < H0278_FROM ||
    contest.date !== novemberElectionDay(year)
  ) {
    return [];
  }
  // The twelfth Monday before a Tuesday election is 78 days before it; the tenth Friday 67 days;
  // the ninth Friday 60 days.
  const opens = moved(daysBefore(contest.date, 78), holidays);
  const closes = computed(moved(daysBefore(contest.date, 67), holidays), PETITION_WINDOW);
  const ninthFriday = moved(daysBefore(contest.date, 60), holidays);
  const filing = selectVersion(TRUSTEE_FILINGS, contest.date);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, PETITION_WINDOW),
      closesOn: closes,
      closesTime: computed(FIVE_PM, PETITION_WINDOW),
      // The nominating petition is the filing itself; no section read dates its first signature.
      petitionOpens: null,
      petitionDue: closes,
      // Petition-only school trustee filing under Idaho Code § 34-1404; no statutory fee.
      fee: computed({ kind: 'none' }, PETITION_WINDOW),
      signatures: computed<SignatureRule>({ kind: 'fixed', count: 5 }, FIVE_SIGNERS),
      alternatives: [],
      whereToFile: filing.whereToFile,
      withdrawalDeadline: computed(ninthFriday, TRUSTEE_WITHDRAWAL),
    },
    {
      track: 'write_in',
      opensOn: null,
      closesOn: computed(ninthFriday, TRUSTEE_WRITE_IN),
      closesTime: computed(FIVE_PM, TRUSTEE_WRITE_IN),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, TRUSTEE_WRITE_IN),
      signatures: computed({ kind: 'none' }, TRUSTEE_WRITE_IN),
      alternatives: [],
      whereToFile: computed('the clerk of the political subdivision', TRUSTEE_WRITE_IN),
      withdrawalDeadline: computed(ninthFriday, TRUSTEE_WITHDRAWAL),
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The partisan Superintendent of Public Instruction (Title 34, chapter 7).

const DECLARATION_WINDOW = cite(
  'Idaho Code § 34-704(2)',
  URL_34_704,
  '(2) Each political party candidate for federal, state, or legislative district office shall file a declaration of candidacy with the secretary of state’s office between 8:00 a.m. on the thirteenth Monday before the primary election and 5:00 p.m. on the twelfth Friday before the primary election.',
  PARTISAN_FROM,
);
const FILES_WITH_SECRETARY = cite(
  'Idaho Code § 34-705(1)',
  URL_34_705,
  'All candidates for district, state and federal offices shall file their declarations of candidacy with the secretary of state.',
  PARTISAN_FROM,
);
const INDEPENDENT = cite(
  'Idaho Code § 34-708(2)',
  URL_34_708,
  'In order to be recognized as an independent candidate, each such candidate must file with the proper officer as provided by section 34-705 , Idaho Code, a declaration of candidacy as an independent candidate, during the period specified in section 34-704 , Idaho Code.',
  PARTISAN_FROM,
);
const INDEPENDENT_SIGNERS = cite(
  'Idaho Code § 34-708(2)(a)',
  URL_34_708,
  'Each such declaration must be accompanied by a petition containing the following number of signatures of qualified electors: (a) One thousand (1,000) for any statewide office;',
  PARTISAN_FROM,
);
const PARTISAN_WRITE_IN = cite(
  'Idaho Code § 34-702A(2)',
  URL_34_702A,
  '(2) The declaration of intent for write-in candidates for federal, state, or legislative district offices shall be filed with the secretary of state no later than 5:00 p.m. on the eleventh Friday before the primary election.',
  PARTISAN_FROM,
);
const PARTISAN_WITHDRAWAL = cite(
  'Idaho Code § 34-717(2)',
  URL_34_717,
  '(2) A candidate for federal, state, or legislative district office may not withdraw later than 5:00 p.m. on the eleventh Friday before a primary election or 5:00 p.m. on the ninth Friday before a general election.',
  PARTISAN_FROM,
);
const SUPERINTENDENT_FEE = cite(
  'Idaho Code § 34-613(4)',
  URL_34_613,
  '(4) Each candidate who files a declaration of candidacy shall at the same time pay a filing fee of two hundred dollars ($200) which shall be deposited in the general fund.',
  PARTISAN_FROM,
);
const SUPERINTENDENT_FEE_CENTS = 20_000;
const NO_PETITION = cite(
  'Idaho Code § 34-626',
  URL_34_626,
  'In lieu of paying the filing fee, candidates may qualify for the offices mentioned in section 34-604 through section 34-623, Idaho Code, by filing a declaration of candidacy and a nominating petition.',
  PARTISAN_FROM,
);
const STATEWIDE_IN_LIEU = cite(
  'Idaho Code § 34-626(a)',
  URL_34_626,
  '(a) One thousand (1,000) for any statewide office;',
  PARTISAN_FROM,
);
const WRITE_IN_FEE = cite(
  'Idaho Code § 34-702(2)',
  URL_34_702,
  '(2) Candidates who are required to file with the secretary of state shall pay the filing fee required for that office no later than the deadline for filing a declaration of intent pursuant to section 34-702A, Idaho Code, or shall file a petition pursuant to section 34-626, Idaho Code.',
  PARTISAN_FROM,
);

const SUPERINTENDENT_IN_LIEU: TrackOut['alternatives'] = [
  {
    kind: 'petition_in_lieu_of_fee',
    signatures: computed<SignatureRule>({ kind: 'fixed', count: 1000 }, STATEWIDE_IN_LIEU),
  },
];

/** The declaration window before a primary: the thirteenth Monday and the twelfth Friday. */
function declarationWindow(
  primary: IsoDate,
  holidays: StateHolidays,
): { readonly opens: Computed<IsoDate>; readonly closes: Computed<IsoDate> } {
  // The thirteenth Monday before a Tuesday is 85 days before it; the twelfth Friday 81 days.
  return {
    opens: computed(moved(daysBefore(primary, 85), holidays), DECLARATION_WINDOW),
    closes: computed(moved(daysBefore(primary, 81), holidays), DECLARATION_WINDOW),
  };
}

function partisanWriteIn(primary: IsoDate, contest: ContestRef, holidays: StateHolidays): TrackOut {
  // The eleventh Friday before a Tuesday primary is 74 days before it; withdrawal is 74 days
  // before a primary or 60 days before a general (34-717(2)).
  const withdrawDays = contest.kind === 'primary' ? 74 : 60;
  return {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(moved(daysBefore(primary, 74), holidays), PARTISAN_WRITE_IN),
    closesTime: computed(FIVE_PM, PARTISAN_WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: SUPERINTENDENT_FEE_CENTS }, SUPERINTENDENT_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN_FEE),
    alternatives: SUPERINTENDENT_IN_LIEU,
    whereToFile: computed('the secretary of state', PARTISAN_WRITE_IN),
    withdrawalDeadline: computed(
      moved(daysBefore(contest.date, withdrawDays), holidays),
      PARTISAN_WITHDRAWAL,
    ),
  };
}

function partisanTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (contest.date < PARTISAN_FROM || year % 2 !== 0) {
    return [];
  }
  const primary = primaryDay(year);
  const { opens, closes } = declarationWindow(primary, holidays);
  const secretary = computed('the secretary of state', FILES_WITH_SECRETARY);
  const fee = computed(
    { kind: 'fixed' as const, cents: SUPERINTENDENT_FEE_CENTS },
    SUPERINTENDENT_FEE,
  );
  if (contest.kind === 'primary' && contest.date === primary) {
    return [
      {
        track: 'party_primary',
        opensOn: opens,
        closesOn: closes,
        closesTime: computed(FIVE_PM, DECLARATION_WINDOW),
        petitionOpens: null,
        petitionDue: null,
        fee,
        signatures: computed({ kind: 'none' }, NO_PETITION),
        alternatives: SUPERINTENDENT_IN_LIEU,
        whereToFile: secretary,
        withdrawalDeadline: computed(moved(daysBefore(primary, 74), holidays), PARTISAN_WITHDRAWAL),
      },
      partisanWriteIn(primary, contest, holidays),
    ];
  }
  if (contest.kind === 'general' && contest.date === novemberElectionDay(year)) {
    const window = {
      opens: computed(opens.value, INDEPENDENT),
      closes: computed(closes.value, INDEPENDENT),
    };
    return [
      {
        track: 'independent',
        opensOn: window.opens,
        closesOn: window.closes,
        closesTime: computed(FIVE_PM, DECLARATION_WINDOW),
        petitionOpens: null,
        // The petition accompanies the declaration.
        petitionDue: window.closes,
        fee,
        signatures: computed<SignatureRule>({ kind: 'fixed', count: 1000 }, INDEPENDENT_SIGNERS),
        alternatives: SUPERINTENDENT_IN_LIEU,
        whereToFile: secretary,
        withdrawalDeadline: computed(
          moved(daysBefore(contest.date, 60), holidays),
          PARTISAN_WITHDRAWAL,
        ),
      },
      partisanWriteIn(primary, contest, holidays),
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// Run plans.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

const TRUSTEE_ELIGIBLE = cite(
  'Idaho Code § 33-501(2)',
  URL_33_501,
  'Each trustee shall at the time of his nomination and election, or appointment, be a school district elector of his district and a resident of the trustee zone from which nominated or appointed.',
  H0278_FROM,
);
const ONE_PARTY = cite(
  'Idaho Code § 34-704(1)',
  URL_34_704,
  'All political party candidates shall declare their party affiliation in their declaration of candidacy and shall be affiliated with a party at the time of filing.',
  PARTISAN_FROM,
);

/** The generic steps in the generic order with their generic `when`, anchors and form kinds. */
const TRUSTEE_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: H0278_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], note(TRUSTEE_ELIGIBLE)),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], note(FIVE_SIGNERS)),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(PETITION_WINDOW)),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], note(PETITION_WINDOW)),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  // No section read requires a notarized petition or a paid notice of the candidate.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function partisanPlan(filer: 'party_primary' | 'independent'): RunPlanTemplate {
  const independent = filer === 'independent';
  return {
    state: STATE,
    validFrom: PARTISAN_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], note(independent ? INDEPENDENT : ONE_PARTY)),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        independent ? note(INDEPENDENT_SIGNERS) : null,
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(DECLARATION_WINDOW)),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], note(FILES_WITH_SECRETARY)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PARTY_PRIMARY_PLAN = partisanPlan('party_primary');
const INDEPENDENT_PLAN = partisanPlan('independent');

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId === 'school-board' || officeTypeId === 'community-college-board') {
    if (track === 'write_in') return subdivisionIntentPlan(on);
    return track === 'nonpartisan' && on >= H0278_FROM ? TRUSTEE_PLAN : null;
  }
  if (officeTypeId === 'state-education-board' && on >= PARTISAN_FROM) {
    if (track === 'party_primary') {
      return PARTY_PRIMARY_PLAN;
    }
    return track === 'independent' ? INDEPENDENT_PLAN : null;
  }
  return null;
}

/** The parties citation, for a test that reads where the party list comes from. */
export const ID_SCHOOL_PRIMARY_PARTIES: Computed<readonly string[]> = computed(
  partiesOf(LAST_LISTED_YEAR),
  PARTIES_LISTED,
);

export const idSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [ID_SCHOOL_TRUSTEE, ID_SCHOOL_COLLEGE, ID_SCHOOL_PARTISAN],
  trackSets: [ID_SCHOOL_TRUSTEE, ID_SCHOOL_PARTISAN],
  runPlanOfficeTypes: ['school-board', 'community-college-board', 'state-education-board'],
  contests: ({ office, year }) => {
    if (office.schedule === ID_SCHOOL_TRUSTEE) {
      return trusteeContests(year);
    }
    if (office.schedule === ID_SCHOOL_COLLEGE) {
      return collegeContests(year);
    }
    if (office.schedule === ID_SCHOOL_PARTISAN) {
      return partisanContests(year);
    }
    throw new RangeError(`id schools: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet === ID_SCHOOL_TRUSTEE) {
      return trusteeTracks(contest, holidays);
    }
    if (office.trackSet === ID_SCHOOL_PARTISAN) {
      return partisanTracks(contest, holidays);
    }
    throw new RangeError(`id schools: unknown track set ${office.trackSet}`);
  },
  // No canvass section read gives a computable certification date (D-322).
  certificationDate: () => null,
  runPlan: runPlanFor,
};
