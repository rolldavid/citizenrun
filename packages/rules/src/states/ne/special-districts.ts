// Nebraska's special districts (D-950, D-951): the election dates and filing tracks of the district
// boards the special-district fragment elects. A local hospital district holds its election at the
// statewide primary (32-401(3), 32-550); the metropolitan utilities district and a county airport
// authority nominate at the statewide primary and elect at the statewide general (32-540, 32-548);
// a road improvement district elects in September of odd-numbered years by mail (39-1606). Their
// candidates file under 32-606(1), 32-615 and 39-1606(1). A fire protection district elects its
// directors at the annual meeting of the registered voters, held with the budget hearing each
// board sets (35-506, 35-507), and a city airport authority's members at the election of the city
// concerned (32-547): no statewide date is given for either, so neither has a contest (D-330).
// A last day that falls on a Saturday, a Sunday or a holiday moves to the next day the office is
// open (25-2221, applied to election deadlines in State ex rel. Wieland v. Beermann).
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  OfficeRef,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'NE';
const STATUTE = 'https://nebraskalegislature.gov/laws/statutes.php?statute=';

/** A district elected at the statewide primary, which is its general election (32-401(3)). */
export const NE_DISTRICT_STATEWIDE_PRIMARY = 'ne_district_statewide_primary';
/** A district nominated at the statewide primary and elected at the statewide general. */
export const NE_DISTRICT_PRIMARY_GENERAL = 'ne_district_primary_general';
/** A fire protection district's annual meeting, on the day of its budget hearing (35-507). */
export const NE_DISTRICT_ANNUAL_MEETING = 'ne_district_annual_meeting';
/** A city airport authority, elected at the election of the city concerned (32-547). */
export const NE_DISTRICT_PARENT_ELECTION = 'ne_district_parent_election';
/** A road improvement district's September election in odd-numbered years (39-1606). */
export const NE_DISTRICT_ROAD_IMPROVEMENT = 'ne_district_road_improvement';
/**
 * A sanitary and improvement district's biennial September election, first held at least fifteen
 * months after creation and every two years thereafter (31-735(1)): each district's year parity
 * follows its founding judgment, so no single statewide election year applies.
 */
export const NE_DISTRICT_SID = 'ne_district_sid';

/** Candidate filing forms of 32-606(1), with the write-in affidavit of 32-615. */
export const NE_DISTRICT_NONPARTISAN = 'ne_district_nonpartisan';
/** No paper is filed: directors are elected at a meeting, or at another government's election. */
export const NE_DISTRICT_NO_PAPERS = 'ne_district_no_papers';
/** The road improvement district's trustee filing of 39-1606(1). */
export const NE_DISTRICT_ROAD_TRUSTEE = 'ne_district_road_trustee';
/** The sanitary and improvement district's trustee filing of 31-735(1). */
export const NE_DISTRICT_SID_TRUSTEE = 'ne_district_sid_trustee';

/**
 * The earliest contest the fixtures reproduce under the cited text: the sections' pages carry no
 * effective date for their current wording, so the rules apply from 1 January 2022 (D-330).
 */
const VALID_FROM: IsoDate = '2022-01-01';

