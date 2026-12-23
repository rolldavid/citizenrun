// Delaware's special-districts family (D-950). The one board of the fragment that the voters
// elect is a park district's: seven commissioners chosen by the district's legal voters for
// six-year terms, part of the board on the first Tuesday in November of each even year (9 Del. C.
// § 719), nominated by petitions filed with the district's secretary 30 to 60 days before the
// election (§ 718). The park board itself conducts the election (§ 720), and no election authority
// or district publishes a dated notice of it, so the schedule gives no contest and the election
// reads "not known yet" rather than a date computed in its place; the petition track follows the
// section for a contest that reaches the part. Every other block of the fragment is appointed or
// chosen by landowners and names no id.
import { TUESDAY, daysBefore, nthWeekdayOfMonth } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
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

const STATE = 'DE';
const PARK_ELECTIONS = 'https://delcode.delaware.gov/title9/c007/sc02/index.html';
const PARK_OFFICERS = 'https://delcode.delaware.gov/title9/c007/sc03/index.html';

/** A park district's commissioners' election (9 Del. C. § 719). */
export const DE_DISTRICT_PARK = 'de_district_park';
/** A park commissioner's nominating petition (9 Del. C. § 718). */
export const DE_DISTRICT_PARK_TRACKS = 'de_district_park';

/** The office type of the park commissioners, the only elected office of the family's fragment. */
export const PARK_COMMISSIONER_TYPE = 'special-district-other';

/** § 719's terms and dates apply to districts organized after May 20, 1959 (52 Del. Laws c. 42). */
export const VALID_FROM: IsoDate = '1959-05-20';

/** The petition is filed "not less than 30 days nor more than 60 days" before the election. */
export const PETITION_CLOSES_DAYS_BEFORE = 30;
export const PETITION_OPENS_DAYS_BEFORE = 60;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

export const ELECTION_DAY = cite(
  '9 Del. C. § 719(b)',
  PARK_ELECTIONS,
  'In all park districts, commissioners shall be elected biennially in even years to take the place of those whose terms expire. Such elections shall take place on the first Tuesday in November of even years.',
);
export const PETITION_WINDOW = cite(
  '9 Del. C. § 718(a)',
  PARK_ELECTIONS,
  'The petition shall be filed with the secretary of such district not less than 30 days nor more than 60 days before the date fixed for the election of such candidate.',
);
export const SIGNATURES = cite(
  '9 Del. C. § 718(a)',
  PARK_ELECTIONS,
  'equal in number to not less than 1% of the number who voted at the last preceding election for commissioners in such district, but in no case by less than 25 of such voters.',
);
export const WHERE_TO_FILE = cite(
  '9 Del. C. § 718(a)',
  PARK_ELECTIONS,
  'The petition shall be filed with the secretary of such district',
);
export const WITHDRAWAL = cite(
  '9 Del. C. § 718(c)',
  PARK_ELECTIONS,
  'Any candidate may withdraw by filing with the secretary of such district a notice of withdrawal not later than the last day upon which petitions for nominations may be filed.',
);
export const NO_STATEMENT = cite(
  '9 Del. C. § 718(a)',
  PARK_ELECTIONS,
  'No statement of candidacy shall be required.',
);
export const LEGAL_VOTER = cite(
  '9 Del. C. § 740',
  PARK_OFFICERS,
  'each member of the board shall be a legal voter of and reside within such district.',
);

function yearOf(d: IsoDate): number {
  return Number(d.slice(0, 4));
}

/** The first Tuesday in November of an even year (§ 719(b)), or null in an odd year. */
export function parkElectionDay(year: number): IsoDate | null {
  if (year % 2 !== 0) {
    return null;
  }
  const date = nthWeekdayOfMonth(year, 11, TUESDAY, 1);
  return date < VALID_FROM ? null : date;
}

function contests(office: OfficeRef): readonly ContestOut[] {
  if (office.schedule !== DE_DISTRICT_PARK) {
    throw new RangeError(`DE special districts: unknown schedule ${office.schedule}`);
  }
  // No election authority or district publishes a dated notice of the park board's election, so
  // no contest is generated (D-380): the election reads "not known yet".
  return [];
}

