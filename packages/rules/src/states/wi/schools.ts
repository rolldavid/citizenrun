// Wisconsin's school and education boards (D-950, D-951): school boards and the State
// Superintendent of Public Instruction are elected at the spring election, the first Tuesday in
// April (Wis. Stat. 5.02(21), 120.06(1), 119.08(2), 8.25(4)(a)). Candidates file by 5 p.m. on the
// first Tuesday in January, or the next day if that Tuesday is a holiday (8.10(2)(a),
// 120.06(6)(b)2.); nomination papers circulate from December 1 (8.10(2)(a)). The spring primary is
// held only when more candidates file than the statute allows (8.11, 120.06(7)(b)), so it is never
// a contest (P6 item 4). A filed declaration or nomination paper cannot be withdrawn (120.06(7)(a),
// 8.35(1)), so no track has a withdrawal deadline. No section read sets a filing fee.
import { TUESDAY, addDays, nthWeekdayOfMonth } from '../../dates.ts';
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
import { statutePage } from './statutes.ts';

const STATE = 'WI';

/** The spring election of every year (5.02(21)): the school boards. */
export const WI_SCHOOL_SPRING = 'wi_school_spring';
/** The spring election of 1917 and every fourth year after it (8.25(4)(a)): the State Superintendent. */
export const WI_SCHOOL_SUPERINTENDENT = 'wi_school_superintendent';

/**
 * The earliest spring election whose published notice is read beside the current text of 8.10,
 * 120.06 and 8.25 (the 2024 notice); the part answers no contest before it.
 */
const TEXT_FROM: IsoDate = '2024-01-01';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: TEXT_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const SPRING_DATE = cite(
  'Wis. Stat. 5.02(21)',
  statutePage('5.02'),
  'means the election held on the first Tuesday in April to elect judicial, educational and municipal officers',
);
const SUPERINTENDENT_YEARS = cite(
  'Wis. Stat. 8.25(4)(a)',
  statutePage('8.25'),
  'A state superintendent shall be elected on the first Tuesday in April 1917 and quadrennially thereafter.',
);
const NOMINATION_PAPERS = cite(
  'Wis. Stat. 8.10(2)(a)',
  statutePage('8.10'),
  'Nomination papers for offices to be filled at the spring election may be circulated no sooner than December 1 preceding the election and may be filed no later than 5 p.m. on the first Tuesday in January preceding the election, or the next day if Tuesday is a holiday, except as authorized in this paragraph.',
);
const SCHOOL_DECLARATION = cite(
  'Wis. Stat. 120.06(6)(b)2.',
  statutePage('120.06'),
  'Except as authorized in this paragraph, no later than 5 p.m. on the first Tuesday in January prior to the spring election, or on the next day if Tuesday is a holiday, any qualified elector of the school district may file a sworn declaration of candidacy with the school district clerk in the form provided in s. 8.21 at the place specified in the notice.',
);
const STATEWIDE_SIGNATURES = cite(
  'Wis. Stat. 8.10(3)(a)',
  statutePage('8.10'),
  'For statewide offices, not less than 2,000 nor more than 4,000 electors.',
);
const MILWAUKEE_DISTRICT_SIGNATURES = cite(
  'Wis. Stat. 8.10(3)(i)',
  statutePage('8.10'),
  'not less than 400 nor more than 800 electors for members of the board of school directors elected from election districts',
);
const STATE_FILING = cite(
  'Wis. Stat. 8.10(6)(a)',
  statutePage('8.10'),
  'For state offices or seats on a metropolitan sewerage commission, if the commissioners are elected under s. 200.09 (11) (am), in the office of the elections commission.',
);
const CITY_FILING = cite(
  'Wis. Stat. 8.10(6)(c)',
  statutePage('8.10'),
  'For city offices and other offices voted for exclusively within the municipality, except the office of county supervisor, in the office of the municipal clerk or board of election commissioners.',
);

/** The Milwaukee board of school directors (ch. 119): nomination papers under 8.10, not 120.06. */
const MILWAUKEE_KEY = /^milwaukee-board-of-school-directors-/;
const MILWAUKEE_DISTRICTS_KEY = 'milwaukee-board-of-school-directors-districts';
const SUPERINTENDENT_TYPE = 'state-education-board';
const SCHOOL_BOARD_TYPE = 'school-board';

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function assertServed(year: number): void {
  if (year < yearOf(TEXT_FROM)) {
    throw new RangeError(`wi schools: no spring election text is read for ${String(year)}`);
  }
}

