// North Dakota's special-districts family part (D-950): the contests, filing tracks, certification
// and run plans of the district boards its fragment elects with a statutory or sourced count.
// - Southwest Water Authority directors (N.D.C.C. chapter 61-24.5): a county's director is elected
//   at the June primary, where the highest vote elects (61-24.5-06); a Dickinson or Mandan director
//   at the June city election under chapter 40-21 (61-24.5-07).
// - Soil conservation district supervisors (chapter 4.1-20): elected on the no-party ballot of the
//   November general election, nominated by a petition filed sixty-four days before it (4.1-20-16,
//   4.1-20-17).
// - Park commissioners (chapter 40-49): elected at the regular city election (40-49-07), nominated
//   by the city candidate's petition of 40-21-07.
// The schedules give every even year's days; which of those years an office is elected in follows
// from its template's stagger group or its elected-in-part citation (PIPE-expand step 8).
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import {
  TUESDAY,
  addDays,
  daysBefore,
  novemberElectionDay,
  nthWeekdayOfMonth,
  roll,
} from '../../dates.ts';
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

/** The June primary of each even year, at which a county's authority director is elected. */
export const ND_DISTRICT_PRIMARY = 'nd_district_primary';
/** The biennial city election on the second Tuesday in June (40-21-02). */
export const ND_DISTRICT_CITY = 'nd_district_city';
/** The general election of each even year, at which soil conservation supervisors are elected. */
export const ND_DISTRICT_GENERAL = 'nd_district_general';
/** A county director's petition, filed with the county auditor (61-24.5-06). */
export const ND_DISTRICT_COUNTY_PETITION = 'nd_district_county_petition';
/** A city candidate's petition, filed with the city auditor (40-21-07). */
export const ND_DISTRICT_CITY_PETITION = 'nd_district_city_petition';
/** A soil conservation district supervisor's petition, filed with the county auditor (4.1-20-16). */
export const ND_DISTRICT_SOIL_PETITION = 'nd_district_soil_petition';

const STATE = 'ND';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';

const CODE = 'https://ndlegis.gov/cencode/';

function cite(chapter: string, section: string, quote: string): Citation {
  return {
    citation: `N.D.C.C. § ${section}`,
    sourceUrl: `${CODE}${chapter}.pdf`,
    quote,
    validFrom: VALID_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = cite(
  't16-1c11',
  '16.1-11-01',
  'On the second Tuesday in June of every general election year, a primary election must be held for the nomination of candidates for the following offices in the years of their regular election: United States senators, member of the United States house of representatives, members of the legislative assembly, elected state officials, judges of the supreme court and district court, county officers, and county commissioners.',
);
const CITY_DAY = cite(
  't40c21',
  '40-21-02',
  'Biennial municipal elections must be held on the second Tuesday in June in each even-numbered year.',
);
const GENERAL_DAY = cite(
  't16-1c13',
  '16.1-13-01',
  'The general election must be held in all the election districts of this state on the first Tuesday after the first Monday in November of each even-numbered year.',
);
const COUNTY_PETITION = cite(
  't61c24-5',
  '61-24.5-06',
  "Any person who is a resident and qualified elector of the county, who aspires to the office of director of the southwest water authority, shall, before four p.m. of the sixty-fourth day before any primary election preceding a general election at which a director of the authority is to be elected, present to the county auditor a petition giving that person's name, post-office address, and the title of the office of the southwest water authority to which that person is seeking election.",
);
const CITY_PETITION = cite(
  't40c21',
  '40-21-07',
  'A candidate for any public office in an incorporated city may be nominated by filing with the city auditor, before four p.m. on the sixty-fourth day before the holding of the election, a petition signed by not less than ten percent of the number of qualified electors who voted for that office in the last city election.',
);
const CITY_CIRCULATION = cite(
  't40c21',
  '40-21-07',
  'Nominating petitions required by this section may not be circulated or signed prior to January first preceding the election.',
);
const CITY_WITHDRAWAL = cite(
  't40c21',
  '40-21-07',
  "A candidate may withdraw the candidate's nominating petition at any time before the applicable deadlines for filing nominating petitions provided for in this section.",
);
const SOIL_PETITION = cite(
  't04-1c20',
  '4.1-20-16',
  'The final filing date for nominating petitions is no later than four p.m. sixty-four days before the day of the election.',
);
const SOIL_SIGNATURES = cite(
  't04-1c20',
  '4.1-20-16(1)',
  "Any individual running for the office of supervisor shall present to the county auditor of the county in which the district lies a petition giving that individual's name and mailing address and the title and term of the office, and containing the signatures of not less than twenty-five nor more than three hundred qualified electors of the district.",
);
const SOIL_WHERE = cite(
  't04-1c20',
  '4.1-20-16',
  'When a district lies in more than one county, the petition must be filed with the county auditor of the county where the candidate resides',
);
// 1-03-05 moves an act the law appoints to a Saturday or a holiday to the next business day.
const NEXT_BUSINESS_DAY = cite(
  't01c03',
  '1-03-05',
  'Whenever an act of a secular nature, other than a work of necessity or mercy, is appointed by law or contract to be performed upon a particular day, that falls upon a Saturday or a holiday, the act may be performed upon the next business day with the same effect as if it had been performed upon the day appointed.',
);
const CANVASS = cite(
  't16-1c15',
  '16.1-15-17',
  'On the thirteenth day following each election, the county canvassing board shall meet and, after taking the oath of office, shall proceed to open and publicly canvass the returns.',
);
const CITY_CANVASS = cite(
  't40c21',
  '40-21-13',
  'Municipal election returns (including park districts under chapter 40-49) are canvassed by the county canvassing board on the thirteenth day following the election under N.D.C.C. § 16.1-15-17.',
);

const FOUR_PM = '16:00';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`nd special districts: no rules for ${String(year)}`);
  }
}

