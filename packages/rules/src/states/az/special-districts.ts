// Arizona's special districts (D-950, D-951). Every elected district board of the fragment is
// chosen at the general election of even years: fire districts by 48-802(D)(3), hospital districts
// by 48-1908(B) (of its three dates, the November general election is the consolidated one,
// 16-204 and 16-205(B)) and special health care districts by 48-5503(C) and 16-204(E)(2).
// Candidates file a nonpartisan nomination paper and petition from the 150th to the 120th day
// before the election (16-311(B), 16-314(A)) with the county elections officer (16-311(F)); a
// write-in candidate for an election the board of supervisors may cancel (16-410: every title 48
// election) files by the 106th day (16-312(B)(2), as amended by chapter 230 of 2021). The last day
// moves to the next business day when it is a holiday (1-303); the first day does not move.
import { addDays, daysBefore, novemberElectionDay, roll } from '../../dates.ts';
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

const STATE = 'AZ';
const ARS = 'https://www.azleg.gov/ars/';

/** Fire district boards: the general election of even years (48-802(D)(3)). */
export const AZ_DISTRICT_FIRE = 'az_district_fire';
/** Hospital district boards: the general election of even years (48-1908(B)). */
export const AZ_DISTRICT_HOSPITAL = 'az_district_hospital';
/** Special health care district boards: the single election date of 16-204(E)(2) (48-5503(C)). */
export const AZ_DISTRICT_GENERAL = 'az_district_general';
/** The nonpartisan nomination paper and petition, and the write-in nomination paper. */
export const AZ_DISTRICT_NONPARTISAN = 'az_district_nonpartisan';

/**
 * Chapter 230 of 2021 set the 106th day for the write-in nomination paper of an election that may
 * be canceled (16-312(B)(2)); the general effective date of its session was 29 September 2021.
 */
const VALID_FROM: IsoDate = '2021-09-29';

/** The first and last days of the nomination window, counted back from the election (16-311(B)). */
const WINDOW_OPENS_DAYS = 150;
const WINDOW_CLOSES_DAYS = 120;
/** The write-in nomination paper of an election that may be canceled (16-312(B)(2)). */
const WRITE_IN_CLOSES_DAYS = 106;