/** The first Tuesday in April (5.02(21)). */
function springDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 4, TUESDAY, 1);
}

function springContest(year: number, citation: Citation): ContestOut {
  return {
    date: springDate(year),
    kind: 'general',
    party: null,
    dateCitation: citation,
    electsOutright: false,
  };
}

/** 8.10(2)(a), 120.06(6)(b)2.: the first Tuesday in January, or the next day if it is a holiday. */
function filingDay(year: number, holidays: StateHolidays): IsoDate {
  const tuesday = nthWeekdayOfMonth(year, 1, TUESDAY, 1);
  const holiday = holidays(year).holidays.some((h) => h.date === tuesday);
  return holiday ? addDays(tuesday, 1) : tuesday;
}

/** A ch. 120 board (common, union high and unified districts) files its declaration with the clerk. */
function isChapter120Board(office: OfficeRef): boolean {
  return office.officeTypeId === SCHOOL_BOARD_TYPE && !MILWAUKEE_KEY.test(office.templateKey);
}

// The clerk's notice confirms papers for this district and election only. Section 120.06
// alone does not establish a local requirement or which signature range applies.
const CEDARBURG_2027: Citation = {
  citation: 'School District of Cedarburg, April 6, 2027 election notice',
  sourceUrl: 'https://cedarburg.k12.wi.us/school-board/school-board-election.cfm',
  quote:
    'Nomination papers are required. The first day to circulate nomination papers is December 1, 2026, and the final day for filing nomination papers is 5:00 p.m. on Tuesday, January 5, 2027, in the office of the school district clerk.',
  validFrom: '2026-12-01',
  validTo: '2027-04-06',
};

function papersFor(office: OfficeRef, contestDate: IsoDate): Citation | null {
  if (!isChapter120Board(office)) {
    return NOMINATION_PAPERS;
  }
  return office.state === STATE &&
    office.schedule === WI_SCHOOL_SPRING &&
    office.jurisdictionKind === 'school_district' &&
    office.templateKey === 'school-board' &&
    office.districtKey === 'tiger:unsd:5502460' &&
    contestDate === '2027-04-06'
    ? CEDARBURG_2027
    : null;
}

function signaturesFor(office: OfficeRef): Computed<SignatureRule> | null {
  if (office.officeTypeId === SUPERINTENDENT_TYPE) {
    return computed({ kind: 'range', min: 2000, max: 4000 }, STATEWIDE_SIGNATURES);
  }
  if (office.templateKey === MILWAUKEE_DISTRICTS_KEY) {
    return computed({ kind: 'range', min: 400, max: 800 }, MILWAUKEE_DISTRICT_SIGNATURES);
  }
  // A ch. 120 board needs papers only with 2nd class city territory or by resolution (120.06(6)),
  // and the range turns on that territory (8.10(3)(km), (ks)): not known for a unit. Whether
  // Milwaukee's at-large seat counts as a city-wide office of 8.10(3)(i) is not stated.
  return null;
}

function whereToFile(office: OfficeRef): Computed<string> {
  if (office.officeTypeId === SUPERINTENDENT_TYPE) {
    return computed('the office of the elections commission', STATE_FILING);
  }
  if (MILWAUKEE_KEY.test(office.templateKey)) {
    return computed('the municipal clerk or board of election commissioners', CITY_FILING);
  }
  return computed('the school district clerk', SCHOOL_DECLARATION);
}

/** The one nonpartisan track of a spring election. */
function springTrack(office: OfficeRef, contestDate: IsoDate, holidays: StateHolidays): TrackOut {
  const year = yearOf(contestDate);
  const closes = filingDay(year, holidays);
  const papers = papersFor(office, contestDate);
  const closing = isChapter120Board(office) ? SCHOOL_DECLARATION : NOMINATION_PAPERS;
  return {
    track: 'nonpartisan',
    opensOn: null,
    closesOn: computed(closes, closing),
    closesTime: computed('17:00', closing),
    petitionOpens: papers === null ? null : computed(`${String(year - 1)}-12-01`, papers),
    petitionDue: papers === null ? null : computed(closes, papers),
    fee: computed({ kind: 'none' }, closing),
    signatures: signaturesFor(office),
    alternatives: [],
    whereToFile: whereToFile(office),
    withdrawalDeadline: null,
  };
}

