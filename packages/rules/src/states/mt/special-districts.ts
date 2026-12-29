// Montana's special districts (D-950, D-951). The district boards the fragment elects with a
// statutory count (rural fire district trustees, county water and/or sewer district directors and
// resort area district directors) are elected at the special purpose district election held on the
// regular school election day in May (13-1-504(1), 20-20-105(1)). Candidates file a declaration in
// the window 13-1-502(1) sets before that election, and write-in candidates file a declaration of
// intent by 5 p.m. on the day 13-1-502(3) names. Chapter 643 of 2025 (effective on approval, 12 May
// 2025) moved the window from 145 to 85 days to 105 to 90 days, and the write-in day from the 65th
// to the 90th, so each rule is versioned (D-330). A deadline that falls on a Saturday or a Sunday
// (a legal holiday, 1-1-216) moves to the next business day (1-1-307), as the 2023 and 2025
// calendars show for the 65th day. Conservation district supervisors are elected at the general
// election of each even year (76-15-304) and, from Chapter 643, file in the primary's window, as
// the Secretary of State's 2026 calendar applies 13-1-502(1) and (2) (see conservationTracks).
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
  novemberElectionDay,
  roll,
  selectVersion,
} from '../../dates.ts';
import type { Versioned } from '../../dates.ts';
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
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

const STATE = 'MT';
const MCA = 'https://mca.legmt.gov/bills/mca/';
const MCA_2023 = 'https://archive.legmt.gov/bills/2023/mca/';

/** The special purpose district election on the regular school election day in May (13-1-504(1)). */
export const MT_DISTRICT_MAY = 'mt_district_may';
/** The conservation district supervisors' general election of each even year (76-15-304). */
export const MT_DISTRICT_CONSERVATION = 'mt_district_conservation';

/**
 * The earliest contest the fixtures reproduce under the cited text: the 2023 edition's history line
 * shows no amendment of 13-1-502 between 2017 and 2025, so its text applies from 1 January 2022
 * (D-330), the year before the earliest fixtured contest.
 */
const VALID_FROM: IsoDate = '2022-01-01';
/** Chapter 643, Laws of 2025 (HB 207), section 8: "[This act] is effective on passage and approval." */
const HB207_FROM: IsoDate = '2025-05-12';
const BEFORE_HB207: IsoDate = '2025-05-11';

const SECTION_13_1_502 = 'title_0130/chapter_0010/part_0050/section_0020/0130-0010-0050-0020.html';