function cite(section: string, citation: string, quote: string): Citation {
  return {
    citation,
    sourceUrl: `${STATUTE}${section}`,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DATE = cite(
  '32-401',
  'Neb. Rev. Stat. 32-401',
  'The statewide primary election shall be held on the first Tuesday after the second Monday in May in even-numbered years.',
);
const HOSPITAL_AT_PRIMARY = cite(
  '32-550',
  'Neb. Rev. Stat. 32-550',
  'Two members of a local hospital district board of directors shall be elected at the first statewide primary election after the initial appointment of members pursuant to section 23-3534, and three members shall be elected at the second statewide primary election after such initial appointment.',
);
const GENERAL_DATE = cite(
  '32-403',
  'Neb. Rev. Stat. 32-403',
  'The statewide general election shall be held on the first Tuesday following the first Monday in November in each even-numbered year.',
);
const ROAD_ELECTION = cite(
  '39-1606',
  'Neb. Rev. Stat. 39-1606(2)(a)',
  'Their successors shall be elected for terms of six years at elections held on the first Tuesday after the second Monday in September of odd-numbered years.',
);

const FILING_OPENS = cite(
  '32-606',
  'Neb. Rev. Stat. 32-606(1)',
  'Except as otherwise provided in subsection (4) of this section, if a candidate for an elective office is an incumbent of any elective office, the filing period for filing the candidate filing form shall be between January 5 and February 15 prior to the date of the primary election.',
);
const INCUMBENT_CLOSES = FILING_OPENS;
const OTHERS_CLOSE = cite(
  '32-606',
  'Neb. Rev. Stat. 32-606(1)',
  'All other candidates shall file for office between January 5 and March 1 prior to the date of the primary election.',
);
const WRITE_IN = cite(
  '32-615',
  'Neb. Rev. Stat. 32-615(1)',
  'Except as otherwise provided in subsection (2) of this section, any candidate engaged in or pursuing a write-in campaign shall file a notarized affidavit of his or her intent together with the receipt for any filing fee with the filing officer as provided in section 32-608 no earlier than January 5 and no later than the second Friday prior to the election.',
);
const WITHDRAWAL = cite(
  '32-622',
  'Neb. Rev. Stat. 32-622(1)',
  'If any person who has filed for elective office pursuant to subsection (1) of section 32-606 notifies the filing officer in writing duly acknowledged by March 1 before the primary election that he or she declines to be a candidate, the name shall not be printed on the primary election ballot, but no declination shall be effective after such date.',
);
const FIVE_PM = cite(
  '32-206',
  'Neb. Rev. Stat. 32-206(3)',
  'any filing or other act required to be performed by a specified day shall be performed by 5 p.m. of such day, except that if such day falls upon a Saturday, Sunday, or legal holiday, performance shall be required on the next business day.',
);
const WITH_SECRETARY_OF_STATE = cite(
  '32-607',
  'Neb. Rev. Stat. 32-607(2)(a)',
  '(a) For candidates for national, state, or congressional office, directors of public power and irrigation districts, directors of reclamation districts, directors of natural resources districts, directors of metropolitan utilities districts, members of the boards of educational service units, members of governing boards of community colleges, and other offices filled by election held in more than one county, in the office of the Secretary of State;',
);
const WITH_COUNTY = cite(
  '32-607',
  'Neb. Rev. Stat. 32-607(2)(b)',
  '(b) For officers elected within a county, in the office of the election commissioner or county clerk;',
);
const FEE_TWENTY_FIVE = cite(
  '32-608',
  'Neb. Rev. Stat. 32-608(2)(d)',
  '(d) For Regents of the University of Nebraska, members of the State Board of Education, and directors of metropolitan utilities districts, twenty-five dollars.',
);
const NO_FEE_UNPAID = cite(
  '32-608',
  'Neb. Rev. Stat. 32-608(4)',
  'No filing fee shall be required for any candidate filing for an office in which a per diem is paid rather than a salary or for which there is a salary of less than five hundred dollars per year.',
);
const ROAD_FILING = cite(
  '39-1606',
  'Neb. Rev. Stat. 39-1606(1)',
  '(1) Any resident property owner desiring to file for the office of trustee of a road improvement district may file for such office with the county clerk or election commissioner of the county in which the greater proportion in area of the district is located, not later than forty-five days before the election, by paying a filing fee of five dollars.',
);
const SID_FILING = cite(
  '31-735',
  'Neb. Rev. Stat. 31-735(1)',
  'Any person desiring to file for the office of trustee may file for such office with the election commissioner, or county clerk in counties having no election commissioner, of the county in which the greater proportion in area of the district is located not later than fifty days before the election.',
);
const SID_NO_FEE = cite('31-735', 'Neb. Rev. Stat. 31-735(1)', 'No filing fee shall be required.');

/** Where an office of the nonpartisan track set files, and its fee, by template key. */
type Filing = {
  readonly whereToFile: Computed<string>;
  readonly fee: Computed<FeeRule> | null;
};

const SECRETARY_OF_STATE = computed('the Secretary of State', WITH_SECRETARY_OF_STATE);
const COUNTY_OFFICER = computed('the election commissioner or county clerk', WITH_COUNTY);

const AIRPORT_UNPAID = cite(
  '3-611',
  'Neb. Rev. Stat. 3-611; Neb. Rev. Stat. 32-608(4)',
  'The members of the board shall not be entitled to compensation for their services but shall be entitled to reimbursement of expenses paid or incurred in the performance of the duties imposed upon them by the provisions of sections 3-601 to 3-622 … No filing fee shall be required for any candidate filing for an office in which a per diem is paid rather than a salary or for which there is a salary of less than five hundred dollars per year.',
);

const FILING_BY_KEY: Readonly<Record<string, Filing>> = {
  'metropolitan-utilities-directors': {
    whereToFile: SECRETARY_OF_STATE,
    fee: computed<FeeRule>({ kind: 'fixed', cents: 2500 }, FEE_TWENTY_FIVE),
  },
  // Directors serve without compensation (23-3535), so no fee (32-608(4)). A district in more than
  // one county files with the Secretary of State (32-607(2)(a)); the listing does not say which.
  'hospital-district-directors': {
    whereToFile: COUNTY_OFFICER,
    fee: computed<FeeRule>({ kind: 'none' }, NO_FEE_UNPAID),
  },
  // Board members serve without compensation (3-611), so no filing fee applies (32-608(4)).
  'county-airport-authority-members': {
    whereToFile: COUNTY_OFFICER,
    fee: computed<FeeRule>({ kind: 'none' }, AIRPORT_UNPAID),
  },
  // Regional metropolitan transit authority directors file with the county election commissioner
  // or county clerk (32-607(2)(b), 32-551).
  'omaha-transit-authority-directors': {
    whereToFile: COUNTY_OFFICER,
    fee: null,
  },
  // Natural resources district directors file with the Secretary of State (32-607(2)(a)).
  'natural-resources-district-board': {
    whereToFile: SECRETARY_OF_STATE,
    fee: null,
  },
  // Public power and irrigation district directors file with the Secretary of State (32-607(2)(a)).
  'public-power-or-irrigation-district-board': {
    whereToFile: SECRETARY_OF_STATE,
    fee: null,
  },
};

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** 25-2221: a last day on a Saturday, a Sunday or a holiday runs to the next day the office is open. */
function lastDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  const year = yearOf(d);
  const calendar: HolidayCalendar = {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
  return roll(d, 'next_business_day', calendar);
}

/** 32-401: the first Tuesday after the second Monday in May of an even-numbered year. */
export function statewidePrimary(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 2), TUESDAY);
}

