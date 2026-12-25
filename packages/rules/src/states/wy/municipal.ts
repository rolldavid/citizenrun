// Wyoming's municipal family part (PIPE-rules-api; D-950): the cities' and towns' officers. Municipal
// primary and general elections are held with the statewide primary and general (W.S. 22-23-201(a);
// 22-2-104), every municipal candidate is nominated at the municipal primary (22-23-301) by an
// application filed with the municipal clerk 96 to 81 days before it with a $25 fee (22-23-302), and
// a town whose charter ordinance leaves the statewide elections holds its own on the Tuesday next
// following the first Monday in May (22-23-202(a)(iii)), with nomination as its ordinance provides.
// The computation of time is 22-2-110(a); the holidays are those the composition passes in.
//
// Which even years elect an office follows from its template's stagger groups (PIPE-expand step 8): a
// town elects two councilmen at each general election (15-11-201), and a mayor's or a ward council's
// years come only from a cited group or a derived cycle (D-923).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { wyLocalCertification } from '../statutory-certification.ts';
import {
  MONDAY,
  TUESDAY,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
import type { HolidayCalendar } from '../../dates.ts';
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

const STATE = 'WY';
const TITLE_22 = 'https://wyoleg.gov/statutes/compress/title22.pdf';

// ---------------------------------------------------------------------------------------------
// Schedules and track sets.

/** The municipal primary and general, held with the statewide ones in every even year. */
export const WY_MUNI_GENERAL = 'wy_muni_general';
/** A town's own election in May under its charter ordinance (22-23-202(a)(iii)). */
export const WY_MUNI_TOWN_MAY = 'wy_muni_town_may';

/** The application for nomination at the municipal primary (22-23-302). */
export const WY_MUNI_NONPARTISAN = 'wy_muni_nonpartisan';
/** Nomination as a town's charter ordinance provides (22-23-202(a)(ii)): no statewide track. */
export const WY_MUNI_CHARTER = 'wy_muni_charter';

const OWN_SCHEDULES: readonly string[] = [WY_MUNI_GENERAL, WY_MUNI_TOWN_MAY];
const OWN_TRACK_SETS: readonly string[] = [WY_MUNI_NONPARTISAN, WY_MUNI_CHARTER];

/** The first year the part serves: the earliest fixtured election year less one. */
const FIRST_SERVED_YEAR = 2019;
const LAST_SERVED_YEAR = 2100;
/** The first day of the earliest election year the part serves; the texts quoted stood then. */
const TEXT_FROM: IsoDate = '2019-01-01';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE}: no municipal rules for ${String(year)}`);
  }
}

function statute(section: string, quote: string): Citation {
  return {
    citation: `W.S. ${section}`,
    sourceUrl: TITLE_22,
    quote,
    validFrom: TEXT_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const yearOf = (date: IsoDate): number => Number(date.slice(0, 4));
const isEven = (year: number): boolean => year % 2 === 0;

// ---------------------------------------------------------------------------------------------
// Election days.

export const CONCURRENT = statute(
  '22-23-201(a)',
  '(a) Except as provided in W.S. 22-23-202 municipal primary and general elections are held at the same time, in the same manner, at the same polling places, and are conducted by the same election officials, using the same poll lists, as the statewide primary and general elections.',
);
const PRIMARY_DAY = statute(
  '22-2-104(b)',
  '(b) A primary election shall be held at the regular polling places for each precinct on the first Tuesday after the third Monday in August in general election years for the nomination of candidates for partisan and nonpartisan offices to be filled at the succeeding general election and for the election of major party precinct committeemen and committeewomen.',
);
const GENERAL_DAY = statute(
  '22-2-104(a)',
  '(a) A general election shall be held for all the precincts of this state on the Tuesday next following the first Monday in November of each even-numbered year.',
);
export const TOWN_MAY_DAY = statute(
  '22-23-202(a)(iii)',
  '(iii) The date, time and place of the election which shall be held on the Tuesday next following the first Monday in the month of May every two (2) years;',
);

/** The first Tuesday after the third Monday in August (22-2-104(b)). */
export function wyMunicipalPrimaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 8, MONDAY, 3), TUESDAY);
}

/** The Tuesday next following the first Monday in November (22-2-104(a)). */
export function wyMunicipalGeneralDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY);
}

/** The Tuesday next following the first Monday in May (22-23-202(a)(iii)). */
export function wyTownMayDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY);
}

/**
 * The municipal primary, which nominates twice as many candidates as there are seats
 * (22-23-307(a)), and the general; neither elects outright by a cited rule.
 */
function municipalContests(year: number): readonly ContestOut[] {
  return [
    {
      date: wyMunicipalPrimaryDay(year),
      kind: 'primary',
      party: null,
      dateCitation: PRIMARY_DAY,
      electsOutright: false,
    },
    {
      date: wyMunicipalGeneralDay(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

/**
 * A charter town's May election. The section holds it every two years and leaves which years to
 * the town; the calendar of the Secretary of State lists "Town Elections" on that Tuesday each year,
 * so every year's date is given and the town's stagger groups choose its years.
 */
function townMayContests(year: number): readonly ContestOut[] {
  return [
    {
      date: wyTownMayDay(year),
      kind: 'general',
      party: null,
      dateCitation: TOWN_MAY_DAY,
      electsOutright: false,
    },
  ];
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case WY_MUNI_GENERAL:
      return isEven(year) ? municipalContests(year) : [];
    case WY_MUNI_TOWN_MAY:
      return townMayContests(year);
    default:
      throw new RangeError(`${STATE} municipal: unknown schedule ${office.schedule}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Filing (22-2-110, 22-23-301, 22-23-302).

