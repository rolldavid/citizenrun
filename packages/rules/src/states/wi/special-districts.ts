// Wisconsin's special districts (D-950, D-951):
// 1. Public inland lake protection and rehabilitation districts (Wis. Stat. 33.28(2)(c), 33.30):
//    elected by secret ballot at the district's annual meeting between May 22 and September 8; no
//    statewide date exists and no paper is filed (D-330).
// 2. Elected town sanitary districts (Wis. Stat. 60.74(3)(b), 60.75(2)): where the town board has
//    provided for election of commissioners, subsequent commissioners are elected at the regular
//    spring election on the first Tuesday in April (5.02(21)) for staggered 6-year terms, with
//    nomination papers circulated from December 1 and filed by 5 p.m. on the first Tuesday in
//    January (8.10(2)(a)) with the clerk of the town holding the largest portion of the district.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { TUESDAY, addDays, isBusinessDay, nthWeekdayOfMonth } from '../../dates.ts';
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

const STATE = 'WI';
const APRIL = 4;
const JANUARY = 1;
const DECEMBER = 12;
const CLOSING_TIME = '17:00';
const STATUTES = 'https://docs.legis.wisconsin.gov/document/statutes/';

/** A lake district's annual meeting, scheduled by the district itself (33.30(1)). */
export const WI_DISTRICT_ANNUAL_MEETING = 'wi_district_annual_meeting';
/** No paper is filed: the commissioners are elected at the annual meeting (33.30(3)(a)). */
export const WI_DISTRICT_NO_PAPERS = 'wi_district_no_papers';
/** An elected town sanitary district's regular spring election on the first Tuesday in April (60.74(3)(b)). */
export const WI_DISTRICT_SANITARY_SPRING = 'wi_district_sanitary_spring';
/** Nomination papers for elected town sanitary district commissioners, due 5 p.m. first Tuesday in January (8.10(2)(a)). */
export const WI_DISTRICT_SANITARY_PAPERS = 'wi_district_sanitary_papers';

/** The office type of the elected lake and town sanitary district commissioners. */
export const LAKE_COMMISSIONERS_TYPE = 'special-district-other';

/**
 * The sections' pages carry no effective date for their current wording (33.30 was last amended by
 * 2023 Wis. Act 62), so the part serves 2022 on, the earliest year a family test asks about (D-330).
 */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';

/** A statute text the part rests on; no contest or track carries it, because none is computed. */
export type Basis = Pick<Citation, 'citation' | 'sourceUrl' | 'quote'>;

/** The three elected commissioners and their electorate. */
export const ELECTED_BY_MEETING: Basis = {
  citation: 'Wis. Stat. 33.28(2)(c)',
  sourceUrl: `${STATUTES}33.28`,
  quote:
    'Three electors or owners of property within the district elected by secret ballot by the qualified electors and property owners within the district, for staggered 3-year terms.',
};

/** The annual meeting's dates, set by the district within a statutory window. */
export const MEETING_WINDOW: Basis = {
  citation: 'Wis. Stat. 33.30(1)',
  sourceUrl: `${STATUTES}33.30`,
  quote:
    'Every district shall have an annual meeting. Each annual meeting shall be scheduled during the time period between May 22 and September 8 unless scheduled outside those dates by majority vote of the previous annual meeting.',
};

/** The election itself, by those who attend the meeting. */
export const ELECTED_AT_MEETING: Basis = {
  citation: 'Wis. Stat. 33.30(3)(a)',
  sourceUrl: `${STATUTES}33.30`,
  quote:
    'Elect by secret ballot one or more commissioners to fill vacancies occurring in the elected membership of the district board.',
};

const SANITARY_SPRING: Citation = {
  citation: 'Wis. Stat. 60.74(3)(b), 5.02(21)',
  sourceUrl: `${STATUTES}60.74`,
  quote:
    'After the first commissioners are elected, all subsequent commissioners shall be elected at a regular spring election.',
  validFrom: VALID_FROM,
  validTo: null,
};

