// Florida's special-districts family part (D-950): the contests, filing tracks and run plans of the
// district boards its fragment elects.
// - Independent special fire control district commissioners (chapter 191), soil and water
//   conservation district supervisors (chapter 582) and mosquito control district commissioners
//   (chapter 388) are elected on a nonpartisan ballot at the general election of each even year.
//   Which of those years elects a seat follows from the template's stagger group or its
//   elected-in-part citation (PIPE-expand step 8).
// - Every special district candidate qualifies from noon of the 71st day to noon of the 67th day
//   before the primary, the Tuesday eleven weeks before the general election, by a $25 filing fee
//   or a petition of 25 voters due before noon of the 28th day before qualifying opens; a write-in
//   candidate qualifies in the same period without a fee. No section moves these days off a weekend
//   or a legal holiday (D-330).
// - Mobile home park recreation district trustees are elected each year on the day the creating
//   ordinance sets, which the Election Code does not give, so their schedule gives no contest.
// No canvass section read gives a computable day for a district office's certification (D-322).
import { chapter99Plan, with2026Oaths, writeInOfficer } from './chapter99.ts';
import type { StateRulesPart } from '../../compose.ts';
import { flCountyCertification } from '../statutory-certification.ts';
import { daysBefore, novemberElectionDay } from '../../dates.ts';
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
import { statute } from './statutes.ts';
import type { FloridaSection } from './statutes.ts';

/** The general election of each even year (s. 100.031). */
export const FL_DISTRICT_GENERAL = 'fl_district_general';
/** A day the district's creating ordinance sets (s. 418.302(3)): no contest is computed. */
export const FL_DISTRICT_ORDINANCE_DATE = 'fl_district_ordinance_date';
/** Qualifying for a special district office (s. 99.061(3), (4)). */
export const FL_DISTRICT_QUALIFYING = 'fl_district_qualifying';
/** A trustee's petition before an ordinance-dated election: no track without its contest. */
export const FL_DISTRICT_ORDINANCE_PETITION = 'fl_district_ordinance_petition';

const STATE = 'FL';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2022-01-01';

function cite(citation: string, section: FloridaSection, quote: string): Citation {
  return {
    citation,
    sourceUrl: statute(section),
    quote,
    validFrom: SERVED_FROM,
    validTo: null,
  };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const GENERAL_ELECTION = cite(
  's. 100.031, F.S.',
  '100.031',
  'A general election shall be held in each county on the first Tuesday after the first Monday in November of each even-numbered year to choose a successor to each elective federal, state, county, and district officer whose term will expire before the next general election',
);
/** The primary is the Tuesday eleven weeks before the general election (s. 100.061). */
const PRIMARY_BEFORE_GENERAL = 77;

// Qualifying (ss. 99.061(3), (4) and 99.095).
export const FL_DISTRICT_QUALIFYING_SECTION = cite(
  's. 99.061(3), F.S.',
  '99.061',
  'Notwithstanding the provisions of any special act to the contrary, each person seeking to qualify for election to a special district office shall qualify between noon of the 71st day prior to the primary election and noon of the 67th day prior to the date of the primary election.',
);
const WHERE_TO_FILE = cite(
  's. 99.061(3), F.S.',
  '99.061',
  'Candidates for single-county special districts shall qualify with the supervisor of elections in the county in which the district is located. If the district is a multicounty district, candidates shall qualify with the Department of State.',
);
const FILING_FEE = cite(
  's. 99.061(3), F.S.',
  '99.061',
  'All special district candidates shall qualify by paying a filing fee of $25 or qualify by the petition process pursuant to s. 99.095.',
);
const PETITION_SIGNATURES = cite(
  's. 99.095(2)(b), F.S.',
  '99.095',
  'A candidate for a special district office shall obtain 25 signatures of voters in the geographical area represented by the office sought.',
);
const PETITION_DUE = cite(
  's. 99.095(3), F.S.',
  '99.095',
  'Each petition must be submitted before noon of the 28th day preceding the first day of the qualifying period for the office sought to the supervisor of elections of the county in which such petition was circulated.',
);
export const FL_DISTRICT_WRITE_IN_SECTION = cite(
  's. 99.061(4)(a), F.S.',
  '99.061',
  'Each person seeking to qualify for election to office as a write-in candidate shall file his or her qualification papers with the respective qualifying officer at any time after noon of the 1st day for qualifying, but not later than noon of the last day of the qualifying period for the office sought.',
);
const WRITE_IN_FEE = cite(
  's. 99.061(4)(b), F.S.',
  '99.061',
  'Any person who is seeking election as a write-in candidate shall not be required to pay a filing fee, election assessment, or party assessment.',
);

const OPENS_BEFORE_PRIMARY = 71;
const CLOSES_BEFORE_PRIMARY = 67;
const PETITION_BEFORE_OPENING = 28;
const FEE_CENTS = 2500;
const PETITION_COUNT = 25;
const NOON = '12:00';

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`fl special districts: no rules for ${String(year)}`);
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  switch (office.schedule) {
    case FL_DISTRICT_GENERAL:
      if (year % 2 !== 0) {
        return [];
      }
      return [
        {
          date: novemberElectionDay(year),
          kind: 'general',
          party: null,
          dateCitation: GENERAL_ELECTION,
          electsOutright: false,
        },
      ];
    case FL_DISTRICT_ORDINANCE_DATE:
      // "Thereafter, elections for the board of trustees shall be held annually on a date to be
      // specified in the ordinance creating the district" (s. 418.302(3)).
      return [];
    default:
      return [];
  }
}

