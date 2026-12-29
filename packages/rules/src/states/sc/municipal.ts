// South Carolina's municipal family part (D-950): mayors, councils and commissioners of public
// works. Each municipal governing body sets by ordinance the time of its general elections
// (S.C. Code § 5-15-50) and the time for filing (§ 5-15-70), so the family's schedule gives no
// contest and its track set no track (D-330; PIPE-rules-fixtures rule 7). The run plans quote the
// general statutes on nomination by statement of candidacy or petition.
import { GENERIC_RUN_PLAN_STEPS } from '@citizenrun/shared';
import type { StateRulesPart } from '../../compose.ts';
import {
  SATURDAY,
  addDays,
  firstWeekdayAfter,
  novemberElectionDay,
  nthWeekdayOfMonth,
} from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  IsoDate,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const CHAPTER_15 = 'https://www.scstatehouse.gov/code/t05c015.php';
const CHAPTER_31 = 'https://www.scstatehouse.gov/code/t05c031.php';

/** The day of a municipality's general election: set by its governing body, never computed. */
export const SC_MUNI_LOCAL_DATE = 'sc_muni_local_date';
/** Odd-year November municipal election under S.C. Code § 5-15-50(B)(2), (C), (D) from 2027. */
export const SC_MUNI_ODD_NOVEMBER = 'sc_muni_odd_november';
/** Odd-year November on a four-year cycle starting in 2029 under S.C. Code §§ 5-15-45, 5-15-50. */
export const SC_MUNI_ODD_NOVEMBER_4YR = 'sc_muni_odd_november_4yr';
/** Odd-year April municipal election under S.C. Code § 5-15-50(B)(1) from 2027. */
export const SC_MUNI_ODD_APRIL = 'sc_muni_odd_april';
/** Even-year November municipal election retained under S.C. Code § 5-15-50(E) from 2028. */
export const SC_MUNI_EVEN_NOVEMBER = 'sc_muni_even_november';
/** Even-year April municipal election retained under S.C. Code § 5-15-50(E) from 2028. */
export const SC_MUNI_EVEN_APRIL = 'sc_muni_even_april';
/** Statements of candidacy and petitions filed in a period the governing body sets by ordinance. */
export const SC_MUNI_LOCAL_FILING = 'sc_muni_local_filing';

const ACT_213_ODD_CITE: Citation = {
  citation: 'S.C. Code §§ 5-15-45, 5-15-50(B)-(D) (2026 Act No. 213)',
  sourceUrl: CHAPTER_15,
  quote:
    'Municipal general elections must be established in odd-numbered years as follows: (1) on the first Tuesday after the first Monday in April; or (2) on the first Tuesday after the first Monday in November.',
  validFrom: '2027-01-01',
  validTo: null,
};

const ACT_213_EVEN_CITE: Citation = {
  citation: 'S.C. Code §§ 5-15-45, 5-15-50(E) (2026 Act No. 213)',
  sourceUrl: CHAPTER_15,
  quote:
    'A municipality whose last general election was held on the first Tuesday after the first Monday in April or November of an even-numbered year may retain that election date.',
  validFrom: '2027-01-01',
  validTo: null,
};

/** First Tuesday after the first Monday in April. */
function aprilElectionDay(year: number): IsoDate {
  return addDays(nthWeekdayOfMonth(year, 4, 1, 1), 1);
}

function contests(input: {
  readonly office: { readonly schedule: string };
  readonly year: number;
}): readonly ContestOut[] {
  const { year } = input;
  switch (input.office.schedule) {
    case SC_MUNI_LOCAL_DATE:
      return [];
    case SC_MUNI_ODD_NOVEMBER:
      if (year < 2027 || year % 2 === 0) return [];
      return [
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: ACT_213_ODD_CITE,
          electsOutright: true,
        },
      ];
    case SC_MUNI_ODD_NOVEMBER_4YR:
      if (year < 2029 || (year - 2029) % 4 !== 0) return [];
      return [
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: ACT_213_ODD_CITE,
          electsOutright: true,
        },
      ];
    case SC_MUNI_ODD_APRIL:
      if (year < 2027 || year % 2 === 0) return [];
      return [
        {
          date: aprilElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: ACT_213_ODD_CITE,
          electsOutright: true,
        },
      ];
    case SC_MUNI_EVEN_NOVEMBER:
      if (year < 2028 || year % 2 !== 0) return [];
      return [
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: ACT_213_EVEN_CITE,
          electsOutright: true,
        },
      ];
    case SC_MUNI_EVEN_APRIL:
      if (year < 2028 || year % 2 !== 0) return [];
      return [
        {
          date: aprilElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: ACT_213_EVEN_CITE,
          electsOutright: true,
        },
      ];
    default:
      throw new RangeError(`sc municipal: unknown schedule ${input.office.schedule}`);
  }
}

