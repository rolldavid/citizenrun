// Missouri's special districts (D-950, D-951): the election dates and filing tracks of the district
// boards the special-district fragment elects. Political subdivision and special district officers
// are elected at the general municipal election, the first Tuesday after the first Monday in April
// of each year (115.121.3). A district office whose opening and closing dates no other law sets
// takes 115.127.5's window, counted in Tuesdays before the election: the seventeenth and the
// fourteenth from 28 August 2021, the sixteenth and the thirteenth (rolled past a state or federal
// holiday) from 28 August 2026. Nursing home districts elect six directors, but 198.280 states no
// term and no cycle, so their schedule gives no contest and their years read "not known yet".
import { localDeclarationPlan } from './local-filing.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  federalHolidays,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  selectVersion,
} from '../../dates.ts';
import type { HolidayCalendar, Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { moLocalCertification } from '../statutory-certification.ts';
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

const STATE = 'MO';
const SECTION = 'https://revisor.mo.gov/main/OneSection.aspx?section=';

/** The general municipal election of each April (115.121.3). */
export const MO_DISTRICT_APRIL = 'mo_district_april';
/** A board elected with no term and no cycle the statute states: no contest is given. */
export const MO_DISTRICT_YEARS_UNSTATED = 'mo_district_years_unstated';
/** 115.127.5's window, with no filing officer the fragment's statutes name. */
export const MO_DISTRICT_NONPARTISAN = 'mo_district_nonpartisan';
/** 115.127.5's window, filed with the board's secretary (206.090.2). */
export const MO_DISTRICT_HOSPITAL = 'mo_district_hospital';
/** 115.127.5's window, filed with the secretary or the county clerk (190.050). */
export const MO_DISTRICT_AMBULANCE = 'mo_district_ambulance';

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

/** 115.121 as amended in 2014 (A.L. 2014 H.B. 1136). */
const APRIL_FROM: IsoDate = '2014-08-28';
const APRIL_DAY = cite(
  'RSMo 115.121.3',
  `${SECTION}115.121`,
  'The election day for the election of political subdivision and special district officers shall be the first Tuesday after the first Monday in April each year, and shall be known as the general municipal election day.',
  APRIL_FROM,
);

/** The first Tuesday after the first Monday in April (115.121.3). */
export function aprilElectionDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 4, MONDAY, 1), TUESDAY);
}

/** One version of 115.127.5's filing window, counted in Tuesdays before the election. */
type Window = {
  readonly openTuesdays: number;
  readonly closeTuesdays: number;
  /** The closing day moves to the next day that is not a state or federal holiday. */
  readonly closeRollsPastHoliday: boolean;
  readonly opens: Citation;
  readonly closes: Citation;
};

const FROM_2021: IsoDate = '2021-08-28';
const TO_2026: IsoDate = '2026-08-27';
const FROM_2026: IsoDate = '2026-08-28';
const SECTION_2021 = `${SECTION}115.127&bid=50036`;
const WITHDRAWAL = cite(
  'RSMo 115.127.6',
  `${SECTION}115.127`,
  'a candidate who has filed for an office or who has been duly nominated for an office may, at any time after the certification of the notice of election required in subsection 1 of section 115.125 but no later than 5:00 p.m. on the eighth Tuesday before the election, withdraw as a candidate pursuant to a court order',
  FROM_2021,
);
const WITHDRAWAL_DAYS_BEFORE = 56;
/** Fire protection district directors pay a filing fee equal to a county office candidate ($100). */
const FIRE_DISTRICT_FEE_CENTS = 10_000;
const FIRE_DISTRICT_QUOTE =
  'Nominations and declarations of candidacy shall be filed at the headquarters of the fire protection district by paying a filing fee equal to the amount of a candidate for county office as set forth under section 115.357, and filing a statement under oath that such person possesses the required qualifications.';
const FIRE_DISTRICT_FEE = cite(
  'RSMo 321.130, 321.210, 115.357.1(2)',
  `${SECTION}321.210`,
  FIRE_DISTRICT_QUOTE,
  FROM_2021,
);
const FIRE_DISTRICT_WHERE = cite(
  'RSMo 321.130, 321.210',
  `${SECTION}321.130`,
  FIRE_DISTRICT_QUOTE,
  FROM_2021,
);
/** Census jurisdiction key for the Kansas City Main Street Rail Transportation Development District. */
export const MO_KC_MAIN_STREET_RAIL_TDD = 'census:251031';
const KCEB_TDD_FILING_URL = 'https://kceb.org/tdd-candidate-filing/';
const TDD_FEE_CENTS = 500;
const TDD_FEE = cite(
  'RSMo 238.220',
  `${SECTION}238.220`,
  'Candidates for director of a transportation development district pay a filing fee of five dollars.',
  FROM_2021,
);
const KC_RAIL_TDD_WHERE = cite(
  'Kansas City Board of Election Commissioners, TDD Candidate Filing (RSMo 238.220)',
  KCEB_TDD_FILING_URL,
  'Declarations of candidacy for the Kansas City Main Street Rail Transportation Development District are filed at the Kansas City Board of Election Commissioners main office, 4407 Dr. Martin Luther King Jr. Blvd., Kansas City, MO 64130 (closes at noon on December 31).',
  '2026-12-08',
);

