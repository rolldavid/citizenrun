// Alaska's counties family part (D-950): the regular elections, filing tracks and run plans of the
// borough assemblies and borough mayors, and of the assemblies and mayors of the unified
// municipalities of Anchorage and Juneau. Alaska has no county government: its organized boroughs
// are the county-kind units, and no county row office exists (AS 29.20.360). A borough holds its
// regular election on the first Tuesday of October each year unless its ordinance gives another
// date (AS 29.26.040); the Matanuska-Susitna Borough holds its own on the Tuesday after the first
// Monday of November, and Anchorage's on the first Tuesday of April (AMC 28.20.010A). Nominations
// are left to each municipality's ordinance (AS 29.26.020), so a borough whose code was not read
// has no filing track; Anchorage's declaration of candidacy is filed between the 81st and the 67th
// day before its election (AMC 28.30.030C). The schedule gives every year's day; the years an
// office is elected follow from its template's stagger group (PIPE-expand step 8).
import { TUESDAY, daysBefore, novemberElectionDay, nthWeekdayOfMonth } from '../../dates.ts';
import type { StateRulesPart } from '../../compose.ts';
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

/** The regular election on the code's default day, with filing left to each borough's ordinance. */
export const AK_COUNTY_REGULAR = 'ak_county_regular';
/** The Matanuska-Susitna Borough's regular election, on its own day. */
export const AK_COUNTY_MATSU = 'ak_county_matsu';
/**
 * The Fairbanks North Star Borough's regular election: first Tuesday in October through 2026
 * (AS 29.26.040), moving to the first Tuesday after the first Monday in November starting in 2027
 * under Proposition 2 approved by voters on October 6, 2026.
 */
export const AK_COUNTY_FAIRBANKS = 'ak_county_fairbanks';
/** The Municipality of Anchorage's regular election and its declaration of candidacy. */
export const AK_COUNTY_ANCHORAGE = 'ak_county_anchorage';

const STATE = 'AK';

/** The first and last years the part serves: the earliest fixtured election and the checker's end. */
const FIRST_SERVED_YEAR = 2024;
const LAST_SERVED_YEAR = 2100;
const VALID_FROM: IsoDate = '2024-01-01';

const APRIL = 4;
const OCTOBER = 10;
/** AMC 28.30.030C: no earlier than 81 days and no later than 67 days before a regular election. */
const FILING_OPENS_DAYS = 81;
const FILING_CLOSES_DAYS = 67;
/** AMC 28.30.030D.1: a withdrawal no later than 63 days before a regular election. */
const WITHDRAWAL_DAYS = 63;
const FIVE_PM = '17:00';