function contestsFor(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case WI_SCHOOL_SPRING:
      return [springContest(year, SPRING_DATE)];
    case WI_SCHOOL_SUPERINTENDENT:
      return (year - 1917) % 4 === 0 ? [springContest(year, SUPERINTENDENT_YEARS)] : [];
    default:
      throw new RangeError(`wi schools: unknown schedule ${office.schedule}`);
  }
}

function tracksFor(
  office: OfficeRef,
  { date, kind }: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertServed(yearOf(date));
  switch (office.trackSet) {
    case WI_SCHOOL_SPRING:
      return kind === 'general' ? [springTrack(office, date, holidays)] : [];
    default:
      throw new RangeError(`wi schools: unknown track set ${office.trackSet}`);
  }
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(c: Citation, quote: string = c.quote): Note {
  return { quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const RESIDENCY: Note = {
  quote:
    'A school district officer shall be a resident of the school district in which the officer serves.',
  sourceUrl: statutePage('120.05'),
  ruleCitation: 'Wis. Stat. 120.05(1)(d)',
};
const SCHOOL_PAPERS: Note = {
  quote:
    'If the school district contains territory lying within a 2nd class city, or if the school board or annual meeting requires nomination papers under par. (a), any qualified elector of the school district who desires to be a candidate shall in addition file nomination papers in the form prescribed under s. 8.10 (2) and (3) with the school district clerk at the place specified in the notice.',
  sourceUrl: statutePage('120.06'),
  ruleCitation: 'Wis. Stat. 120.06(6)(b)2.',
};
const DECLARATION: Note = {
  quote: 'Nomination papers shall be accompanied by a declaration of candidacy under s. 8.21.',
  sourceUrl: statutePage('8.10'),
  ruleCitation: 'Wis. Stat. 8.10(5)',
};
const REGISTRATION: Note = {
  quote:
    'If a candidate has not filed a registration statement under s. 11.0202 (1) (a) at the time he or she files nomination papers, the candidate shall file the statement with the papers.',
  sourceUrl: statutePage('8.10'),
  ruleCitation: 'Wis. Stat. 8.10(5)',
};

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

/** The generic steps in order (D-614), `register_committee` directly after `prepare_declaration`. */
function plan(eligibility: Note | null, papers: Note | null, declaration: Note): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: TEXT_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], eligibility),
      step('choose_ballot_line', 'partisan', null, [], null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        note(NOMINATION_PAPERS),
      ),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], declaration),
      step('register_committee', 'always', 'closes_on', ['finance_registration'], REGISTRATION),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      // A conditional requirement must remain visible even when no count is known.
      step('file_paperwork', 'always', 'closes_on', [], papers),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read sets a notary charge, a paid notice or a child care use of campaign funds.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const SCHOOL_BOARD_PLAN = plan(RESIDENCY, SCHOOL_PAPERS, note(SCHOOL_DECLARATION));
const SUPERINTENDENT_PLAN = plan(null, null, DECLARATION);

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (track !== 'nonpartisan' || on < TEXT_FROM) {
    return null;
  }
  switch (officeTypeId) {
    case SCHOOL_BOARD_TYPE:
      return SCHOOL_BOARD_PLAN;
    case SUPERINTENDENT_TYPE:
      return SUPERINTENDENT_PLAN;
    default:
      return null;
  }
}

export const wiSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [WI_SCHOOL_SPRING, WI_SCHOOL_SUPERINTENDENT],
  trackSets: [WI_SCHOOL_SPRING],
  runPlanOfficeTypes: [SCHOOL_BOARD_TYPE, SUPERINTENDENT_TYPE],
  contests: ({ office, year }) => contestsFor(office, year),
  filingTracks: ({ office, contest: ref }, holidays) => tracksFor(office, ref, holidays),
  // The school district board of canvassers and the elections commission certify on dates no
  // section read states as a computable day (D-322).
  certificationDate: () => null,
  runPlan: runPlanFor,
};