function cite(path: string, citation: string, quote: string): Citation {
  return { citation, sourceUrl: `${ARS}${path}`, quote, validFrom: VALID_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const FIRE_DATE = cite(
  '48/00802.htm',
  'A.R.S. § 48-802(D)(3)',
  'Elections, other than special elections to fill a vacancy or elections to merge or dissolve fire districts, shall be held on the first Tuesday after the first Monday in November of the first even numbered year following the year the district is declared organized by the board of supervisors and every two years thereafter on the first Tuesday after the first Monday in November.',
);
const HOSPITAL_DATE = cite(
  '48/01908.htm',
  'A.R.S. § 48-1908(B)',
  'Elections shall be held on either the fourth Tuesday in February, the second Tuesday in June or the first Tuesday after the first Monday in November of every even numbered year.',
);
const GENERAL_DATE = cite(
  '16/00204.htm',
  'A.R.S. § 16-204(E)(2)',
  'If the political subdivision holds only a single election and no preliminary or primary or other election is ever held for the purpose of reducing the number of candidates, or receiving a partisan nomination or designation or for any other purpose for that political subdivision, the single election shall be held on this date.',
);
const WINDOW = cite(
  '16/00311.htm',
  'A.R.S. § 16-311(B)',
  "Any person desiring to become a candidate at any nonpartisan election and to have the person's name printed on the official ballot shall be at the time of filing a qualified elector of the county, city, town or district and, not less than one hundred twenty nor more than one hundred fifty days before the election, shall sign and cause to be filed a nomination paper",
);
const LAST_DAY = cite(
  '1/00303.htm',
  'A.R.S. § 1-303',
  'When anything of a secular nature, other than a work of necessity or charity, is provided or agreed to be done upon a day named or within a time named, and the day or the last day thereof falls on a holiday, it may be performed on the next ensuing business day with effect as though performed on the appointed day.',
);
const FILING_HOUR = cite(
  '16/00311.htm',
  'A.R.S. § 16-311(F)',
  'The nomination paper of a candidate for superior court judge or for a county, district and precinct office for which the electors of a county or a subdivision of a county other than an incorporated city or town are entitled to vote shall be filed with the county elections officer not later than 5:00 p.m. on the last date for filing as prescribed by subsection A of this section.',
);
const PETITION = cite(
  '16/00314.htm',
  'A.R.S. § 16-314(A)',
  "Any person desiring to become a candidate at any election and to have the person's name printed on the official ballot shall file, not less than one hundred twenty nor more than one hundred fifty days before the primary election and with the same officer as provided by section 16-311, a nomination petition in addition to the nomination paper required.",
);
const SIGNATURES = cite(
  '16/00322.htm',
  'A.R.S. § 16-322(A)(13)',
  'If for a candidate for a governing body of a special district as described in title 48, at least one-half of one percent of the vote in the special district but not more than two hundred fifty and not fewer than five signatures.',
);
const WRITE_IN_OPENS = cite(
  '16/00312.htm',
  'A.R.S. § 16-312(B)',
  'A write-in candidate shall file the nomination paper not earlier than one hundred fifty days before the election',
);
const WRITE_IN_CLOSES = cite(
  '16/00312.htm',
  'A.R.S. § 16-312(B)(2)',
  'A candidate running as a write-in candidate for an election that may be canceled pursuant to section 16-410 shall file the nomination paper not later than 5:00 p.m. on the one hundred sixth day before the election.',
);
const WRITE_IN_WHERE = cite(
  '16/00312.htm',
  'A.R.S. § 16-312(C)',
  'The write-in filing procedure shall be in the same manner as prescribed in section 16-311.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

function general(date: IsoDate, dateCitation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation, electsOutright: false };
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  let citation: Citation;
  switch (office.schedule) {
    case AZ_DISTRICT_FIRE:
      citation = FIRE_DATE;
      break;
    case AZ_DISTRICT_HOSPITAL:
      citation = HOSPITAL_DATE;
      break;
    case AZ_DISTRICT_GENERAL:
      citation = GENERAL_DATE;
      break;
    default:
      throw new RangeError(`az special districts: unknown schedule ${office.schedule}`);
  }
  const date = novemberElectionDay(year);
  return year % 2 === 0 && date >= VALID_FROM ? [general(date, citation)] : [];
}

/** The last day of a filing period, moved to the next business day when it is a holiday (1-303). */
function lastDay(election: IsoDate, days: number, holidays: StateHolidays): IsoDate {
  const unrolled = daysBefore(election, days);
  return roll(unrolled, 'next_business_day', holidays(yearOf(unrolled)));
}

const NO_FEE: Citation = {
  citation: 'Ariz. Const. art. VII, § 14',
  sourceUrl: 'https://www.azleg.gov/const/7/14.htm',
  quote:
    'No fee shall ever be required in order to have the name of any candidate placed on the official ballot for any election or primary.',
  validFrom: '1912-02-14',
  validTo: null,
};

function nonpartisanTracks(contestRef: ContestRef, holidays: StateHolidays): readonly TrackOut[] {
  if (contestRef.kind !== 'general' || contestRef.date < VALID_FROM) {
    return [];
  }
  const election = contestRef.date;
  const where = computed('the county elections officer', FILING_HOUR);
  const closes = computed(lastDay(election, WINDOW_CLOSES_DAYS, holidays), LAST_DAY);
  const paper: TrackOut = {
    track: 'nonpartisan',
    // The first day of the window is not moved: 1-303 moves only a day named or the last day.
    opensOn: computed(daysBefore(election, WINDOW_OPENS_DAYS), WINDOW),
    closesOn: closes,
    closesTime: computed('17:00', FILING_HOUR),
    petitionOpens: null,
    // The nomination petition is filed with the nomination paper (16-314(A)).
    petitionDue: computed(closes.value, PETITION),
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'percent_of_registered', percent: 0.5 }, SIGNATURES),
    alternatives: [],
    whereToFile: where,
    withdrawalDeadline: null,
  };
  const writeIn: TrackOut = {
    track: 'write_in',
    opensOn: computed(daysBefore(election, WINDOW_OPENS_DAYS), WRITE_IN_OPENS),
    closesOn: computed(lastDay(election, WRITE_IN_CLOSES_DAYS, holidays), WRITE_IN_CLOSES),
    closesTime: computed('17:00', WRITE_IN_CLOSES),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, NO_FEE),
    signatures: computed({ kind: 'none' }, WRITE_IN_CLOSES),
    alternatives: [],
    whereToFile: computed('the county elections officer', WRITE_IN_WHERE),
    withdrawalDeadline: null,
  };
  return [paper, writeIn];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// anchors; the declaration step quotes the 16-311(B) window. No registration step: the campaign
// finance chapter was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;
type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

const DECLARATION: Note = {
  quote: WINDOW.quote,
  sourceUrl: WINDOW.sourceUrl,
  ruleCitation: WINDOW.citation,
};

const STEPS: readonly Generic[] = [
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
    note: DECLARATION,
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'file_paperwork', when: 'always', anchor: 'closes_on', formKinds: [], note: null },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
];

const PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: STEPS.map((step) => ({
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

const RUN_PLAN_TYPES = ['fire-district-board', 'hospital-district-board'] as const;

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (on < VALID_FROM || !(RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId)) {
    return null;
  }
  return track === null || track === 'nonpartisan' ? PLAN : null;
}

const DISTRICT_CANVASS: Citation = {
  citation: 'A.R.S. § 16-642(A)(3)',
  sourceUrl: `${ARS}16/00642.htm`,
  quote:
    'The governing body of a city, town or special district shall meet and canvass the election not less than six days and not more than twenty days following the election (by law, not later than day 20).',
  validFrom: '2016-01-01',
  validTo: null,
};

function districtCertificationDate(contest: ContestRef): Computed<IsoDate> | null {
  if (contest.kind !== 'general' && contest.kind !== 'primary') {
    return null;
  }
  return computed(addDays(contest.date, 20), DISTRICT_CANVASS);
}

export const azSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [AZ_DISTRICT_FIRE, AZ_DISTRICT_HOSPITAL, AZ_DISTRICT_GENERAL],
  trackSets: [AZ_DISTRICT_NONPARTISAN],
  runPlanOfficeTypes: RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest: contestRef }, holidays) => {
    if (office.trackSet !== AZ_DISTRICT_NONPARTISAN) {
      throw new RangeError(`az special districts: unknown track set ${office.trackSet}`);
    }
    return nonpartisanTracks(contestRef, holidays);
  },
  certificationDate: ({ contest }) => districtCertificationDate(contest),
  runPlan,
};
