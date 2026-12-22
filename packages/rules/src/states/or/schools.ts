// Oregon's school and education boards (D-950). School district directors, education service
// district directors and community college board members are elected at the regular district
// election on the third Tuesday in May of odd years (ORS 255.335(1); 332.138, 334.045, 341.326),
// and are nominated by a declaration of candidacy with a $10 fee or a petition, filed with the
// county clerk from the 40th day before the deadline to the 61st day before the election (255.235,
// 255.005(5)), by 5 p.m. and on the next business day when the day due is not one (246.021(1)).
// From 1 January 2026 an incumbent seeking reelection files seven days before that deadline
// (ORS 260.034; Or. Laws 2024, ch. 9, §§ 17b, 23(4)). The State Board of Education is appointed
// (326.021), the Governor is the Superintendent of Public Instruction (326.300) and the public
// universities' boards are appointed (352.076): no statewide office of this family is elected.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { TUESDAY, addDays, daysBefore, nthWeekdayOfMonth, roll } from '../../dates.ts';
import type { RunPlanTemplate, RunPlanTemplateStep } from '../../run-plan.ts';
import type {
  Citation,
  Computed,
  ContestOut,
  ContestRef,
  FeeRule,
  IsoDate,
  LocalTime,
  TrackKind,
  TrackOut,
} from '../../types.ts';

const STATE = 'OR';
const ORS = 'https://www.oregonlegislature.gov/bills_laws/ors/';

/** The regular district election of school, education service and community college boards. */
export const OR_SCHOOL_REGULAR = 'or_school_regular';
/** The district candidate's declaration or petition, and the incumbent's earlier deadline. */
export const OR_SCHOOL_DISTRICT = 'or_school_district';

/** The first regular district election the part serves. */
const FIRST_YEAR = 2023;
const FROM: IsoDate = '2023-01-01';
/** ORS 260.034 (Or. Laws 2024, ch. 9, § 17b) is operative from this day (§ 23(4)). */
export const INCUMBENT_FROM: IsoDate = '2026-01-01';

const URL_246 = `${ORS}ors246.html`;
const URL_255 = `${ORS}ors255.html`;
const URL_260 = `${ORS}ors260.html`;
const URL_341 = `${ORS}ors341.html`;
const URL_332 = `${ORS}ors332.html`;

function cite(citation: string, sourceUrl: string, quote: string, validFrom: IsoDate): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** A day due that is a Saturday, Sunday or holiday moves to the next business day (246.021(1)). */
function due(d: IsoDate, holidays: StateHolidays): IsoDate {
  return roll(d, 'next_business_day', holidays(yearOf(d)));
}

const FIVE_PM: LocalTime = '17:00';

// ---------------------------------------------------------------------------------------------
// The regular district election.

const REGULAR_DAY = cite(
  'ORS 255.335(1)',
  URL_255,
  'The election shall be held in each such district in each odd-numbered year on the third Tuesday in May.',
  FROM,
);

/** The third Tuesday in May (255.335(1)). */
export function regularDistrictDay(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 5, TUESDAY, 3);
}

function regularContests(year: number): readonly ContestOut[] {
  if (year < FIRST_YEAR || year % 2 === 0) {
    return [];
  }
  return [
    {
      date: regularDistrictDay(year),
      kind: 'general',
      party: null,
      dateCitation: REGULAR_DAY,
      electsOutright: false,
    },
  ];
}

// ---------------------------------------------------------------------------------------------
// The declaration of candidacy or petition for nomination (255.235).

const WINDOW = cite(
  'ORS 255.235(2)(a)',
  URL_255,
  'A petition for nomination or a declaration of candidacy shall be filed with the elections officer not sooner than the 40th day before the deadline specified in paragraph (a) or (b) of this subsection and: (a) Not later than the 61st day before the date of the district election if the election is a regular district election or the first election at which members of the district board are elected.',
  FROM,
);
const BY_FIVE = cite(
  'ORS 246.021(1)',
  URL_246,
  'an election document and an accompanying payment of fees required to be filed with the Secretary of State, county clerk or other filing officer must be delivered to and actually received at the office of the designated officer not later than 5 p.m. of the day the document or fee is due or, if the day due is a Saturday, Sunday or holiday, on the next business day.',
  FROM,
);
const TEN_DOLLARS = cite(
  'ORS 255.235(1)(b)',
  URL_255,
  'A declaration of candidacy accompanied by a filing fee of $10.',
  FROM,
);
const COUNTY_CLERK = cite(
  'ORS 255.005(5)',
  URL_255,
  'County clerk of the county in which the administrative office of the district is located regarding a measure, or a candidate for an office, to be voted on in a district located in more than one county.',
  FROM,
);
const WITHDRAWAL = cite(
  'ORS 255.235(7)',
  URL_255,
  'A nominee for election to the district board may withdraw the nomination not later than 5 p.m. of the last day specified for filing a petition or declaration under this section by filing with the elections officer a written withdrawal of candidacy.',
  FROM,
);
const INCUMBENT = cite(
  'ORS 260.034',
  URL_260,
  'Notwithstanding any other provision of law, an incumbent holder of a public office who intends to seek reelection shall file a nominating petition or a declaration of candidacy for an additional term of the same public office at least seven days prior to the corresponding filing deadline for nonincumbent candidates for that public office.',
  INCUMBENT_FROM,
);

/** The 61st day before the election, the deadline 255.235(2)(a) sets, before any move. */
function statuteDeadline(election: IsoDate): IsoDate {
  return daysBefore(election, 61);
}

