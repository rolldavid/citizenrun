// North Dakota's municipal family part (D-950): the biennial city election on the second Tuesday in
// June of each even year (N.D.C.C. 40-21-02), its nominating petition (40-21-07), certification and
// run plans, and the annual township meeting (58-04-01).
//
// A city office has no party designation (40-21-06) and no independent or write-in filing, so its
// one track is the nonpartisan petition. Which even years elect a given office follows from its
// template's stagger group or its elected-in-part mark (PIPE-expand step 8). The township meeting
// is held in March on the day and at the place its board of supervisors sets (58-04-01, 58-04-05),
// so it has no contest (D-330), and its officers file no papers.
import type { StateHolidays, StateRulesPart } from '../../compose.ts';
import { TUESDAY, addDays, daysBefore, nthWeekdayOfMonth, roll } from '../../dates.ts';
import { ND_MAYOR_FIRST_YEAR } from './cycle-data.ts';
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

/** The biennial city election of every city office. */
export const ND_MUNI_CITY = 'nd_muni_city';
/** The annual township meeting: its day is the board's (58-04-01), so no contest. */
export const ND_MUNI_TOWNSHIP_MEETING = 'nd_muni_township_meeting';
/** The city candidate's nominating petition. */
export const ND_MUNI_NONPARTISAN = 'nd_muni_nonpartisan';
/** Township officers chosen at the annual meeting: no track. */
export const ND_MUNI_MEETING = 'nd_muni_meeting';

const STATE = 'ND';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2022-01-01';

const CODE = 'https://ndlegis.gov/cencode/';
const GUIDE_2026 =
  'https://www.sos.nd.gov/sites/www/files/documents/elections/election-candidate-filing-info.pdf';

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

const CITY_ELECTION_DAY = cite(
  't40c21',
  '40-21-02',
  'Biennial municipal elections must be held on the second Tuesday in June in each even-numbered year.',
);
const TOWNSHIP_MEETING_MONTH = cite(
  't58c04',
  '58-04-01',
  'The electors of each township annually shall assemble and hold a township meeting in the month of March at such place in the township or in an adjacent township as the board of township supervisors thereof shall designate.',
);
const TOWNSHIP_OFFICER_EVEN_YEAR = cite(
  't58c05',
  '58-05-04',
  'At the first township meeting after the organization of a township, the electors shall elect officers to serve until the annual township meeting in an even-numbered year.',
);
const PETITION = cite(
  't40c21',
  '40-21-07',
  'A candidate for any public office in an incorporated city may be nominated by filing with the city auditor, before four p.m. on the sixty-fourth day before the holding of the election, a petition signed by not less than ten percent of the number of qualified electors who voted for that office in the last city election.',
);
const CIRCULATION = cite(
  't40c21',
  '40-21-07',
  'Nominating petitions required by this section may not be circulated or signed prior to January first preceding the election.',
);
const WITHDRAWAL = cite(
  't40c21',
  '40-21-07',
  "A candidate may withdraw the candidate's nominating petition at any time before the applicable deadlines for filing nominating petitions provided for in this section.",
);
// 40-21-13: a city's canvass follows the laws for county officers, whose canvassing board meets on
// the thirteenth day (16.1-15-17).
const CANVASS = cite(
  't16-1c15',
  '16.1-15-17',
  'On the thirteenth day following each election, the county canvassing board shall meet and, after taking the oath of office, shall proceed to open and publicly canvass the returns.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`nd municipal: no rules for ${String(year)}`);
  }
}

/** The second Tuesday in June (40-21-02). */
function cityElectionDate(year: number): IsoDate {
  return nthWeekdayOfMonth(year, 6, TUESDAY, 2);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  if (office.schedule === ND_MUNI_TOWNSHIP_MEETING) {
    // Township assessors are largely county-assessed rather than elected; leave undated without county proof.
    if (office.templateKey === 'township-assessor') {
      return [];
    }
    const isEvenYearOfficer =
      office.templateKey === 'township-clerk' || office.templateKey === 'township-treasurer';
    if (isEvenYearOfficer && year % 2 !== 0) {
      return [];
    }
    if (
      office.templateKey === 'township-supervisors' ||
      office.templateKey === 'township-supervisors-5' ||
      office.templateKey === 'township-clerk' ||
      office.templateKey === 'township-treasurer'
    ) {
      return [
        {
          date: `${String(year)}-03-01`,
          kind: 'general',
          party: null,
          dateCitation: isEvenYearOfficer ? TOWNSHIP_OFFICER_EVEN_YEAR : TOWNSHIP_MEETING_MONTH,
          electsOutright: false,
          datePrecision: 'month',
          localDayNote: 'Exact day in March set by the township; contact the township clerk.',
        },
      ];
    }
    return [];
  }
  if (office.schedule !== ND_MUNI_CITY || year % 2 !== 0) {
    return [];
  }
  if (office.templateKey === 'mayor' && office.jurisdictionKey != null) {
    const first = ND_MAYOR_FIRST_YEAR.get(office.jurisdictionKey);
    if (first !== undefined && (year - first) % 4 !== 0) {
      return [];
    }
  }
  return [
    {
      date: cityElectionDate(year),
      kind: 'general',
      party: null,
      dateCitation: CITY_ELECTION_DAY,
      electsOutright: false,
    },
  ];
}