/** 39-1606(2): the first Tuesday after the second Monday in September of an odd-numbered year. */
function roadImprovementElection(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 9, MONDAY, 2), TUESDAY);
}

function contest(date: IsoDate, kind: ContestOut['kind'], dateCitation: Citation): ContestOut {
  return { date, kind, party: null, dateCitation, electsOutright: false };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case NE_DISTRICT_STATEWIDE_PRIMARY:
      // The hospital district's general election is held with the statewide primary.
      return year % 2 === 0
        ? [contest(statewidePrimary(year), 'general', HOSPITAL_AT_PRIMARY)]
        : [];
    case NE_DISTRICT_PRIMARY_GENERAL:
      return year % 2 === 0
        ? [
            contest(statewidePrimary(year), 'primary', PRIMARY_DATE),
            contest(novemberElectionDay(year), 'general', GENERAL_DATE),
          ]
        : [];
    case NE_DISTRICT_ROAD_IMPROVEMENT:
      return year % 2 === 1
        ? [contest(roadImprovementElection(year), 'general', ROAD_ELECTION)]
        : [];
    case NE_DISTRICT_ANNUAL_MEETING:
    case NE_DISTRICT_PARENT_ELECTION:
    case NE_DISTRICT_SID:
      return [];
    default:
      throw new RangeError(`ne special districts: unknown schedule ${office.schedule}`);
  }
}