function districtTracks(contest: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    contest.date < FROM ||
    year % 2 === 0 ||
    contest.date !== regularDistrictDay(year)
  ) {
    return [];
  }
  const deadline = statuteDeadline(contest.date);
  // "Not sooner than the 40th day before the deadline": no section moves a first day, and the
  // Secretary of State's calendars give it on its Saturday.
  const opens = computed(daysBefore(deadline, 40), WINDOW);
  const closes = computed(due(deadline, holidays), WINDOW);
  // The petition in lieu of the fee needs the lesser of 25 electors and 10 percent of the
  // electors (255.235(1)(a)), which no signature rule states: not known yet (00 section 4.5).
  const fee = computed<FeeRule>({ kind: 'fixed', cents: 1000 }, TEN_DOLLARS);
  const whereToFile = computed(
    'the county clerk of the county where the district has its administrative office',
    COUNTY_CLERK,
  );
  const withdrawal = computed(closes.value, WITHDRAWAL);
  const tracks: TrackOut[] = [
    {
      track: 'nonpartisan',
      opensOn: opens,
      closesOn: closes,
      closesTime: computed(FIVE_PM, BY_FIVE),
      petitionOpens: null,
      // A petition for nomination is filed by the same deadline as a declaration.
      petitionDue: closes,
      fee,
      signatures: computed({ kind: 'none' }, fee.citation),
      alternatives: [],
      whereToFile,
      withdrawalDeadline: withdrawal,
    },
  ];
  if (contest.date >= INCUMBENT_FROM) {
    const incumbentCloses = computed(due(addDays(deadline, -7), holidays), INCUMBENT);
    tracks.push({
      track: 'incumbent',
      opensOn: opens,
      closesOn: incumbentCloses,
      closesTime: computed(FIVE_PM, BY_FIVE),
      petitionOpens: null,
      petitionDue: incumbentCloses,
      fee,
      signatures: computed({ kind: 'none' }, fee.citation),
      alternatives: [],
      whereToFile,
      withdrawalDeadline: withdrawal,
    });
  }
  return tracks;
}

// ---------------------------------------------------------------------------------------------
// The result (255.295(1)).

const RESULT = cite(
  'ORS 255.295(1)',
  URL_255,
  'Not later than the 45th day after the date of an election, the district elections authority shall determine from it the result of the election.',
  FROM,
);

function resultDate(contest: ContestRef): Computed<IsoDate> | null {
  const year = yearOf(contest.date);
  if (
    contest.kind !== 'general' ||
    contest.date < FROM ||
    year % 2 === 0 ||
    contest.date !== regularDistrictDay(year)
  ) {
    return null;
  }
  return computed(addDays(contest.date, 45), RESULT);
}

// ---------------------------------------------------------------------------------------------
// Run plans.

type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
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

const DIRECTOR_ELIGIBLE = cite(
  'ORS 332.018(2)',
  URL_332,
  'A person is not eligible to serve as director unless the person is an elector of the district and has resided in the district for the period of one year immediately preceding the election or appointment.',
  FROM,
);
const COLLEGE_ELIGIBLE = cite(
  'ORS 341.326(2)',
  URL_341,
  'A person shall be qualified to be a candidate for election to the board if the person is an elector who resides in the district.',
  FROM,
);
const NOMINATED_BY = cite(
  'ORS 255.235(1)',
  URL_255,
  'A petition for nomination signed by at least 25 electors, or 10 percent of the electors, residing in the election district for the office, whichever number is less; or',
  FROM,
);

function plan(eligible: Citation, deadline: Citation, validFrom: IsoDate): RunPlanTemplate {
  return {
    state: STATE,
    validFrom,
    steps: [
      step('check_eligibility', 'always', null, [], note(eligible)),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], note(NOMINATED_BY)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], note(deadline)),
      step('pay_filing_fee', 'fee', 'closes_on', [], note(TEN_DOLLARS)),
      step('file_paperwork', 'always', 'closes_on', [], note(COUNTY_CLERK)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read requires a notarized filing, a paid notice or childcare from campaign funds.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLANS: Readonly<
  Record<string, Readonly<Record<'nonpartisan' | 'incumbent', RunPlanTemplate>>>
> = {
  'school-board': {
    nonpartisan: plan(DIRECTOR_ELIGIBLE, WINDOW, FROM),
    incumbent: plan(DIRECTOR_ELIGIBLE, INCUMBENT, INCUMBENT_FROM),
  },
  'community-college-board': {
    nonpartisan: plan(COLLEGE_ELIGIBLE, WINDOW, FROM),
    incumbent: plan(COLLEGE_ELIGIBLE, INCUMBENT, INCUMBENT_FROM),
  },
};

function runPlanFor(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  const plans = PLANS[officeTypeId];
  if (plans === undefined || (track !== 'nonpartisan' && track !== 'incumbent')) {
    return null;
  }
  const template = plans[track];
  return on >= template.validFrom ? template : null;
}

export const orSchoolsPart: StateRulesPart = {
  family: 'schools',
  schedules: [OR_SCHOOL_REGULAR],
  trackSets: [OR_SCHOOL_DISTRICT],
  runPlanOfficeTypes: ['school-board', 'community-college-board'],
  contests: ({ office, year }) => {
    if (office.schedule === OR_SCHOOL_REGULAR) {
      return regularContests(year);
    }
    throw new RangeError(`or schools: unknown schedule ${office.schedule}`);
  },
  filingTracks: ({ office, contest }, holidays) => {
    if (office.trackSet === OR_SCHOOL_DISTRICT) {
      return districtTracks(contest, holidays);
    }
    throw new RangeError(`or schools: unknown track set ${office.trackSet}`);
  },
  certificationDate: ({ contest }) => resultDate(contest),
  runPlan: runPlanFor,
};