/** 115.127.5 as amended in 2021 (A.L. 2021 H.B. 271) and in 2026 (A.L. 2026 H.B. 1871, 1940). */
const WINDOWS: readonly Versioned<Window>[] = [
  {
    validFrom: FROM_2021,
    validTo: TO_2026,
    rule: {
      openTuesdays: 17,
      closeTuesdays: 14,
      closeRollsPastHoliday: false,
      opens: cite(
        'RSMo 115.127.5',
        SECTION_2021,
        'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the seventeenth Tuesday prior to the election.',
        FROM_2021,
        TO_2026,
      ),
      closes: cite(
        'RSMo 115.127.5',
        SECTION_2021,
        'If the closing date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the closing filing date shall be 5:00 p.m., the fourteenth Tuesday prior to the election.',
        FROM_2021,
        TO_2026,
      ),
    },
  },
  {
    validFrom: FROM_2026,
    validTo: null,
    rule: {
      openTuesdays: 16,
      closeTuesdays: 13,
      closeRollsPastHoliday: true,
      opens: cite(
        'RSMo 115.127.5',
        `${SECTION}115.127`,
        'If the opening date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the opening filing date shall be 8:00 a.m., the sixteenth Tuesday prior to the election.',
        FROM_2026,
      ),
      closes: cite(
        'RSMo 115.127.5',
        `${SECTION}115.127`,
        'If the closing date for filing a declaration of candidacy for any office in a political subdivision or special district is not required by law or charter, the closing filing date shall be 5:00 p.m., the thirteenth Tuesday prior to the election, or if the thirteenth Tuesday prior to the election is a state or federal holiday, the closing filing date shall be 5:00 p.m. on the next day that is not a state or federal holiday.',
        FROM_2026,
      ),
    },
  },
];

/** Where a board's candidates file, by track set; null where no statute read names the office. */
const WHERE_TO_FILE: Readonly<Record<string, readonly Versioned<Computed<string>>[] | null>> = {
  [MO_DISTRICT_NONPARTISAN]: null,
  [MO_DISTRICT_HOSPITAL]: [
    {
      validFrom: '2007-08-28',
      validTo: null,
      rule: computed(
        'the secretary of the board of directors of the district',
        cite(
          'RSMo 206.090.2',
          `${SECTION}206.090`,
          'All candidates shall file their declaration of candidacy with the county commission calling the election for the organizational election, and for subsequent elections, with the secretary of the board of directors of the district.',
          '2007-08-28',
        ),
      ),
    },
  ],
  [MO_DISTRICT_AMBULANCE]: [
    {
      validFrom: '2002-08-28',
      validTo: TO_2026,
      rule: computed(
        'the secretary of the board where the district lies in more than one election authority; otherwise the county clerk of the county in which the candidate resides',
        cite(
          'RSMo 190.050.3',
          `${SECTION}190.050&bid=9423`,
          'In an established district which is located within the jurisdiction of more than one election authority, the candidate shall file his or her declaration of candidacy with the secretary of the board. In all other districts, a candidate shall file a declaration of candidacy with the county clerk of the county in which he or she resides.',
          '2002-08-28',
          TO_2026,
        ),
      ),
    },
    {
      validFrom: FROM_2026,
      validTo: null,
      rule: computed(
        'the secretary of the board where the district lies in more than one election authority; otherwise the county clerk of the county in which the candidate resides',
        cite(
          'RSMo 190.050.2',
          `${SECTION}190.050`,
          'In an established district which is located within the jurisdiction of more than one election authority, the candidate shall file his or her declaration of candidacy with the secretary of the board. In all other districts, a candidate shall file a declaration of candidacy with the county clerk of the county in which he or she resides.',
          FROM_2026,
        ),
      ),
    },
  ],
};

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case MO_DISTRICT_APRIL: {
      const date = aprilElectionDay(year);
      if (date < APRIL_FROM) {
        throw new RangeError(`mo special districts: no April rule before ${APRIL_FROM}`);
      }
      return [
        { date, kind: 'general', party: null, dateCitation: APRIL_DAY, electsOutright: false },
      ];
    }
    case MO_DISTRICT_YEARS_UNSTATED:
      return [];
    default:
      throw new RangeError(`mo special districts: unknown schedule ${office.schedule}`);
  }
}

/** A state or federal holiday on `d`: the state's calendar and the federal list of its year. */
function isHoliday(d: IsoDate, holidays: StateHolidays): boolean {
  const year = yearOf(d);
  const state: HolidayCalendar = holidays(year);
  return (
    state.holidays.some((holiday) => holiday.date === d) ||
    federalHolidays(year).some((holiday) => holiday.date === d)
  );
}

/** 115.127.5 (2026): the closing day, moved to the next day that is not a holiday. */
function pastHolidays(d: IsoDate, holidays: StateHolidays): IsoDate {
  let date = d;
  while (isHoliday(date, holidays)) {
    date = addDays(date, 1);
  }
  return date;
}

