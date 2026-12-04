// Mississippi's special districts (D-950): the elections of the Mississippi Levee District's
// commissioners, the one district board of this family whose members the voters elect. Section 231
// of the constitution leaves the time of the election to law; the dates come from the Secretary of
// State's published election calendars, which name Chapter 85, Laws of 1930, for them, and no other
// year is given (D-330). The runoff is held three weeks after the general (Section 3, Chapter 85,
// Laws of 1930, as amended in 2010). A candidate is put on the ballot by a petition of fifty
// electors filed not less than thirty days before the election (Section 2, Chapter 85, Laws of
// 1930, as amended in 1983); that day is always a Sunday, and the 2024 and 2026 calendars move it
// to the Monday after.
import { addDays, daysBefore, roll } from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  OfficeRef,
  SignatureRule,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'MS';
const CONSTITUTION =
  'https://sos.ms.gov/content/documents/ed_pubs/pubs/Mississippi_Constitution.pdf';
const RUNOFF_ACT =
  'https://billstatus.ls.state.ms.us/documents/2010/html/SB/2800-2899/SB2803SG.htm';
const GUIDE_2022 =
  'https://www.sos.ms.gov/content/documents/elections/candidate%20qualifying/2022%20Candidate%20Qualifying%20Guide_FINAL.pdf';

/** The Mississippi Levee District's June general election and its runoff. */
export const MS_DISTRICT_LEVEE = 'ms_district_levee';
/** A levee commissioner's petition of fifty electors, filed with the circuit clerk. */
export const MS_DISTRICT_LEVEE_PETITION = 'ms_district_levee_petition';

/** The earliest contest the fixtures reproduce (D-330). */
const VALID_FROM: IsoDate = '2022-01-01';

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const RUNOFF: Citation = {
  citation: 'Section 3, Chapter 85, Laws of 1930, as amended by Chapter 438, Laws of 2010',
  sourceUrl: RUNOFF_ACT,
  quote:
    'The elections to be held as provided for in Section 4 and Section 5 of Chapter 85, Laws of 1930, shall be general elections, and runoff general elections shall be held three (3) weeks thereafter.',
  validFrom: VALID_FROM,
  validTo: null,
};

const PETITION: Citation = {
  citation: 'Section 2(b), Chapter 85, Laws of 1930, as amended by Chapter 317, Laws of 1983',
  sourceUrl: CONSTITUTION,
  quote:
    'The County Election Commissioners shall have printed on the ballot for any election provided for hereunder the name of any candidate who shall have been requested to be a candidate for the office of commissioner from his county by a petition filed not less than thirty (30) days previous to the date of the election and signed by not less than fifty (50) qualified electors of the county and of the levee district wherein the candidate resides.',
  validFrom: '1983-04-15',
  validTo: null,
};

const WHERE_TO_FILE: Citation = {
  citation: 'Mississippi Secretary of State, 2022 Candidate Qualifying Guide',
  sourceUrl: GUIDE_2022,
  quote:
    'Filed with the Circuit Clerk’s Office in the county and levee district from which election is sought',
  validFrom: VALID_FROM,
  validTo: null,
};

function calendarCitation(year: number, url: string, quote: string): Citation {
  return {
    citation: 'Chapter 85, Laws of 1930, as the Secretary of State’s election calendar applies it',
    sourceUrl: url,
    quote,
    validFrom: `${String(year)}-01-01`,
    validTo: `${String(year)}-12-31`,
  };
}

/**
 * The general election of each year a published calendar gives. A year no calendar has published
 * has no contest: the date is not known yet.
 */