const FOUR_PM = '16:00';

/**
 * The city nominating petition. A day the code fixes that falls on a Saturday or a holiday moves to
 * the next business day (1-03-05; D-330): January first always does, so filing opens on the next
 * business day, as each published calendar prints it; the sixty-fourth day before a second Tuesday
 * in June is a Monday from April 5 to 11, which no holiday of 1-03-01 reaches.
 */
function nonpartisanTrack(electionDate: IsoDate, holidays: StateHolidays): TrackOut {
  const year = Number(electionDate.slice(0, 4));
  const calendar = holidays(year);
  const januaryFirst: IsoDate = `${String(year)}-01-01`;
  const due = computed(roll(daysBefore(electionDate, 64), 'next_business_day', calendar), PETITION);
  return {
    track: 'nonpartisan',
    opensOn: computed(roll(januaryFirst, 'next_business_day', calendar), CIRCULATION),
    closesOn: due,
    closesTime: computed(FOUR_PM, PETITION),
    petitionOpens: computed(januaryFirst, CIRCULATION),
    petitionDue: due,
    // Petition-only filing; no filing fee is required under N.D.C.C. § 40-21-07.
    fee: computed({ kind: 'none' }, PETITION),
    // N.D.C.C. § 40-21-07: 10% of the office's last city-election vote, capped at 300 signers.
    signatures: computed({ kind: 'fixed', count: 300 }, PETITION),
    alternatives: [],
    whereToFile: computed('the city auditor', PETITION),
    withdrawalDeadline: computed(due.value, WITHDRAWAL),
  };
}

function filingTracks(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): readonly TrackOut[] {
  if (office.trackSet !== ND_MUNI_NONPARTISAN || contest.kind !== 'general') {
    return [];
  }
  assertServed(Number(contest.date.slice(0, 4)));
  return [nonpartisanTrack(contest.date, holidays)];
}

/** The canvass on the thirteenth day after the city election, moved past a holiday (1-03-05). */
function certificationDate(
  office: OfficeRef,
  contest: ContestRef,
  holidays: StateHolidays,
): Computed<IsoDate> | null {
  if (office.schedule !== ND_MUNI_CITY) {
    return null;
  }
  const thirteenth = addDays(contest.date, 13);
  return computed(
    roll(thirteenth, 'next_business_day', holidays(Number(thirteenth.slice(0, 4)))),
    CANVASS,
  );
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, and the sections a city candidate reads.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
}

const QUALIFIED_ELECTOR: Note = {
  quote:
    'A person is not eligible to hold an elective municipal office unless that person is a qualified elector of the municipality and has been a resident of the municipality for at least nine months preceding the election.',
  sourceUrl: `${CODE}t40c13.pdf`,
  ruleCitation: 'N.D.C.C. § 40-13-01',
};
const SIGNERS: Note = {
  quote:
    'Candidates for city offices are required to collect signatures of 10 percent of the electors who voted for that office in the last city election; however, no more than 300 signatures are required.',
  sourceUrl: GUIDE_2026,
  ruleCitation: 'N.D.C.C. § 40-21-07',
};
const STATEMENT_OF_INTERESTS: Note = {
  quote: 'A candidate shall also file a statement of interests as required by section 16.1-09-02.',
  sourceUrl: `${CODE}t40c21.pdf`,
  ruleCitation: 'N.D.C.C. § 40-21-07',
};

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

const NONPARTISAN_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], QUALIFIED_ELECTOR),
    step('choose_ballot_line', 'partisan', null, [], null),
    step('collect_signatures', 'signatures', 'petition_due', ['petition'], SIGNERS),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], STATEMENT_OF_INTERESTS),
    step('pay_filing_fee', 'fee', 'closes_on', [], null),
    step('file_paperwork', 'always', 'closes_on', [], noteOf(PETITION)),
    step('confirm_on_ballot', 'always', null, [], null),
  ],
  // No section read states a notarization fee or a required paid notice.
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/**
 * The office types whose run plan this part answers: the city offices of its fragment. Township
 * officers file no papers, so their office types have no plan here.
 */
export const ND_MUNI_RUN_PLAN_TYPES = ['mayor', 'city-council'] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    track !== 'nonpartisan' ||
    !(ND_MUNI_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < VALID_FROM
  ) {
    return null;
  }
  return {
    ...NONPARTISAN_PLAN,
    steps: NONPARTISAN_PLAN.steps.map((s) => ({ ...s, formKinds: [...s.formKinds] })),
  };
}

/** North Dakota's municipal family: the city election and its petition, and the township meeting. */
export const ndMunicipalPart: StateRulesPart = {
  family: 'municipal',
  schedules: [ND_MUNI_CITY, ND_MUNI_TOWNSHIP_MEETING],
  trackSets: [ND_MUNI_NONPARTISAN, ND_MUNI_MEETING],
  runPlanOfficeTypes: ND_MUNI_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }, holidays) => filingTracks(office, contest, holidays),
  certificationDate: ({ office, contest }, holidays) =>
    certificationDate(office, contest, holidays),
  runPlan,
};