function isFireProtectionDistrict(office: OfficeRef): boolean {
  return (
    office.officeTypeId === 'fire-district-board' ||
    office.templateKey === 'fire-protection-district-board'
  );
}

function isKcMainStreetRailTdd(office: OfficeRef): boolean {
  return (
    office.templateKey === 'kansas-city-main-street-rail-tdd-directors' ||
    office.jurisdictionKey === MO_KC_MAIN_STREET_RAIL_TDD
  );
}

function aprilTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (!(office.trackSet in WHERE_TO_FILE)) {
    throw new RangeError(`mo special districts: unknown track set ${office.trackSet}`);
  }
  if (contest.kind !== 'general' || contest.date !== aprilElectionDay(yearOf(contest.date))) {
    return [];
  }
  const window = selectVersion(WINDOWS, contest.date);
  const opens = daysBefore(contest.date, 7 * window.openTuesdays);
  const unrolled = daysBefore(contest.date, 7 * window.closeTuesdays);
  const closes = window.closeRollsPastHoliday ? pastHolidays(unrolled, holidays) : unrolled;
  const fireDistrict = isFireProtectionDistrict(office);
  const kcRailTdd = isKcMainStreetRailTdd(office);
  const where = WHERE_TO_FILE[office.trackSet] ?? null;
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, window.opens),
      closesOn: computed(closes, window.closes),
      closesTime: computed('17:00', window.closes),
      petitionOpens: null,
      petitionDue: null,
      // Fire protection district directors pay a $100 fee equal to a county candidate (RSMo 321.130,
      // 321.210, 115.357.1(2)); transportation development district directors pay $5 (RSMo 238.220);
      // other district declarations require no statutory fee or petition.
      fee: fireDistrict
        ? computed({ kind: 'fixed', cents: FIRE_DISTRICT_FEE_CENTS }, FIRE_DISTRICT_FEE)
        : kcRailTdd
          ? computed({ kind: 'fixed', cents: TDD_FEE_CENTS }, TDD_FEE)
          : computed({ kind: 'none' }, window.closes),
      signatures: computed(
        { kind: 'none' },
        fireDistrict ? FIRE_DISTRICT_WHERE : kcRailTdd ? TDD_FEE : window.closes,
      ),
      alternatives: [],
      whereToFile: fireDistrict
        ? computed(
            'the headquarters of the fire protection district (pay the $100 filing fee at the district office)',
            FIRE_DISTRICT_WHERE,
          )
        : kcRailTdd
          ? computed(
              'the Kansas City Board of Election Commissioners, 4407 Dr. Martin Luther King Jr. Blvd., Kansas City, MO 64130 (closes at noon on December 31)',
              KC_RAIL_TDD_WHERE,
            )
          : where === null
            ? computed(
                'the special district or election authority conducting the election',
                window.closes,
              )
            : selectVersion(where, contest.date),
      withdrawalDeadline: computed(daysBefore(contest.date, WITHDRAWAL_DAYS_BEFORE), WITHDRAWAL),
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order, each with its
// generic `when`, anchor and form kinds, and 115.127.5's words on the filing step. No petition and
// no fee is filed with these declarations, so those steps stay hidden. No registration step: the
// campaign-finance chapter was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

function note(citation: Citation): Note {
  return {
    quote: citation.quote,
    sourceUrl: citation.sourceUrl,
    ruleCitation: citation.citation,
  };
}

function steps(closes: Citation): readonly Generic[] {
  return [
    { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: null },
    { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
    {
      id: 'collect_signatures',
      when: 'signatures',
      anchor: 'petition_due',
      formKinds: ['petition'],
      note: null,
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

function plan(validFrom: IsoDate, closes: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps(closes).map((step) => ({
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

const PLANS: readonly Versioned<RunPlanTemplate>[] = WINDOWS.map((version) => ({
  validFrom: version.validFrom,
  validTo: version.validTo,
  rule: plan(version.validFrom, version.rule.closes),
}));

const RUN_PLAN_TYPES = [
  'water-district-board',
  'hospital-district-board',
  'fire-district-board',
  'special-district-other',
] as const;

function withFireDistrictFeeNote(template: RunPlanTemplate): RunPlanTemplate {
  return {
    ...template,
    steps: template.steps.map((s) =>
      s.id === 'pay_filing_fee' ? { ...s, note: note(FIRE_DISTRICT_FEE) } : s,
    ),
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < FROM_2021 || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  const base =
    officeTypeId === 'fire-district-board'
      ? withFireDistrictFeeNote(selectVersion(PLANS, on))
      : selectVersion(PLANS, on);
  if (track === null) return base;
  return track === 'nonpartisan' ? localDeclarationPlan(base, on) : null;
}

export const moSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [MO_DISTRICT_APRIL, MO_DISTRICT_YEARS_UNSTATED],
  trackSets: [MO_DISTRICT_NONPARTISAN, MO_DISTRICT_HOSPITAL, MO_DISTRICT_AMBULANCE],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => aprilTracks(office, contest, holidays),
  certificationDate: ({ contest }) => moLocalCertification(contest),
  runPlan,
};