const AKLEG = 'https://www.akleg.gov/basis/statutes.asp?media=print';
const AS_29_20 = `${AKLEG}&secStart=29.20.010&secEnd=29.20.640`;
const AS_29_26 = `${AKLEG}&secStart=29.26.010&secEnd=29.26.350`;
const MATSU_ELECTIONS = 'https://matsu.gov/elections';
const FNSB_ELECTIONS = 'https://www.fnsb.gov/269/Election-Information';
/** First regular election year in which Fairbanks North Star Borough votes in November (Prop. 2, Oct 6, 2026). */
const FAIRBANKS_NOVEMBER_FIRST_YEAR = 2027;
/** The Municipal Clerk's 2027 filing packet for mayor, with the code excerpts and the calendar. */
export const ANCHORAGE_PACKET =
  'https://www.muni.org/Documents/Departments/Muncipal%20Clerk/Elections/Candidates/2027%20Candidate%20Filing/Declaration%20of%20Candidacy%20Packet-Mayor%202027.pdf';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: VALID_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const REGULAR_DAY = cite(
  'AS 29.26.040',
  AS_29_26,
  'The date of a regular election is the first Tuesday of October annually, unless a different date or interval of years is provided by ordinance.',
);
const MATSU_DAY = cite(
  'Matanuska-Susitna Borough Clerk, Elections',
  MATSU_ELECTIONS,
  'The Borough’s regular election date is on the first Tuesday, following the first Monday, in November.',
);
const FAIRBANKS_NOVEMBER_DAY = {
  citation: 'Fairbanks North Star Borough Proposition 2 (approved Oct. 6, 2026); AS 29.26.040',
  sourceUrl: FNSB_ELECTIONS,
  quote:
    'The date of a regular election is the first Tuesday of October annually, unless a different date or interval of years is provided by ordinance.',
  validFrom: '2027-01-01' as IsoDate,
  validTo: null,
};
const ANCHORAGE_DAY = cite(
  'AMC 28.20.010A',
  ANCHORAGE_PACKET,
  'A regular election shall be held annually on the first Tuesday in April.',
);
const ANCHORAGE_FILING = cite(
  'AMC 28.30.030C',
  ANCHORAGE_PACKET,
  'Declarations of candidacy shall be filed with the municipal clerk no earlier than 81 days and no later than 67 days before a regular election, and no earlier than 49 days and no later than 42 days before a special election.',
);
const ANCHORAGE_CLOSING_HOUR = cite(
  'AMC 28.30.030C',
  ANCHORAGE_PACKET,
  'January 29, 2027 (Friday) Filing for Office closes at 5:00 p.m. AMC 28.30.030C. (no later than 67 days before election)',
);
const ANCHORAGE_WHERE = cite(
  'AMC 28.30.030A',
  ANCHORAGE_PACKET,
  'A candidate for municipal office executes a declaration of candidacy under oath and files it with the municipal clerk in accordance with this section.',
);
const ANCHORAGE_WITHDRAWAL = cite(
  'AMC 28.30.030D.1',
  ANCHORAGE_PACKET,
  "If the withdrawal is filed no later than 63 days before a regular election and 38 days before a special election, the municipal clerk shall not publish the candidate's name on any subsequent notice or ballot.",
);
/** AS 29.26.020(a): nominations as each municipality's ordinance provides. */
export const AK_NOMINATIONS: Citation = cite(
  'AS 29.26.020(a)',
  AS_29_26,
  'Subject to other provisions of this title, the governing body shall provide by ordinance for nominations of elected officials by providing for declaration of candidacy or for petition requiring the signatures of not more than 10 voters, or for both.',
);
/** AS 29.20.380(a)(7): the municipal clerk administers every municipal election. */
const CLERK_ADMINISTERS = cite(
  'AS 29.20.380(a)(7)',
  AS_29_20,
  '(7) administer all municipal elections;',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`ak counties: no rules for ${String(year)}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The first Tuesday of October (AS 29.26.040). */
export function akRegularElection(year: number): IsoDate {
  return nthWeekdayOfMonth(year, OCTOBER, TUESDAY, 1);
}

/** The first Tuesday of April (AMC 28.20.010A). */
export function anchorageElection(year: number): IsoDate {
  return nthWeekdayOfMonth(year, APRIL, TUESDAY, 1);
}

function general(date: IsoDate, citation: Citation): ContestOut {
  return { date, kind: 'general', party: null, dateCitation: citation, electsOutright: false };
}

/** Every year's regular election; no party primary precedes a municipal election. */
function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  switch (office.schedule) {
    case AK_COUNTY_REGULAR:
      assertServed(year);
      return [general(akRegularElection(year), REGULAR_DAY)];
    case AK_COUNTY_MATSU:
      assertServed(year);
      return [general(novemberElectionDay(year), MATSU_DAY)];
    case AK_COUNTY_FAIRBANKS:
      assertServed(year);
      return year >= FAIRBANKS_NOVEMBER_FIRST_YEAR
        ? [general(novemberElectionDay(year), FAIRBANKS_NOVEMBER_DAY)]
        : [general(akRegularElection(year), REGULAR_DAY)];
    case AK_COUNTY_ANCHORAGE:
      assertServed(year);
      return [general(anchorageElection(year), ANCHORAGE_DAY)];
    default:
      return [];
  }
}

/** Anchorage's declaration of candidacy for a regular election (AMC 28.30.030). */
function anchorageTrack(contest: ContestRef): TrackOut {
  return {
    track: 'nonpartisan',
    opensOn: computed(daysBefore(contest.date, FILING_OPENS_DAYS), ANCHORAGE_FILING),
    closesOn: computed(daysBefore(contest.date, FILING_CLOSES_DAYS), ANCHORAGE_FILING),
    closesTime: computed(FIVE_PM, ANCHORAGE_CLOSING_HOUR),
    petitionOpens: null,
    petitionDue: null,
    // No section read sets a filing fee or a petition for these offices.
    fee: null,
    signatures: null,
    alternatives: [],
    whereToFile: computed('the municipal clerk', ANCHORAGE_WHERE),
    withdrawalDeadline: computed(daysBefore(contest.date, WITHDRAWAL_DAYS), ANCHORAGE_WITHDRAWAL),
  };
}

/**
 * The papers of a regular election. Only Anchorage's code was read; a borough on the default day
 * and the Matanuska-Susitna Borough set their nominations by ordinance (AS 29.26.020(a)), whose
 * dates are not known yet, so no track is returned for them.
 */
function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertServed(yearOf(contest.date));
  if (office.trackSet === AK_COUNTY_ANCHORAGE && contest.kind === 'general') {
    return [anchorageTrack(contest)];
  }
  return [];
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchor and form
// kinds, and the sections a candidate reads.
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

/** The office types whose run plan this part answers: the assembly and the mayor. */
export const AK_COUNTY_RUN_PLAN_TYPES = ['county-commission', 'county-executive'] as const;

function plan(): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: VALID_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      // No petition is read for these offices, so the step's condition never holds.
      step('collect_signatures', 'signatures', 'petition_due', ['petition'], null),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(ANCHORAGE_FILING)),
      // No registration deadline relative to the filing deadline was read, so the step has no anchor.
      step('register_committee', 'always', null, ['finance_registration'], null),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step('file_paperwork', 'always', 'closes_on', [], noteOf(ANCHORAGE_WHERE)),
      step('confirm_on_ballot', 'always', null, [], noteOf(CLERK_ADMINISTERS)),
    ],
    // The declaration is made under oath before a notary; no section read states a cost.
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (!(AK_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) || on < VALID_FROM) {
    return null;
  }
  return track === 'nonpartisan' ? plan() : null;
}

export const akCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [AK_COUNTY_REGULAR, AK_COUNTY_MATSU, AK_COUNTY_FAIRBANKS, AK_COUNTY_ANCHORAGE],
  trackSets: [AK_COUNTY_REGULAR, AK_COUNTY_MATSU, AK_COUNTY_FAIRBANKS, AK_COUNTY_ANCHORAGE],
  runPlanOfficeTypes: AK_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  // The canvass and certification are each municipality's (AS 29.26.070(c): "at the first meeting
  // to canvass the election"), on no day the code fixes (D-322).
  certificationDate: () => null,
  runPlan,
};