function cite(
  path: string,
  citation: string,
  quote: string,
  validFrom: IsoDate = VALID_FROM,
  validTo: IsoDate | null = null,
  base: string = MCA,
): Citation {
  return { citation, sourceUrl: `${base}${path}`, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const MAY_DATE = cite(
  'title_0130/chapter_0010/part_0050/section_0040/0130-0010-0050-0040.html',
  'MCA 13-1-504(1)',
  'Except as provided in subsection (2), the following elections for a special purpose district must be held on the same day as the regular school election day established in 20-20-105(1), which is the first Tuesday after the first Monday in May:',
);
const CONSERVATION_DATE = cite(
  'title_0760/chapter_0150/part_0030/section_0040/0760-0150-0030-0040.html',
  'MCA 76-15-304(1)',
  'Thereafter, a district shall alternately elect three and two supervisors at succeeding general elections.',
);

/** The filing rules of 13-1-502 in one version of the section. */
type FilingRule = {
  readonly opensDaysBefore: number;
  readonly closesDaysBefore: number;
  readonly writeInDaysBefore: number;
  readonly window: Citation;
  readonly withdrawal: Citation;
  readonly writeIn: Citation;
};

const FILING: readonly Versioned<FilingRule>[] = [
  {
    validFrom: VALID_FROM,
    validTo: BEFORE_HB207,
    rule: {
      opensDaysBefore: 145,
      closesDaysBefore: 85,
      writeInDaysBefore: 65,
      window: cite(
        SECTION_13_1_502,
        'MCA 13-1-502(1) (2023)',
        'the candidate filing deadline for election to a special purpose district office is no sooner than 145 days and no later than 85 days before the election.',
        VALID_FROM,
        BEFORE_HB207,
        MCA_2023,
      ),
      withdrawal: cite(
        SECTION_13_1_502,
        'MCA 13-1-502(2) (2023)',
        'a candidate may not withdraw after the candidate filing deadline provided in subsection (1).',
        VALID_FROM,
        BEFORE_HB207,
        MCA_2023,
      ),
      writeIn: cite(
        SECTION_13_1_502,
        'MCA 13-1-502(3) (2023)',
        'A declaration of intent to be a write-in candidate must be filed with the election administrator by 5 p.m. on the 65th day before the date of the election.',
        VALID_FROM,
        BEFORE_HB207,
        MCA_2023,
      ),
    },
  },
  {
    validFrom: HB207_FROM,
    validTo: null,
    rule: {
      opensDaysBefore: 105,
      closesDaysBefore: 90,
      writeInDaysBefore: 90,
      window: cite(
        SECTION_13_1_502,
        'MCA 13-1-502(1)',
        'the candidate filing deadline for election to a special purpose district office is no sooner than 105 days and no later than 90 days before the election.',
        HB207_FROM,
      ),
      withdrawal: cite(
        SECTION_13_1_502,
        'MCA 13-1-502(2)',
        'a candidate may not withdraw after the candidate filing deadline provided in subsection (1).',
        HB207_FROM,
      ),
      writeIn: cite(
        SECTION_13_1_502,
        'MCA 13-1-502(3)(a)',
        'A declaration of intent to be a write-in candidate must be filed with the election administrator by 5 p.m. on the 90th day before the date of the election.',
        HB207_FROM,
      ),
    },
  },
];

/** Where each board's declaration is filed, by office type: the board's own section. */
const WHERE_TO_FILE: Readonly<Record<string, Citation>> = {
  'fire-district-board': cite(
    'title_0070/chapter_0330/part_0210/section_0060/0070-0330-0210-0060.html',
    'MCA 7-33-2106(5)',
    'The declaration must be filed with the election administrator in the county conducting the election pursuant to 13-1-505 within the time period specified in 13-1-502.',
  ),
  'water-district-board': cite(
    'title_0070/chapter_0130/part_0220/section_0410/0070-0130-0220-0410.html',
    'MCA 7-13-2241(1)',
    'A declaration of candidacy must be filed with the election administrator within the time period specified in 13-1-502.',
  ),
  'special-district-other': cite(
    'title_0070/chapter_0060/part_0150/section_0440/0070-0060-0150-0440.html',
    'MCA 7-6-1544(2)',
    'A declaration of candidacy for the board of directors may be filed with the election administrator of the county conducting the election for the resort area district.',
  ),
  'hospital-district-board': cite(
    'title_0070/chapter_0340/part_0210/section_0170/0070-0340-0210-0170.html',
    'MCA 7-34-2117(1)',
    '(1) All elections of trustees must be conducted in accordance with Title 13, chapter 1, part 5.',
  ),
};
const CANVASS = cite(
  'title_0130/chapter_0150/part_0040/section_0010/0130-0150-0040-0010.html',
  'MCA 13-15-401(1)',
  '(1) The governing body of a county or consolidated local government is ex officio a board of county canvassers and shall meet as the board of county canvassers at the usual meeting place of the governing body at a time determined by the board and within 14 days after each election to complete the canvass of returns.',
);
const ELECTION_ADMINISTRATOR = 'the county election administrator conducting the district election';

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The first Tuesday after the first Monday in May (20-20-105(1)). */
function mayElectionDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 5, MONDAY, 1), TUESDAY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case MT_DISTRICT_MAY:
      return [
        {
          date: mayElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: MAY_DATE,
          electsOutright: false,
        },
      ];
    case MT_DISTRICT_CONSERVATION:
      return year % 2 === 0
        ? [
            {
              date: novemberElectionDay(year),
              kind: 'general',
              party: null,
              dateCitation: CONSERVATION_DATE,
              electsOutright: false,
            },
          ]
        : [];
    default:
      throw new RangeError(`mt special districts: unknown schedule ${office.schedule}`);
  }
}

/** A deadline counted back from the election, moved off a weekend or holiday (1-1-307). */
function deadline(contestDate: IsoDate, days: number, holidays: StateHolidays): IsoDate {
  const unrolled = daysBefore(contestDate, days);
  return roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
}

/** 13-1-502: the declaration in its window, and the write-in declaration of intent. */
function mayTracks(
  office: OfficeRef,
  contestRef: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (contestRef.kind !== 'general') {
    return [];
  }
  const rule = selectVersion(FILING, contestRef.date);
  const closes = deadline(contestRef.date, rule.closesDaysBefore, holidays);
  const where = WHERE_TO_FILE[office.officeTypeId];
  const declaration: TrackOut = {
    track: 'nonpartisan',
    opensOn: computed(daysBefore(contestRef.date, rule.opensDaysBefore), rule.window),
    closesOn: computed(closes, rule.window),
    closesTime: null,
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, rule.window),
    signatures: where === undefined ? null : computed({ kind: 'none' }, where),
    alternatives: [],
    whereToFile: where === undefined ? null : computed(ELECTION_ADMINISTRATOR, where),
    withdrawalDeadline: computed(closes, rule.withdrawal),
  };
  const writeIn: TrackOut = {
    track: 'write_in',
    opensOn: null,
    closesOn: computed(deadline(contestRef.date, rule.writeInDaysBefore, holidays), rule.writeIn),
    closesTime: computed('17:00', rule.writeIn),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, rule.writeIn),
    signatures: computed({ kind: 'none' }, rule.writeIn),
    alternatives: [],
    whereToFile: computed('the election administrator', rule.writeIn),
    withdrawalDeadline: null,
  };
  return [declaration, writeIn];
}