/** With no contest there is no track: the filing period counts from a locally set election day. */
function filingTracks(input: {
  readonly office: { readonly trackSet: string };
}): readonly TrackOut[] {
  switch (input.office.trackSet) {
    case SC_MUNI_LOCAL_FILING:
      return [];
    default:
      throw new RangeError(`sc municipal: unknown track set ${input.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the generic steps, with notes quoting the general
// statutes on municipal nominations.

/** 2026 Act No. 113 rewrote § 5-15-60, the section the ballot-line note quotes, from this day. */
export const SC_MUNI_RUN_PLAN_FROM: IsoDate = '2026-04-06';
/** 2026 Act No. 213 limits party nominations to municipalities under 39,000 from this day. */
export const SC_MUNI_RUN_PLAN_2027: IsoDate = '2027-01-01';

type Note = NonNullable<RunPlanTemplateStep['note']>;

const ELIGIBILITY: Note = {
  quote:
    'Mayors and councilmen shall be qualified electors of the municipality and, if they are elected subject to residential or ward requirements as provided in this section, they shall be qualified electors of the ward prescribed for their election qualification.',
  sourceUrl: CHAPTER_15,
  ruleCitation: 'S.C. Code § 5-15-20',
};
const COMMISSIONER_ELIGIBILITY: Note = {
  quote:
    'the elector shall vote for three citizens of the city or town whose terms of office shall be respectively two, four and six years',
  sourceUrl: CHAPTER_31,
  ruleCitation: 'S.C. Code § 5-31-210',
};
const BALLOT_LINE_UNTIL_2027: Note = {
  quote:
    'If nonpartisan elections are not provided for, nomination of candidates for municipal offices may be by party primary, party convention or by petition in accordance with the provisions of this chapter, the applicable provisions of the state election laws and the rules of municipal political party organizations not in conflict therewith.',
  sourceUrl: CHAPTER_15,
  ruleCitation: 'S.C. Code § 5-15-60',
};
const BALLOT_LINE_FROM_2027: Note = {
  quote:
    'If nonpartisan elections are not provided for, nomination of candidates for municipal offices may be by party primary, party convention or by petition only in municipalities with populations under thirty-nine thousand according to the most recent official United States census.',
  sourceUrl: CHAPTER_15,
  ruleCitation: 'S.C. Code § 5-15-60(B)(1)',
};
const SIGNATURES: Note = {
  quote:
    'A nomination petition must bear the signatures of not less than five percent of the qualified electors of the geographical area of the office for which he offers as a candidate.',
  sourceUrl: CHAPTER_15,
  ruleCitation: 'S.C. Code § 5-15-110',
};
const STATEMENT: Note = {
  quote:
    'When the filing by statement of candidacy is authorized, the individual candidate shall file the statement with the commission not later than sixty days prior to the election and the commission shall place the name of the candidate upon the ballot.',
  sourceUrl: CHAPTER_15,
  ruleCitation: 'S.C. Code § 5-15-70',
};
const FILING: Note = {
  quote:
    'Each municipal governing body shall determine by ordinance the time for filing nominating petitions, holding primary elections or conventions, the time for entry of candidates for nominations in municipal party primary elections or conventions, the time for closing of entries, and the time and manner of filing by candidates in nonpartisan elections.',
  sourceUrl: CHAPTER_15,
  ruleCitation: 'S.C. Code § 5-15-70',
};

/** The office types whose run plan this part answers. */
export const SC_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council', 'city-officer'] as const;

function notesFor(
  officeTypeId: string,
  on: IsoDate,
): Readonly<Partial<Record<RunPlanTemplateStep['id'], Note>>> {
  return {
    check_eligibility: officeTypeId === 'city-officer' ? COMMISSIONER_ELIGIBILITY : ELIGIBILITY,
    choose_ballot_line: on < SC_MUNI_RUN_PLAN_2027 ? BALLOT_LINE_UNTIL_2027 : BALLOT_LINE_FROM_2027,
    collect_signatures: SIGNATURES,
    prepare_declaration: STATEMENT,
    file_paperwork: FILING,
  };
}

function runPlanTemplate(officeTypeId: string, on: IsoDate): RunPlanTemplate {
  const notes = notesFor(officeTypeId, on);
  return {
    state: 'SC',
    validFrom: on < SC_MUNI_RUN_PLAN_2027 ? SC_MUNI_RUN_PLAN_FROM : SC_MUNI_RUN_PLAN_2027,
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

/**
 * The family's offices have no track (no contest is computed), so the plan is the same for every
 * track argument, `null` included.
 */
function runPlan(
  officeTypeId: string,
  _track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(SC_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  if (on < SC_MUNI_RUN_PLAN_FROM) {
    return null;
  }
  return runPlanTemplate(officeTypeId, on);
}

const MUNICIPAL_CANVASS: Citation = {
  citation: 'S.C. Code §§ 5-15-100, 5-15-175, 7-17-20',
  sourceUrl: CHAPTER_15,
  quote:
    'Municipal election commissions certify results not later than three days following the election, and county boards certifying municipal elections transmit statements by noon on the Saturday next following the election (by law, not later than the Saturday after the vote).',
  validFrom: '2016-01-01',
  validTo: null,
};

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general' && contest.kind !== 'general_runoff') {
    return null;
  }
  return { value: firstWeekdayAfter(contest.date, SATURDAY), citation: MUNICIPAL_CANVASS };
}

/** South Carolina's municipal family: offices elected on days each municipality sets. */
export const scMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [
    SC_MUNI_LOCAL_DATE,
    SC_MUNI_ODD_NOVEMBER,
    SC_MUNI_ODD_NOVEMBER_4YR,
    SC_MUNI_ODD_APRIL,
    SC_MUNI_EVEN_NOVEMBER,
    SC_MUNI_EVEN_APRIL,
  ],
  trackSets: [SC_MUNI_LOCAL_FILING],
  runPlanOfficeTypes: [...SC_MUNI_RUN_PLAN_TYPES],
  contests,
  filingTracks,
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan,
};