/** The second Tuesday in June: the primary (16.1-11-01) and the city election (40-21-02). */
function juneTuesday(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  switch (office.schedule) {
    case ND_DISTRICT_PRIMARY:
      // The director is elected at the primary itself: "The candidate receiving the highest
      // number of votes is elected." (61-24.5-06).
      return [
        {
          date: juneTuesday(year),
          kind: 'primary',
          party: null,
          dateCitation: PRIMARY_DAY,
          electsOutright: true,
        },
      ];
    case ND_DISTRICT_CITY:
      return [
        {
          date: juneTuesday(year),
          kind: 'general',
          party: null,
          dateCitation: CITY_DAY,
          electsOutright: false,
        },
      ];
    case ND_DISTRICT_GENERAL:
      return [
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: GENERAL_DAY,
          electsOutright: false,
        },
      ];
    default:
      return [];
  }
}

/**
 * A county director's petition: due at 4 p.m. of the sixty-fourth day before the primary
 * (61-24.5-06), a Monday from April 5 to 11, which no holiday reaches. The section sets no first
 * filing day, no fee and a signature share that no SignatureRule states with its cap.
 */
function countyTrack(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contest.kind !== 'primary') {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  const due = computed(
    roll(daysBefore(juneTuesday(year), 64), 'next_business_day', holidays(year)),
    COUNTY_PETITION,
  );
  return [
    {
      track: 'nonpartisan',
      opensOn: null,
      closesOn: due,
      closesTime: computed(FOUR_PM, COUNTY_PETITION),
      petitionOpens: null,
      petitionDue: due,
      fee: computed({ kind: 'none' }, COUNTY_PETITION),
      // N.D.C.C. § 61-24.5-06: 2% of qualified electors; this section names no cap.
      signatures: null,
      alternatives: [],
      whereToFile: computed('the county auditor', COUNTY_PETITION),
      withdrawalDeadline: null,
    },
  ];
}

/**
 * A city candidate's petition (40-21-07): circulated from January first, due at 4 p.m. of the
 * sixty-fourth day before the city election, a Monday from April 5 to 11, and withdrawn at any
 * time before that deadline. Ten percent of the office's last vote, capped at three hundred, is
 * no SignatureRule: not known yet.
 */
function cityTrack(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contest.kind !== 'general') {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  const due = computed(
    roll(daysBefore(juneTuesday(year), 64), 'next_business_day', holidays(year)),
    CITY_PETITION,
  );
  return [
    {
      track: 'nonpartisan',
      opensOn: null,
      closesOn: due,
      closesTime: computed(FOUR_PM, CITY_PETITION),
      petitionOpens: computed(`${String(year)}-01-01`, CITY_CIRCULATION),
      petitionDue: due,
      fee: computed({ kind: 'none' }, CITY_PETITION),
      // N.D.C.C. § 40-21-07: 10% of the office's last city-election vote, capped at 300 signers.
      signatures: computed({ kind: 'fixed', count: 300 }, CITY_PETITION),
      alternatives: [],
      whereToFile: computed('the city auditor', CITY_PETITION),
      withdrawalDeadline: computed(due.value, CITY_WITHDRAWAL),
    },
  ];
}

/**
 * A supervisor's petition: due at 4 p.m. sixty-four days before the general election (4.1-20-16),
 * a Monday from August 30 to September 5, which Labor Day reaches in some years; that day moves to
 * the next business day (1-03-05). Twenty-five to three hundred signers of the district.
 */