export const WINDOW = statute(
  '22-23-302',
  'Not more than ninety-six (96) days and not later than eighty-one (81) days preceding the municipal primary election, each candidate for a municipal office shall pay a nonrefundable filing fee of twenty-five dollars ($25.00) and sign and file with the municipal clerk an application in substantially the following form:',
);
/** The application's window in days before the primary: always a Thursday and a Friday. */
const OPENS_DAYS = 96;
const CLOSES_DAYS = 81;
const FEE_CENTS = 2_500;

type FilingContext = {
  readonly office: OfficeRef;
  readonly contest: ContestRef;
  readonly holidays: StateHolidays;
};

/** The holidays of the date's year with the years around it, so a roll across New Year finds both. */
function calendarAround(date: IsoDate, holidays: StateHolidays): HolidayCalendar {
  const year = yearOf(date);
  const years = [year - 1, year, year + 1].filter(
    (y) => y >= FIRST_SERVED_YEAR && y <= LAST_SERVED_YEAR,
  );
  return { state: STATE, year, holidays: years.flatMap((y) => holidays(y).holidays) };
}

/**
 * 22-2-110(a): the first day of a period that falls on a Saturday, Sunday or full legal holiday
 * moves to the preceding day that is none of them; the last day to the next.
 */
function firstDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'previous_business_day', calendarAround(date, holidays));
}
function lastDay(date: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(date, 'next_business_day', calendarAround(date, holidays));
}

/** The application for nomination at the municipal primary (22-23-301, 22-23-302). */
function application(ctx: FilingContext): TrackOut {
  const primary = ctx.contest.date;
  return {
    track: 'nonpartisan',
    opensOn: computed(firstDay(daysBefore(primary, OPENS_DAYS), ctx.holidays), WINDOW),
    closesOn: computed(lastDay(daysBefore(primary, CLOSES_DAYS), ctx.holidays), WINDOW),
    // 22-23-302 states no hour; a clerk's office hours are not a rule (LR-2).
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'fixed', cents: FEE_CENTS }, WINDOW),
    signatures: computed({ kind: 'none' }, WINDOW),
    alternatives: [],
    whereToFile: computed('the municipal clerk', WINDOW),
    withdrawalDeadline: null,
  };
}

function filingTracks(ctx: FilingContext): readonly TrackOut[] {
  assertServed(yearOf(ctx.contest.date));
  switch (ctx.office.trackSet) {
    case WY_MUNI_NONPARTISAN:
      // Every municipal candidate is nominated at the primary (22-23-301); a write-in files nothing
      // before the election, and the general takes no filing. No runoff exists.
      return ctx.contest.kind === 'primary' ? [application(ctx)] : [];
    case WY_MUNI_CHARTER:
      // The town's charter ordinance sets how candidates are nominated (22-23-202(a)(ii)).
      return [];
    default:
      throw new RangeError(`${STATE} municipal: unknown track set ${ctx.office.trackSet}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Certification (D-322): a municipal election is canvassed with the statewide election, whose
// state canvassing board meets on a day the Secretary of State sets (22-16-118); none is given.

function certificationDate(contest: ContestRef): Computed<IsoDate> | null {
  return wyLocalCertification(contest);
}

// ---------------------------------------------------------------------------------------------
// Run plans (PIPE-runplan-format, D-479): the seven generic steps in their order, with the campaign
// committee's statement of formation after the declaration. The application is filed with the
// municipal clerk, not with the county clerk or the Secretary of State.

/** The office types of this family whose run plan the part answers. */
export const WY_MUNICIPAL_RUN_PLAN_TYPES: readonly string[] = ['mayor', 'city-council'];

const COMMITTEE = statute(
  '22-25-101(b)',
  "(b) A political action committee and a candidate's campaign committee, except those formed under federal law, shall file a statement of formation within ten (10) days after formation.",
);

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(cited: Citation): Note {
  return { quote: cited.quote, sourceUrl: cited.sourceUrl, ruleCitation: cited.citation };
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

const RUN_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: TEXT_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], null),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(WINDOW)),
    step('register_committee', 'always', null, ['finance_registration'], note(COMMITTEE)),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], null),
    step('confirm_on_ballot', 'always', null, [], null),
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
  if (on < TEXT_FROM || !WY_MUNICIPAL_RUN_PLAN_TYPES.includes(officeTypeId)) {
    return null;
  }
  return track === 'nonpartisan' ? RUN_PLAN : null;
}

// ---------------------------------------------------------------------------------------------
// The part.

export const wyMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: OWN_SCHEDULES,
  trackSets: OWN_TRACK_SETS,
  runPlanOfficeTypes: WY_MUNICIPAL_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks({ office, contest, holidays }),
  certificationDate: ({ contest }) => certificationDate(contest),
  runPlan: (officeTypeId, track, on) => runPlan(officeTypeId, track, on),
};