/** The first Tuesday after the first Monday in June (13-1-107(1)). */
function primaryDay(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

const CALENDAR_2026 =
  'https://beaverheadcountymt.gov/wp-content/uploads/2026/02/2026FederalElectionCalendar.pdf';
const CONSERVATION_OPENS = cite(
  '',
  "MCA 13-1-502(1), (2), Secretary of State's 2026 Primary and General Election Calendar",
  'Tuesday, February 17 Candidate filing opens – 8:00 a.m. No sooner than 105 days before the election 13-10-201(7); 13-1-403(1,2); 13-1-502(1,2), HB 207',
  HB207_FROM,
  null,
  CALENDAR_2026,
);
const CONSERVATION_WHERE = cite(
  'title_0130/chapter_0010/part_0050/section_0050/0130-0010-0050-0050.html',
  'MCA 76-15-303(1); MCA 13-1-505(1)-(2)',
  '(1) An election for supervisors must be conducted in accordance with Title 13, chapter 1, part 5. … (1) A special purpose district election must be conducted by a county election administrator. (2) If a special purpose district lies in more than one county, the county election administrator in the county with the largest percentage of qualified electors in the district shall conduct the election.',
  HB207_FROM,
);
const CONSERVATION_CLOSES = cite(
  '',
  "MCA 13-1-502(1), (2), Secretary of State's 2026 Primary and General Election Calendar",
  'Wednesday, March 4 Candidate filing closes – 5:00 p.m. DEADLINE.',
  HB207_FROM,
  null,
  CALENDAR_2026,
);

/**
 * A conservation district supervisor's declaration (from Chapter 643 of 2025): 13-1-502(1) sets
 * the special purpose district window "Consistent with the candidate filing deadline in
 * 13-10-201(7) for primary elections", and the Secretary of State's 2026 calendar cites 13-1-502(1)
 * and (2) for the candidate filing that opens 105 days and closes 90 days before the June primary;
 * Lake County's 2026 notice lists its conservation district seats in that window. A candidate may
 * not withdraw after the close (13-1-502(2)). Where the declaration is filed, and a write-in
 * deadline for these seats, are not stated in the sections read. Before Chapter 643, no track.
 */
function conservationTracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contestRef.kind !== 'general' || contestRef.date < HB207_FROM) {
    return [];
  }
  const primary = primaryDay(yearOf(contestRef.date));
  const closes = deadline(primary, 90, holidays);
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(daysBefore(primary, 105), CONSERVATION_OPENS),
      closesOn: computed(closes, CONSERVATION_CLOSES),
      closesTime: computed('17:00', CONSERVATION_CLOSES),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, CONSERVATION_CLOSES),
      signatures: computed({ kind: 'none' }, CONSERVATION_CLOSES),
      alternatives: [],
      whereToFile: computed(ELECTION_ADMINISTRATOR, CONSERVATION_WHERE),
      withdrawalDeadline: computed(closes, CONSERVATION_CLOSES),
    },
  ];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// anchors; the declaration step quotes the 13-1-502 window in force. No registration step: the
// campaign-finance chapter was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

function steps(window: Citation): readonly Generic[] {
  const declaration: Note = {
    quote: window.quote,
    sourceUrl: window.sourceUrl,
    ruleCitation: window.citation,
  };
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
      note: declaration,
    },
    { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
    { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: null },
    { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
  ];
}

function plan(validFrom: IsoDate, window: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: steps(window).map((step) => ({
      ...step,
      formKinds: [...step.formKinds],
      offsetDays: 0,
      ruleCitation: null,
    })),
    // No section read states a notarization cost, a required advertisement or childcare use.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLANS: readonly Versioned<RunPlanTemplate>[] = FILING.map((version) => ({
  validFrom: version.validFrom,
  validTo: version.validTo,
  rule: plan(version.validFrom, version.rule.window),
}));

const RUN_PLAN_TYPES = [
  'fire-district-board',
  'water-district-board',
  'special-district-other',
  'soil-water-conservation-board',
  'hospital-district-board',
] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? selectVersion(PLANS, on) : null;
}

export const mtSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [MT_DISTRICT_MAY, MT_DISTRICT_CONSERVATION],
  trackSets: [MT_DISTRICT_MAY, MT_DISTRICT_CONSERVATION],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    switch (office.trackSet) {
      case MT_DISTRICT_MAY:
        return mayTracks(office, contestRef, holidays);
      case MT_DISTRICT_CONSERVATION:
        return conservationTracks(contestRef, holidays);
      default:
        throw new RangeError(`mt special districts: unknown track set ${office.trackSet}`);
    }
  },
  /** Fourteen days after the election, moved past a holiday or Saturday (MCA 13-15-401(1), 1-1-307). */
  certificationDate: ({ contest: contestRef }, holidays) => {
    const due = addDays(contestRef.date, 14);
    return computed(roll(due, 'next_business_day', holidays(yearOf(due))), CANVASS);
  },
  runPlan,
};