const GENERAL_ELECTIONS: Readonly<Record<number, Computed<IsoDate>>> = {
  2022: computed(
    '2022-06-07',
    calendarCitation(
      2022,
      'https://www.sos.ms.gov/content/documents/elections/2022%20Elections%20Calendar.pdf',
      'Mississippi Levee Commissioners General Election. Bolivar, Humphreys, Sharkey & Washington counties (General Laws: 1930, Ch. 85; 1968, Ch. 574; 1983, Ch. 317; and 2010, Ch. 438)',
    ),
  ),
  2024: computed(
    '2024-06-04',
    calendarCitation(
      2024,
      'https://www.sos.ms.gov/content/documents/Elections/2024%20Website%20Calendar.pdf',
      '4th GENERAL ELECTION DAY: Mississippi Levee Commissioner Districts (Washington, Bolivar, and Issaquena Counties) Ch. 85 of the Laws of 1930, Section 5.',
    ),
  ),
  2026: computed(
    '2026-06-02',
    calendarCitation(
      2026,
      'https://www.sos.ms.gov/content/documents/elections/2026%20Elections%20Calendar.pdf',
      '2nd Mississippi Levee Board General Election. Bolivar, Humphreys, Sharkey & Washington counties (General Laws: 1930, Ch. 85; 1968, Ch. 574; 1983, Ch. 317; and 2010, Ch. 438).',
    ),
  ),
};

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function contest(date: IsoDate, kind: ContestOut['kind'], dateCitation: Citation): ContestOut {
  return { date, kind, party: null, dateCitation, electsOutright: false };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  if (office.schedule !== MS_DISTRICT_LEVEE) {
    throw new RangeError(`ms special districts: unknown schedule ${office.schedule}`);
  }
  const general = GENERAL_ELECTIONS[year];
  if (general === undefined) {
    return [];
  }
  return [
    contest(general.value, 'general', general.citation),
    contest(addDays(general.value, 21), 'general_runoff', RUNOFF),
  ];
}

/** A last day that falls when the circuit clerk's office is closed moves to the next business day. */
function nextBusinessDay(d: IsoDate, holidays: StateHolidays): IsoDate {
  const year = yearOf(d);
  const calendar: HolidayCalendar = {
    state: STATE,
    year,
    holidays: [...holidays(year).holidays, ...holidays(year + 1).holidays],
  };
  return roll(d, 'next_business_day', calendar);
}

/**
 * The independent candidate's petition, due thirty days before the general election. The runoff
 * has no filing: its candidates are the general's two leaders.
 */
function petitionTracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  return [
    {
      track: 'independent',
      opensOn: null,
      closesOn: computed(nextBusinessDay(daysBefore(contestRef.date, 30), holidays), PETITION),
      closesTime: null,
      petitionOpens: null,
      petitionDue: null,
      // The 2022 and 2024 guides ask a fee of one hundred dollars and the 2026 guide none: no
      // value is given.
      fee: null,
      signatures: computed<SignatureRule>({ kind: 'fixed', count: 50 }, PETITION),
      alternatives: [],
      whereToFile: computed(
        'the circuit clerk of the county and levee district from which election is sought',
        WHERE_TO_FILE,
      ),
      withdrawalDeadline: null,
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order. The petition is
// filed with the qualifying statement, so its step is due on the closing day.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds'>;

const PETITION_NOTE: Note = {
  quote: PETITION.quote,
  sourceUrl: CONSTITUTION,
  ruleCitation: PETITION.citation,
};
const ELECTORS_NOTE: Note = {
  quote:
    'All of said commissioners shall be qualified electors of the respective counties or parts of counties from which they may be chosen',
  sourceUrl: CONSTITUTION,
  ruleCitation: 'Miss. Const. 1890, Art. 11, section 230',
};

/** 03b's generic steps in their order, each with its generic `when` and form kinds. */
const STEPS: readonly (Generic & { readonly note: Note | null })[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: ELECTORS_NOTE },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'closes_on',
    formKinds: ['petition'],
    note: PETITION_NOTE,
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: null,
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
];

const LEVEE_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: STEPS.map((step) => ({
    id: step.id,
    when: step.when,
    anchor: step.anchor,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
    note: step.note,
  })),
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

const RUN_PLAN_TYPES = ['water-district-board'] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  return track === null || track === 'independent' ? LEVEE_PLAN : null;
}

export const msSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [MS_DISTRICT_LEVEE],
  trackSets: [MS_DISTRICT_LEVEE_PETITION],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    if (office.trackSet !== MS_DISTRICT_LEVEE_PETITION) {
      throw new RangeError(`ms special districts: unknown track set ${office.trackSet}`);
    }
    return petitionTracks(contestRef, holidays);
  },
  // No canvass section of the levee district's act was read, so no date is computed (D-322).
  certificationDate: () => null,
  runPlan,
};