/** The nominating petition of § 718 for the election of `date`. */
function petitionTrack(date: IsoDate): TrackOut {
  const closes = computed(daysBefore(date, PETITION_CLOSES_DAYS_BEFORE), PETITION_WINDOW);
  return {
    track: 'nonpartisan',
    opensOn: computed(daysBefore(date, PETITION_OPENS_DAYS_BEFORE), PETITION_WINDOW),
    closesOn: closes,
    closesTime: null,
    petitionOpens: null,
    petitionDue: closes,
    fee: computed({ kind: 'none' }, PETITION_WINDOW),
    signatures: computed<SignatureRule>(
      { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' },
      SIGNATURES,
    ),
    alternatives: [],
    whereToFile: computed('the secretary of the park district', WHERE_TO_FILE),
    withdrawalDeadline: computed(closes.value, WITHDRAWAL),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== DE_DISTRICT_PARK_TRACKS) {
    throw new RangeError(`DE special districts: unknown track set ${office.trackSet}`);
  }
  if (contest.kind !== 'general' || contest.date !== parkElectionDay(yearOf(contest.date))) {
    return [];
  }
  return [petitionTrack(contest.date)];
}

// The run plan (PIPE-runplan-format, D-479): the generic steps in their order with their generic
// `when`, anchors and form kinds, and the section's words where a step needs them. No registration
// step: the campaign-finance chapter was not read for this family, and the step is optional.
type Note = NonNullable<RunPlanTemplateStep['note']>;

function note(basis: Citation): Note {
  return { quote: basis.quote, sourceUrl: basis.sourceUrl, ruleCitation: basis.citation };
}

type Generic = Pick<RunPlanTemplateStep, 'id' | 'when' | 'anchor' | 'formKinds' | 'note'>;

const STEPS: readonly Generic[] = [
  { id: 'check_eligibility', when: 'always', anchor: null, formKinds: [], note: note(LEGAL_VOTER) },
  { id: 'choose_ballot_line', when: 'partisan', anchor: null, formKinds: [], note: null },
  {
    id: 'collect_signatures',
    when: 'signatures',
    anchor: 'petition_due',
    formKinds: ['petition'],
    note: note(SIGNATURES),
  },
  {
    id: 'prepare_declaration',
    when: 'always',
    anchor: 'closes_on',
    formKinds: ['declaration'],
    note: note(NO_STATEMENT),
  },
  { id: 'pay_filing_fee', when: 'fee', anchor: 'closes_on', formKinds: [], note: null },
  {
    id: 'file_paperwork',
    when: 'always',
    anchor: 'closes_on',
    formKinds: [],
    note: note(WHERE_TO_FILE),
  },
  { id: 'confirm_on_ballot', when: 'always', anchor: null, formKinds: [], note: null },
];

const PARK_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: VALID_FROM,
  steps: STEPS.map((step) => ({
    ...step,
    formKinds: [...step.formKinds],
    offsetDays: 0,
    ruleCitation: null,
  })),
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

/** The tracks a park commissioner's run plan answers: the petition, or no track at all. */
const PLAN_TRACKS: readonly (TrackKind | null)[] = ['nonpartisan', null];

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARK_COMMISSIONER_TYPE || on < VALID_FROM || !PLAN_TRACKS.includes(track)) {
    return null;
  }
  return PARK_PLAN;
}

export const deSpecialDistrictsPart: StateRulesPart = {
  family: 'special-districts',
  schedules: [DE_DISTRICT_PARK],
  trackSets: [DE_DISTRICT_PARK_TRACKS],
  runPlanOfficeTypes: [PARK_COMMISSIONER_TYPE],
  contests: ({ office }) => contests(office),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  // § 720 has the board canvass the returns "within 5 days after such election" and declare the
  // result, a latest day rather than the day of the certificate: no date is computed (D-322).
  certificationDate: ({ office }) => {
    if (office.schedule !== DE_DISTRICT_PARK) {
      throw new RangeError(`DE special districts: unknown schedule ${office.schedule}`);
    }
    return null;
  },
  runPlan,
};