function track(
  kind: TrackKind,
  closesOn: Computed<IsoDate>,
  rest: Pick<TrackOut, 'fee' | 'signatures' | 'whereToFile'> &
    Partial<Omit<TrackOut, 'track' | 'closesOn'>>,
): TrackOut {
  return {
    track: kind,
    opensOn: null,
    closesOn,
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    alternatives: [],
    withdrawalDeadline: null,
    ...rest,
  };
}

/** 32-615(1): the second Friday before the election, no earlier than January 5. */
function writeInTrack(election: IsoDate, filing: Filing | undefined, holidays: StateHolidays) {
  // Two Fridays before a Tuesday election: 4 days, then 7 more.
  const secondFriday = daysBefore(election, 11);
  return track('write_in', computed(lastDay(secondFriday, holidays), WRITE_IN), {
    opensOn: computed(`${String(yearOf(election))}-01-05`, WRITE_IN),
    closesTime: computed('17:00', FIVE_PM),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    whereToFile: filing?.whereToFile ?? null,
    fee: filing?.fee ?? null,
  });
}

/**
 * 32-606(1): one form for every candidate whose name goes on the primary ballot, an incumbent's
 * period closing February 15 and every other candidate's March 1. A contest on the primary date
 * (the hospital district's general, or a nomination) has the two filing tracks and a write-in; a
 * general after a primary has only the write-in, since its candidates were nominated in May.
 */
function nonpartisanTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  const year = yearOf(contestRef.date);
  const filing = FILING_BY_KEY[office.templateKey];
  const onPrimaryDate = contestRef.date === statewidePrimary(year);
  if (!onPrimaryDate) {
    return contestRef.kind === 'general' ? [writeInTrack(contestRef.date, filing, holidays)] : [];
  }
  const opens = computed(`${String(year)}-01-05`, FILING_OPENS);
  const shared = {
    opensOn: opens,
    closesTime: computed('17:00', FIVE_PM),
    whereToFile: filing?.whereToFile ?? null,
    fee: filing?.fee ?? null,
  };
  return [
    track('incumbent', computed(lastDay(`${String(year)}-02-15`, holidays), INCUMBENT_CLOSES), {
      ...shared,
      signatures: computed({ kind: 'none' }, INCUMBENT_CLOSES),
      withdrawalDeadline: computed(lastDay(`${String(year)}-03-01`, holidays), WITHDRAWAL),
    }),
    track('nonpartisan', computed(lastDay(`${String(year)}-03-01`, holidays), OTHERS_CLOSE), {
      ...shared,
      signatures: computed({ kind: 'none' }, OTHERS_CLOSE),
      withdrawalDeadline: computed(lastDay(`${String(year)}-03-01`, holidays), WITHDRAWAL),
    }),
    writeInTrack(contestRef.date, filing, holidays),
  ];
}

/** 39-1606(1): no later than forty-five days before the election, with the county, for five dollars. */
function roadImprovementTracks(
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  return [
    track(
      'nonpartisan',
      computed(lastDay(daysBefore(contestRef.date, 45), holidays), ROAD_FILING),
      {
        fee: computed<FeeRule>({ kind: 'fixed', cents: 500 }, ROAD_FILING),
        signatures: computed({ kind: 'none' }, ROAD_FILING),
        whereToFile: computed(
          'the county clerk or election commissioner of the county in which the greater proportion in area of the district is located',
          ROAD_FILING,
        ),
      },
    ),
  ];
}

/** 31-735(1): no later than fifty days before the election, with the county, with no filing fee. */
function sidTrusteeTracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  return [
    track('nonpartisan', computed(lastDay(daysBefore(contestRef.date, 50), holidays), SID_FILING), {
      fee: computed<FeeRule>({ kind: 'none' }, SID_NO_FEE),
      signatures: computed({ kind: 'none' }, SID_FILING),
      whereToFile: computed(
        'the election commissioner or county clerk of the county in which the greater proportion in area of the district is located',
        SID_FILING,
      ),
    }),
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, with the Election
// Act's words where a step needs them. No registration step: the Nebraska Political Accountability
// and Disclosure Act's committee rule was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(section: string, quote: string, ruleCitation: string): Note {
  return { quote, sourceUrl: `${STATUTE}${section}`, ruleCitation };
}

