// Oregon's municipal family part (D-950): city offices elected at the general election of each
// even-numbered year (ORS 254.035(2), 254.056(1)), filed for with the city elections officer in the
// window ORS 221.180(2) gives a city that holds no nominating election (D-330: a charter's own
// nominating primary is a local difference, left to notices), the withdrawal deadline of
// ORS 249.830(2)(b), and from 1 January 2026 the earlier deadline of an elected incumbent (2024
// Oregon Laws, HB 4024 section 17b). Every filing closes at 5 p.m. (ORS 246.021(1)).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { orLocalCertification } from '../statutory-certification.ts';
import {
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  TUESDAY,
} from '../../dates.ts';
import type { RunPlanTemplate } from '../../run-plan.ts';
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

const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';
const HB_4024_2024 =
  'https://olis.oregonlegislature.gov/liz/2024R1/Downloads/MeasureDocument/HB4024/Enrolled';

/** City offices at the general election of each even-numbered year. */
export const OR_MUNI_GENERAL = 'or_muni_general';
/** The declaration or petition of a city candidate, filed with the city elections officer. */
export const OR_MUNI_NONPARTISAN = 'or_muni_nonpartisan';

/**
 * The first contests the part serves: the published calendars read start with the 2020 general.
 * The sections are older (ORS 221.180 was last amended in 1995); earlier years are not served.
 */
export const READ_FROM = '2020-01-01';
/** HB 4024 (2024) section 23(4): "Section 17b of this 2024 Act becomes operative on January 1, 2026." */
export const INCUMBENT_FROM = '2026-01-01';

function ors(chapter: string): string {
  return `${ORS}ors${chapter}.html`;
}

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = READ_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

// ---------------------------------------------------------------------------------------------
// Contests.

export const GENERAL = cite(
  'ORS 254.056(1)',
  ors('254'),
  'The general election shall be held on the first Tuesday after the first Monday in November of each even-numbered year.',
);

function isEvenYear(year: number): boolean {
  return Number.isInteger(year) && year % 2 === 0;
}

function contests(input: {
  readonly office: OfficeRef;
  readonly year: number;
}): readonly ContestOut[] {
  if (input.office.schedule !== OR_MUNI_GENERAL) {
    throw new RangeError(`or municipal: unknown schedule ${input.office.schedule}`);
  }
  if (!isEvenYear(input.year)) {
    return [];
  }
  return [
    {
      date: novemberElectionDay(input.year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL,
      electsOutright: false,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The filing window of ORS 221.180(2), with the withdrawal of ORS 249.830(2)(b).

export const WINDOW = cite(
  'ORS 221.180(2)',
  ors('221'),
  'Notwithstanding ORS 249.037, if a city does not hold a nominating election for municipal offices, a nominating petition or declaration of candidacy shall be filed not sooner than the 15th day after the date of the primary election and not later than the 70th day before the date of the general election.',
);
export const WHERE = cite(
  'ORS 221.180(3)',
  ors('221'),
  'All nominating petitions and declarations of candidacy shall be filed with the city elections officer.',
);
export const FIVE_PM = cite(
  'ORS 246.021(1)',
  ors('246'),
  'must be delivered to and actually received at the office of the designated officer not later than 5 p.m. of the day the document or fee is due',
);
const WITHDRAWAL = cite(
  'ORS 249.830(2)(b)',
  ors('249'),
  'Filed not later than the 67th day before the general election.',
);
export const INCUMBENT = cite(
  '2024 Oregon Laws, HB 4024 (Enrolled) section 17b',
  HB_4024_2024,
  'an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
  INCUMBENT_FROM,
);

const CITY_ELECTIONS_OFFICER = 'the city elections officer';

/** The primary election of the general's year: the third Tuesday in May (ORS 254.056(2)). */
function primaryOf(general: IsoDate): IsoDate {
  return nthWeekdayOfMonth(Number(general.slice(0, 4)), 5, TUESDAY, 3);
}

function baseTrack(kind: TrackKind, general: IsoDate, closesOn: Computed<IsoDate>): TrackOut {
  return {
    track: kind,
    opensOn: computed(addDays(primaryOf(general), 15), WINDOW),
    closesOn,
    closesTime: computed('17:00', FIVE_PM),
    petitionOpens: null,
    petitionDue: null,
    // City filing fees are set by charter or ordinance: not known yet.
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: computed(CITY_ELECTIONS_OFFICER, WHERE),
    withdrawalDeadline: computed(daysBefore(general, 67), WITHDRAWAL),
  };
}

/** A candidate other than an elected incumbent: up to the 70th day before the general. */
function nonpartisanTrack(general: IsoDate): TrackOut {
  return baseTrack('nonpartisan', general, computed(daysBefore(general, 70), WINDOW));
}

/** An elected incumbent seeking re-election: seven days before that deadline, from 2026. */
function incumbentTrack(general: IsoDate): TrackOut | null {
  const closes = daysBefore(general, 77);
  if (closes < INCUMBENT_FROM) {
    return null;
  }
  return baseTrack('incumbent', general, computed(closes, INCUMBENT));
}

function filingTracks(input: {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
}): readonly TrackOut[] {
  if (input.office.trackSet !== OR_MUNI_NONPARTISAN) {
    throw new RangeError(`or municipal: unknown track set ${input.office.trackSet}`);
  }
  const { contest } = input;
  if (contest.kind !== 'general' || contest.date < READ_FROM) {
    return [];
  }
  const incumbent = incumbentTrack(contest.date);
  return incumbent === null
    ? [nonpartisanTrack(contest.date)]
    : [nonpartisanTrack(contest.date), incumbent];
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): no section read gives the city elections officer a computable date.

function certificationDate(
  input: { readonly contest: ContestRef },
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  return orLocalCertification(input.contest, holidays);
}

// ---------------------------------------------------------------------------------------------
// Run plan (PIPE-runplan-format): the generic steps; the filing goes to the city elections officer.

const RUN_PLAN_OFFICE_TYPES = ['mayor', 'city-council', 'city-officer'];
const RUN_PLAN_TRACKS: readonly TrackKind[] = ['nonpartisan', 'incumbent'];

type Step = RunPlanTemplate['steps'][number];

function step(
  id: Step['id'],
  when: Step['when'],
  anchor: Step['anchor'],
  formKinds: Step['formKinds'],
  note: Step['note'] = null,
): Step {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

const RUN_PLAN: RunPlanTemplate = {
  state: 'OR',
  validFrom: READ_FROM,
  steps: [
    step('check_eligibility', 'always', null, []),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], {
      quote: WHERE.quote,
      sourceUrl: WHERE.sourceUrl,
      ruleCitation: WHERE.citation,
    }),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    !RUN_PLAN_OFFICE_TYPES.includes(officeTypeId) ||
    track === null ||
    !RUN_PLAN_TRACKS.includes(track) ||
    on < RUN_PLAN.validFrom
  ) {
    return null;
  }
  return RUN_PLAN;
}

/** Oregon's municipal family: city offices at the even-year general and their filings. */
export const orMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [OR_MUNI_GENERAL],
  trackSets: [OR_MUNI_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_OFFICE_TYPES,
  contests,
  filingTracks,
  certificationDate,
  runPlan,
};
