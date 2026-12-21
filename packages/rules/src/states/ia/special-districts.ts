// Iowa's special districts (D-950, D-951): the election dates and filing tracks of the boards the
// special-district fragment elects. Soil and water conservation district commissioners and county
// agricultural extension council members are elected at each general election on a nonpartisan
// ballot (39.21), nominated by petition filed with the county commissioner of elections by the
// sixty-ninth day before the election (161A.5, 176A.8); county public hospital trustees likewise
// (347.25). Benefited water district and rural improvement zone trustees are elected at elections
// no statute dates (357.13, 357H.6): their schedule gives no contest and they reach the data
// through notices (D-330).
import { addDays, daysBefore, novemberElectionDay, selectVersion } from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { localNominationFee } from './local-fee.ts';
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

const STATE = 'IA';
const CODE = 'https://www.legis.iowa.gov/docs/code/';

/** The general election of each even-numbered year (39.1). */
export const IA_DISTRICT_GENERAL = 'ia_district_general';
/** An election no statute dates (357.13, 357H.6): no contest is given. */
export const IA_DISTRICT_LOCAL = 'ia_district_local';
/** Soil and water conservation district commissioners' petitions (161A.5). */
export const IA_DISTRICT_SWCD = 'ia_district_swcd';
/** County agricultural extension council members' petitions (176A.8). */
export const IA_DISTRICT_EXTENSION = 'ia_district_extension';
/** County public hospital trustees' petitions (347.25). */
export const IA_DISTRICT_HOSPITAL = 'ia_district_hospital';
/** Trustees nominated for a locally dated election: no filing track is computed. */
export const IA_DISTRICT_BY_NOTICE = 'ia_district_by_notice';

/** The first general election whose calendar this part was checked against. */
const FROM: IsoDate = '2022-01-01';

function cite(citation: string, chapter: string, quote: string): Citation {
  return { citation, sourceUrl: `${CODE}${chapter}.pdf`, quote, validFrom: FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const GENERAL_DAY = cite(
  'Iowa Code § 39.1',
  '39',
  'The general election shall be held throughout the state on the first Tuesday after the first Monday in November of each even-numbered year.',
);

const CANVASS = cite(
  'Iowa Code § 50.24(1)',
  '50',
  'The county board of supervisors shall meet to canvass the vote on the first Tuesday after the day of each election to which this chapter is applicable, unless the law authorizing the election specifies another date for the canvass. If that Tuesday is a public holiday, section 4.1, subsection 34, controls.',
);

/** One board's petition rule at the general election. */
type PetitionRule = {
  readonly closes: Citation;
  /** Set only where the cited text states the hour (LR-2). */
  readonly closesTime: Computed<string> | null;
  readonly signatures: Computed<{ readonly kind: 'fixed'; readonly count: number }>;
  readonly whereToFile: Computed<string>;
};

const SWCD_CLOSES = cite(
  'Iowa Code § 161A.5(3)(c)',
  '161A',
  'The signed petitions shall be filed with the county commissioner of elections not later than 5:00 p.m. on the sixty-ninth day before the general election.',
);
const SWCD_PETITION = cite(
  'Iowa Code § 161A.5(3)(a)',
  '161A',
  'Nomination of candidates for the office of commissioner shall be made by petition in accordance with chapter 45, except that each candidate’s nominating petition shall be signed by at least twenty-five eligible electors of the district.',
);
const EXTENSION_SIGNATURES = cite(
  'Iowa Code § 176A.8(3)(a)',
  '176A',
  'To qualify for the election ballot, each nominee shall file a nominating petition signed by at least twenty-five eligible electors of the district with the county commissioner of elections at least sixty-nine days before the date of election.',
);
const HOSPITAL_PETITION = cite(
  'Iowa Code § 347.25(1)',
  '347',
  'The petition form shall be furnished by the county commissioner of elections, shall be signed by fifty eligible electors of the county, and shall be filed with the county commissioner of elections at least sixty-nine days before the date of the election.',
);

const PETITIONS: Readonly<Record<string, readonly Versioned<PetitionRule>[]>> = {
  [IA_DISTRICT_SWCD]: [
    {
      validFrom: FROM,
      validTo: null,
      rule: {
        closes: SWCD_CLOSES,
        closesTime: computed('17:00', SWCD_CLOSES),
        signatures: computed({ kind: 'fixed', count: 25 }, SWCD_PETITION),
        whereToFile: computed('the county commissioner of elections', SWCD_CLOSES),
      },
    },
  ],
  [IA_DISTRICT_EXTENSION]: [
    {
      validFrom: FROM,
      validTo: null,
      rule: {
        closes: EXTENSION_SIGNATURES,
        closesTime: null,
        signatures: computed({ kind: 'fixed', count: 25 }, EXTENSION_SIGNATURES),
        whereToFile: computed('the county commissioner of elections', EXTENSION_SIGNATURES),
      },
    },
  ],
  [IA_DISTRICT_HOSPITAL]: [
    {
      validFrom: FROM,
      validTo: null,
      rule: {
        closes: HOSPITAL_PETITION,
        closesTime: null,
        signatures: computed({ kind: 'fixed', count: 50 }, HOSPITAL_PETITION),
        whereToFile: computed('the county commissioner of elections', HOSPITAL_PETITION),
      },
    },
  ],
};

/** The petition deadline: the sixty-ninth day before the general election, always a Wednesday. */
const CLOSING_DAYS = 69;

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The general election of `year`, or null in an odd year (39.1). */
export function generalElectionDay(year: number): IsoDate | null {
  return year % 2 === 0 ? novemberElectionDay(year) : null;
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case IA_DISTRICT_GENERAL: {
      const date = generalElectionDay(year);
      if (date === null) {
        return [];
      }
      if (date < FROM) {
        throw new RangeError(`ia special districts: no general-election rule before ${FROM}`);
      }
      return [
        { date, kind: 'general', party: null, dateCitation: GENERAL_DAY, electsOutright: false },
      ];
    }
    case IA_DISTRICT_LOCAL:
      return [];
    default:
      throw new RangeError(`ia special districts: unknown schedule ${office.schedule}`);
  }
}

function isGeneral(contest: ContestRef): boolean {
  return contest.kind === 'general' && contest.date === generalElectionDay(yearOf(contest.date));
}

function tracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet === IA_DISTRICT_BY_NOTICE) {
    // 357.13(2) closes nominations twenty-five days before a date no statute sets: not computed.
    return [];
  }
  const versions = PETITIONS[office.trackSet];
  if (versions === undefined) {
    throw new RangeError(`ia special districts: unknown track set ${office.trackSet}`);
  }
  if (!isGeneral(contest)) {
    return [];
  }
  const rule = selectVersion(versions, contest.date);
  const deadline = computed(daysBefore(contest.date, CLOSING_DAYS), rule.closes);
  return [
    {
      track: 'nonpartisan',
      opensOn: null,
      closesOn: deadline,
      closesTime: rule.closesTime,
      petitionOpens: null,
      // Each cited section in the 2027 Code dates receipt of the petition.
      petitionDue: deadline.value >= '2027-01-01' ? deadline : null,
      fee: localNominationFee(deadline.value),
      signatures: rule.signatures,
      alternatives: [],
      whereToFile: rule.whereToFile,
      withdrawalDeadline: null,
    },
  ];
}