const QUALIFIED = note(
  '32-607',
  'I hereby swear that I will abide by the laws of the State of Nebraska regarding the results of the primary and general elections, that I am a registered voter and qualified to be elected, and that I will serve if elected.',
  'Neb. Rev. Stat. 32-607(1)(a)',
);
const FILING_FORM = note(
  '32-606',
  'Any candidate may place his or her name on the primary election ballot by filing a candidate filing form prescribed by the Secretary of State as provided in section 32-607.',
  'Neb. Rev. Stat. 32-606(1)',
);
const AT_THE_MEETING = note(
  '35-506',
  'Election of directors of existing districts shall be held by the registered voters present at the regular annual meeting provided for in section 35-507 which is held in the calendar year during which the terms of directors are scheduled to expire.',
  'Neb. Rev. Stat. 35-506(2)',
);

type StepNotes = Partial<Record<RunPlanTemplateStep['id'], Note>>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds'>;

/** 03b's generic steps in their order, each with its generic `when`, anchor and form kinds. */
const GENERIC_STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [] },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [] },
  { id: 'collect_signatures', when: 'signatures', anchor: 'petition_due', formKinds: ['petition'] },
  { id: 'prepare_declaration', when: 'always', anchor: 'closes_on', formKinds: ['declaration'] },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [] },
  { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [] },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [] },
];

function template(notes: StepNotes): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: GENERIC_STEPS.map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      offsetDays: 0,
      ruleCitation: null,
      note: notes[step.id] ?? null,
    })),
    // 32-607(1)(a): the candidate swears on the form; 32-615(1) asks a write-in candidate for a
    // notarized affidavit, whose cost no statute read states.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const ELECTION_ACT_PLAN = template({
  check_eligibility: QUALIFIED,
  prepare_declaration: FILING_FORM,
});
const MEETING_PLAN = template({ choose_ballot_line: AT_THE_MEETING });
/** Road improvement trustees (39-1606(1)) and county airport authority members share the type. */
const OTHER_DISTRICT_PLAN = template({});

const RUN_PLAN_TYPES = [
  'fire-district-board',
  'water-district-board',
  'hospital-district-board',
  'special-district-other',
] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  if (officeTypeId === 'fire-district-board') {
    // Directors are elected at the annual meeting; no paper is filed for any track.
    return track === null ? MEETING_PLAN : null;
  }
  if (officeTypeId === 'special-district-other') {
    // Its road improvement trustees file under 39-1606(1) and its county airport authority members
    // under 32-606(1): the run plan keeps the generic steps without either section's words.
    return OTHER_DISTRICT_PLAN;
  }
  return ELECTION_ACT_PLAN;
}

export const neSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [
    NE_DISTRICT_STATEWIDE_PRIMARY,
    NE_DISTRICT_PRIMARY_GENERAL,
    NE_DISTRICT_ANNUAL_MEETING,
    NE_DISTRICT_PARENT_ELECTION,
    NE_DISTRICT_ROAD_IMPROVEMENT,
    NE_DISTRICT_SID,
  ],
  trackSets: [
    NE_DISTRICT_NONPARTISAN,
    NE_DISTRICT_NO_PAPERS,
    NE_DISTRICT_ROAD_TRUSTEE,
    NE_DISTRICT_SID_TRUSTEE,
  ],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    switch (office.trackSet) {
      case NE_DISTRICT_NONPARTISAN:
        return nonpartisanTracks(office, contestRef, holidays);
      case NE_DISTRICT_ROAD_TRUSTEE:
        return roadImprovementTracks(contestRef, holidays);
      case NE_DISTRICT_SID_TRUSTEE:
        return sidTrusteeTracks(contestRef, holidays);
      case NE_DISTRICT_NO_PAPERS:
        return [];
      default:
        throw new RangeError(`ne special districts: unknown track set ${office.trackSet}`);
    }
  },
  // 32-1033 gives the county's certificates "on or before the sixth Monday after the election", a
  // latest date rather than the day results are final, so no date is computed (D-322).
  certificationDate: () => null,
  runPlan,
};