const SANITARY_PAPERS: Citation = {
  citation: 'Wis. Stat. 8.10(2)(a), 60.74(3)(b)',
  sourceUrl: `${STATUTES}8.10`,
  quote:
    'Nomination papers for offices to be filled at the spring election may be circulated no sooner than December 1 preceding the election and may be filed no later than 5 p.m. on the first Tuesday in January preceding the election, or the next day if Tuesday is a holiday, except as authorized in this paragraph.',
  validFrom: VALID_FROM,
  validTo: null,
};

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`WI special districts: no rules for ${String(year)}`);
  }
}

function papersDeadline(electionYear: number, holidays: StateHolidays): IsoDate {
  const tuesday = nthWeekdayOfMonth(electionYear, JANUARY, TUESDAY, 1);
  return isBusinessDay(tuesday, holidays(electionYear)) ? tuesday : addDays(tuesday, 1);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule === WI_DISTRICT_ANNUAL_MEETING) {
    assertServed(year);
    // The meeting's date is each district's, never a statewide date (33.30(1)).
    return [];
  }
  if (office.schedule === WI_DISTRICT_SANITARY_SPRING) {
    assertServed(year);
    return [
      {
        date: nthWeekdayOfMonth(year, APRIL, TUESDAY, 1),
        kind: 'general',
        party: null,
        dateCitation: SANITARY_SPRING,
        electsOutright: false,
      },
    ];
  }
  throw new RangeError(`WI special districts: unknown schedule ${office.schedule}`);
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet === WI_DISTRICT_NO_PAPERS) {
    // Ballots go to the electors and property owners at the meeting; no nomination paper is filed.
    return [];
  }
  if (office.trackSet === WI_DISTRICT_SANITARY_PAPERS) {
    if (contest.kind !== 'general') return [];
    const year = Number(contest.date.slice(0, 4));
    const due = computed(papersDeadline(year, holidays), SANITARY_PAPERS);
    return [
      {
        track: 'nonpartisan',
        opensOn: null,
        closesOn: due,
        closesTime: computed(CLOSING_TIME, SANITARY_PAPERS),
        petitionOpens: computed(`${String(year - 1)}-${String(DECEMBER)}-01`, SANITARY_PAPERS),
        petitionDue: due,
        fee: computed({ kind: 'none' }, SANITARY_PAPERS),
        signatures: null,
        alternatives: [],
        whereToFile: computed(
          'the clerk of the town that holds the largest portion of the sanitary district',
          SANITARY_PAPERS,
        ),
        withdrawalDeadline: null,
      },
    ];
  }
  throw new RangeError(`WI special districts: unknown track set ${office.trackSet}`);
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// `when`, anchors and form kinds, and no note. The office type is shared with the placeholder
// office PIPE-expand step 3 gives every district the fragment does not classify, so a note quoting
// chapter 33 would be wrong for those districts. No registration step: no campaign-finance rule for
// a district office was read for this family, and the step is optional.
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

const DISTRICT_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: GENERIC_STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
    note: null,
  })),
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/**
 * Lake district commissioners file no paper (`track === null`); elected town sanitary district
 * commissioners file nonpartisan nomination papers (`track === 'nonpartisan'`).
 */
function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    officeTypeId !== LAKE_COMMISSIONERS_TYPE ||
    on < VALID_FROM ||
    (track !== null && track !== 'nonpartisan')
  ) {
    return null;
  }
  return DISTRICT_PLAN;
}

export const wiSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [WI_DISTRICT_ANNUAL_MEETING, WI_DISTRICT_SANITARY_SPRING],
  trackSets: [WI_DISTRICT_NO_PAPERS, WI_DISTRICT_SANITARY_PAPERS],
  runPlanOfficeTypes: [LAKE_COMMISSIONERS_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  // No section read gives a statewide certification date for district elections.
  certificationDate: () => null,
  runPlan,
};