/** A state or federal holiday on `d`, from the calendar the composition gives. */
function isHoliday(d: IsoDate, holidays: StateHolidays): boolean {
  return holidays(yearOf(d)).holidays.some((holiday) => holiday.date === d);
}

/**
 * The county canvass: the first Tuesday after the election, moved by 4.1(34) to the next day when
 * that Tuesday is a holiday (50.24).
 */
function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (office.schedule !== IA_DISTRICT_GENERAL || !isGeneral(contest)) {
    return null;
  }
  let date = addDays(contest.date, 7);
  while (isHoliday(date, holidays)) {
    date = addDays(date, 1);
  }
  return computed(date, CANVASS);
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, each with its
// generic `when` and form kinds. The petition is filed with the nomination papers, so
// `collect_signatures` anchors to the closing day with the section's words.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function steps(petition: Citation, closes: Citation): readonly Generic[] {
  return [
    { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: null },
    { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
    {
      id: 'collect_signatures',
      when: 'signatures',
      anchor: 'closes_on',
      formKinds: ['petition'],
      note: note(petition),
    },
    {
      id: 'prepare_declaration',
      when: 'always',
      anchor: 'closes_on',
      formKinds: ['declaration'],
      note: null,
    },
    { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
    {
      id: 'file_paperwork',
      when: 'always',
      anchor: 'closes_on',
      formKinds: [],
      note: note(closes),
    },
    { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
  ];
}

function plan(petition: Citation, closes: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: FROM,
    steps: steps(petition, closes).map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      offsetDays: 0,
      ruleCitation: null,
    })),
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

// The commissioners' and the hospital trustees' types: `special-district-other` also holds trustees
// who file no papers the part computes, so the extension council keeps the generic plan.
const PLANS: Readonly<Record<string, RunPlanTemplate>> = {
  'soil-water-conservation-board': plan(SWCD_PETITION, SWCD_CLOSES),
  'hospital-district-board': plan(HOSPITAL_PETITION, HOSPITAL_PETITION),
};

const RUN_PLAN_TYPES = Object.keys(PLANS);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  const template = PLANS[officeTypeId];
  if (template === undefined || on < FROM) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? template : null;
}

export const iaSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [IA_DISTRICT_GENERAL, IA_DISTRICT_LOCAL],
  trackSets: [IA_DISTRICT_SWCD, IA_DISTRICT_EXTENSION, IA_DISTRICT_HOSPITAL, IA_DISTRICT_BY_NOTICE],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => tracks(office, contest),
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan,
};