/**
 * The qualifying period of a district office on the ballot of the general election: noon of the
 * 71st to noon of the 67th day before the primary, which is 77 days before the general.
 */
function qualifyingTracks(contest: ContestRef): readonly TrackOut[] {
  if (contest.kind !== 'general') {
    return [];
  }
  const primary = daysBefore(contest.date, PRIMARY_BEFORE_GENERAL);
  const opens = daysBefore(primary, OPENS_BEFORE_PRIMARY);
  const closes = daysBefore(primary, CLOSES_BEFORE_PRIMARY);
  const petitionDue = daysBefore(opens, PETITION_BEFORE_OPENING);
  const officer = computed(
    'the supervisor of elections of the county in which the district is located, or the Department of State for a multicounty district',
    WHERE_TO_FILE,
  );
  return [
    {
      track: 'nonpartisan',
      opensOn: computed(opens, FL_DISTRICT_QUALIFYING_SECTION),
      closesOn: computed(closes, FL_DISTRICT_QUALIFYING_SECTION),
      closesTime: computed(NOON, FL_DISTRICT_QUALIFYING_SECTION),
      petitionOpens: null,
      petitionDue: computed(petitionDue, PETITION_DUE),
      fee: computed({ kind: 'fixed', cents: FEE_CENTS }, FILING_FEE),
      signatures: computed({ kind: 'none' }, FILING_FEE),
      alternatives: [
        {
          kind: 'petition_in_lieu_of_fee',
          signatures: computed({ kind: 'fixed', count: PETITION_COUNT }, PETITION_SIGNATURES),
        },
      ],
      whereToFile: officer,
      withdrawalDeadline: null,
    },
    {
      track: 'write_in',
      opensOn: computed(opens, FL_DISTRICT_WRITE_IN_SECTION),
      closesOn: computed(closes, FL_DISTRICT_WRITE_IN_SECTION),
      closesTime: computed(NOON, FL_DISTRICT_WRITE_IN_SECTION),
      petitionOpens: null,
      petitionDue: null,
      fee: computed({ kind: 'none' }, WRITE_IN_FEE),
      signatures: computed({ kind: 'none' }, WRITE_IN_FEE),
      alternatives: [],
      whereToFile: writeInOfficer(
        opens,
        officer,
        computed('the respective qualifying officer', FL_DISTRICT_WRITE_IN_SECTION),
      ),
      withdrawalDeadline: null,
    },
  ];
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertServed(Number(contest.date.slice(0, 4)));
  switch (office.trackSet) {
    case FL_DISTRICT_QUALIFYING:
      return qualifyingTracks(contest);
    case FL_DISTRICT_ORDINANCE_PETITION:
      return [];
    default:
      return [];
  }
}

// The run plans (PIPE-runplan-format): the generic steps with their generic `when`, anchor and
// form kinds, and the sections each candidate reads. No register_committee step: s. 99.061(3)
// excuses a candidate who collects no contributions from appointing a campaign treasurer, and no
// section read gives the appointment a deadline.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(c: Citation): Note {
  return { quote: c.quote, sourceUrl: c.sourceUrl, ruleCitation: c.citation };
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

function plan(eligibility: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], noteOf(eligibility)),
      step('choose_ballot_line', 'partisan', null, [], null),
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], noteOf(PETITION_DUE)),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], noteOf(FILING_FEE)),
      step('file_paperwork', 'always', 'closes_on', [], noteOf(WHERE_TO_FILE)),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    // No section read states a notarization fee or a required paid notice.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PLANS: ReadonlyMap<string, RunPlanTemplate> = new Map([
  [
    'fire-district-board',
    plan(
      cite(
        's. 191.005(2), F.S.',
        '191.005',
        'Each member of the board must be a qualified elector at the time he or she qualifies and continually throughout his or her term.',
      ),
    ),
  ],
  [
    'soil-water-conservation-board',
    plan(
      cite(
        's. 582.19(1)(a), F.S.',
        '582.19',
        'To qualify to serve on the governing body of a district, a supervisor must be an eligible voter who resides in the district and who:',
      ),
    ),
  ],
  [
    'special-district-other',
    plan(
      cite(
        's. 388.101(5), F.S.',
        '388.101',
        'Members of the district board of commissioners shall be resident registered electors.',
      ),
    ),
  ],
]);

/** The office types whose run plan this part answers: the boards that qualify under s. 99.061(3). */
export const FL_DISTRICT_RUN_PLAN_TYPES = [
  'fire-district-board',
  'soil-water-conservation-board',
  'special-district-other',
] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (track === 'write_in' && PLANS.has(officeTypeId)) return chapter99Plan(on, 'district', track);
  if (on < SERVED_FROM || (track !== null && track !== 'nonpartisan')) {
    return null;
  }
  const template = PLANS.get(officeTypeId);
  if (template === undefined) {
    return null;
  }
  return with2026Oaths(
    { ...template, steps: template.steps.map((s) => ({ ...s, formKinds: [...s.formKinds] })) },
    on,
    '99',
  );
}

export const flSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [FL_DISTRICT_GENERAL, FL_DISTRICT_ORDINANCE_DATE],
  trackSets: [FL_DISTRICT_QUALIFYING, FL_DISTRICT_ORDINANCE_PETITION],
  runPlanOfficeTypes: FL_DISTRICT_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  // No day is rolled, so the state's holidays are not read (D-330).
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ contest }) => flCountyCertification(contest),
  runPlan,
};