function soilTrack(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contest.kind !== 'general') {
    return [];
  }
  const year = Number(contest.date.slice(0, 4));
  const unrolled = daysBefore(novemberElectionDay(year), 64);
  const rolled = roll(unrolled, 'next_business_day', holidays(year));
  const due = computed(rolled, rolled === unrolled ? SOIL_PETITION : NEXT_BUSINESS_DAY);
  return [
    {
      track: 'nonpartisan',
      opensOn: null,
      closesOn: due,
      closesTime: computed(FOUR_PM, SOIL_PETITION),
      petitionOpens: null,
      petitionDue: due,
      fee: computed({ kind: 'none' }, SOIL_SIGNATURES),
      signatures: computed({ kind: 'range', min: 25, max: 300 }, SOIL_SIGNATURES),
      alternatives: [],
      whereToFile: computed(
        'the county auditor of the county in which the district lies, or where it lies in more than one county, of the county where the candidate resides',
        SOIL_WHERE,
      ),
      withdrawalDeadline: null,
    },
  ];
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  assertServed(Number(contest.date.slice(0, 4)));
  switch (office.trackSet) {
    case ND_DISTRICT_COUNTY_PETITION:
      return countyTrack(contest, holidays);
    case ND_DISTRICT_CITY_PETITION:
      return cityTrack(contest, holidays);
    case ND_DISTRICT_SOIL_PETITION:
      return soilTrack(contest, holidays);
    default:
      return [];
  }
}

/**
 * The county canvass on the thirteenth day (16.1-15-17), moved past a holiday (1-03-05), for
 * county-canvassed district offices (61-24.5-06, 4.1-20-18) and city/park-district elections
 * canvassed by the county canvassing board under 40-21-13 (40-21-12 was repealed in 2005).
 */
function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (
    office.schedule !== ND_DISTRICT_PRIMARY &&
    office.schedule !== ND_DISTRICT_CITY &&
    office.schedule !== ND_DISTRICT_GENERAL
  ) {
    return null;
  }
  const thirteenth = addDays(contest.date, 13);
  const rolled = roll(thirteenth, 'next_business_day', holidays(Number(thirteenth.slice(0, 4))));
  const citation =
    rolled !== thirteenth
      ? NEXT_BUSINESS_DAY
      : office.schedule === ND_DISTRICT_CITY
        ? CITY_CANVASS
        : CANVASS;
  return computed(rolled, citation);
}

// The run plans (PIPE-runplan-format): the generic steps with their generic `when`, anchor and
// form kinds, and the sections each candidate reads. No registration step: the campaign-finance
// chapter was not read for this family.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

type StepId = RunPlanTemplateStep['id'];

function step(
  id: StepId,
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  stepNote: Note | null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note: stepNote };
}

function plan(eligibility: Note, signatures: Note, filing: Note): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], eligibility),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], signatures),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], filing),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const WATER_PLAN = plan(
  noteOf(
    cite(
      't61c24-5',
      '61-24.5-06',
      'Any person who is a resident and qualified elector of the county, who aspires to the office of director of the southwest water authority',
    ),
  ),
  noteOf(
    cite(
      't61c24-5',
      '61-24.5-06',
      'The petition must contain the signatures of not less than two percent of the qualified electors of the county as determined by the number of votes cast in the county for the office of director of the southwest water authority at the most recent preceding election at which the office of director of the southwest water authority was voted upon.',
    ),
  ),
  noteOf(COUNTY_PETITION),
);

const SOIL_PLAN = plan(
  noteOf(
    cite(
      't04-1c20',
      '4.1-20-18(2)',
      'To be eligible for election to the office of district supervisor, candidates must be land occupiers and physically living in the district.',
    ),
  ),
  noteOf(
    cite(
      't04-1c20',
      '4.1-20-16(1)',
      "Any individual running for the office of supervisor shall present to the county auditor of the county in which the district lies a petition giving that individual's name and mailing address and the title and term of the office, and containing the signatures of not less than twenty-five nor more than three hundred qualified electors of the district.",
    ),
  ),
  noteOf(SOIL_PETITION),
);

const PARK_PLAN = plan(
  noteOf(
    cite(
      't40c49',
      '40-49-07(1)',
      'The members of the board of park commissioners shall possess the qualifications of electors of the city and must be elected by the qualified electors of the park district.',
    ),
  ),
  noteOf(CITY_PETITION),
  noteOf(CITY_PETITION),
);

/** The office types whose run plan this part answers: the elected boards of its fragment. */
export const ND_DISTRICT_RUN_PLAN_TYPES = [
  'water-district-board',
  'soil-water-conservation-board',
  'special-district-other',
] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || (track !== null && track !== 'nonpartisan')) {
    return null;
  }
  const template =
    officeTypeId === 'water-district-board'
      ? WATER_PLAN
      : officeTypeId === 'soil-water-conservation-board'
        ? SOIL_PLAN
        : officeTypeId === 'special-district-other'
          ? PARK_PLAN
          : null;
  if (template === null) {
    return null;
  }
  return { ...template, steps: template.steps.map((s) => ({ ...s, formKinds: [...s.formKinds] })) };
}

export const ndSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [ND_DISTRICT_PRIMARY, ND_DISTRICT_CITY, ND_DISTRICT_GENERAL],
  trackSets: [ND_DISTRICT_COUNTY_PETITION, ND_DISTRICT_CITY_PETITION, ND_DISTRICT_SOIL_PETITION],
  runPlanOfficeTypes: ND_DISTRICT_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan,
};
