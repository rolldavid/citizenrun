// New Jersey's counties family part (D-950, D-951): the contests, filing tracks, certification and
// run plans of the county officers. Every county office is filled at the November general election
// after the June primary of the Democratic and Republican parties; a party candidate files a primary
// petition with the county clerk, an independent candidate a petition of direct nomination. A board
// of county commissioners elected in part each year (D-993 item 1) is elected at every general
// election; every other county office is elected only on its result-derived cycle (D-923, D-942).
// County officers' salaries are set by each county at or above the statutory minimum, so this part
// gives no `countyPay` (D-317).
//
// The statute text is the Division of Elections' compilation of the New Jersey Statutes; the
// one-time 2025 primary is cited to the Division's published 2025 primary timeline.
import { NJ_NO_FEE } from './statewide.ts';
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import { MONDAY, TUESDAY, addDays, firstWeekdayAfter, nthWeekdayOfMonth } from '../../dates.ts';
import { cycleOf, inCycle } from '../../cycles.ts';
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

export const NJ_COUNTY_ANNUAL = 'nj_county_annual';
export const NJ_COUNTY_TERM = 'nj_county_term';
export const NJ_COUNTY_PARTISAN = 'nj_county_partisan';

const STATE = 'NJ';

// The Division of Elections' compilations of Title 19 and its election timelines.
const TITLE_19_1_9 = 'https://nj.gov/state/dos-statutes-elections-19-01-09.shtml';
const TITLE_19_10_19 = 'https://nj.gov/state/dos-statutes-elections-19-10-19.shtml';
const TITLE_19_20_29 = 'https://nj.gov/state/dos-statutes-elections-19-20-29.shtml';
const PRIMARY_2025 =
  'https://www.nj.gov/state/elections/assets/pdf/chrons/2025-chron-primary-election.pdf';

/** The first year the part serves: the earliest published timeline its fixtures reproduce. */
const FIRST_SERVED_YEAR = 2023;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = '2023-01-01';
/** The one year P.L.2024, c.107 moved the primary, from June 3 to June 10. */
const MOVED_PRIMARY_YEAR = 2025;
const MOVED_PRIMARY: IsoDate = '2025-06-10';
/** Before 4:00 p.m., as N.J.S.A. 19:23-14 and 19:13-9 state the hour. */
const FOUR_PM = '16:00';

function cite(
  citation: string,
  sourceUrl: string,
  quote: string,
  validFrom: IsoDate = SERVED_FROM,
  validTo: IsoDate | null = null,
): Citation {
  return { citation, sourceUrl, quote, validFrom, validTo };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

const PRIMARY_DAY = cite(
  'N.J.S.A. 19:2-1',
  TITLE_19_1_9,
  'Primary elections for delegates and alternates to national conventions of political parties and for the general election shall be held in each year on the Tuesday next after the first Monday in June between the hours of 6:00 A.M. and 8:00 P.M., Standard Time.',
);
const PRIMARY_DAY_2025 = cite(
  'N.J.S.A. 19:2-1, as amended by P.L.2024, c.107, as the Division of Elections’ June 10, 2025 Primary Election Timeline states the date',
  PRIMARY_2025,
  'June 10 Primary Election Day N.J.S.A. 19:2-1, N.J.S.A. 19:23-40, as amended by P.L. 2024,c.107',
  '2025-01-01',
  '2025-12-31',
);
const GENERAL_DAY = cite(
  'N.J.S.A. 19:2-3',
  TITLE_19_1_9,
  'The general election shall be held on the Tuesday next after the first Monday in November in each year.',
);
const PRIMARY_PETITION_DUE = cite(
  'N.J.S.A. 19:23-14',
  TITLE_19_20_29,
  'Petitions addressed to the Secretary of State, the county clerks, or the municipal clerks shall be filed with such officers, respectively, before 4:00 p.m. of the 71st day next preceding the day of the holding of the primary election for the general election.',
);
const PRIMARY_PETITION_DUE_2025 = cite(
  'N.J.S.A. 19:23-14 and P.L.2024, c.107, as the Division of Elections’ June 10, 2025 Primary Election Timeline states the date',
  PRIMARY_2025,
  'March 24 – 4 p.m. Nomination Petition Filing Deadline for Primary Election (before 4:00 p.m. 71 days before the original election date of June 3, 2025 pursuant to P.L. 2024,c.107) N.J.S.A. 19:23-14',
  '2025-01-01',
  '2025-12-31',
);
const PRIMARY_PETITION_ADDRESS = cite(
  'N.J.S.A. 19:23-6',
  TITLE_19_20_29,
  'Petitions nominating candidates to be voted for by the voters of a political party throughout a county or any county election district or subdivision of a county comprising more than a single municipality, shall be addressed to the clerk of the county.',
);
const PRIMARY_PETITION_SIGNERS = cite(
  'N.J.S.A. 19:23-8(b)',
  TITLE_19_20_29,
  "b. The petitions for candidates to be voted for by the voters of a political party throughout a county or any county election district shall in the aggregate be signed by at least one percent in number of the total votes cast by the voters of that political party at the last preceding primary election held for the election of that party's candidates for the General Assembly or at least 300 of such voters, whichever is less, but in no case shall the petition be signed by fewer than 150 of such voters.",
);
const DIRECT_PETITION_DUE = cite(
  'N.J.S.A. 19:13-9',
  TITLE_19_10_19,
  'All such petitions and acceptances thereof shall be filed with the officer or officers to whom they are addressed before 4:00 p.m. of the day of the holding of the primary election for the general election in this Title provided.',
);
const DIRECT_PETITION_ADDRESS = cite(
  'N.J.S.A. 19:13-3',
  TITLE_19_10_19,
  'petitions naming candidates to be voted for by all the voters of a single county, or more than a single political division thereof, and all other petitions naming candidates to be voted for at the general election, shall be addressed to the clerks of the respective counties wherein the officers nominated are to be voted for.',
);
const DIRECT_DECLINATION = cite(
  'N.J.S.A. 19:13-16',
  TITLE_19_10_19,
  'When a person nominated as herein provided by direct petition or State convention for election to public office at the general election shall, at least 81 days before the day of the general election, in a writing signed by him and duly acknowledged, notify the officer with whom the original petition or certificate of nomination was filed that he declines the nomination, the nomination shall be void.',
);
const COUNTY_CANVASS = cite(
  'N.J.S.A. 19:19-1',
  TITLE_19_10_19,
  "The board of county canvassers of each county shall meet on the 15th day, after any such election, at 12 o'clock noon, at the courthouse of the county, for the purpose of checking the canvass which shall have been made by the county clerk from the statements of the district boards filed in his office as hereinbefore provided.",
);

/** The parties whose June primaries the county clerks hold: the two recognized political parties. */
const PRIMARY_PARTIES = ['democratic', 'republican'] as const;

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`nj counties: no rules for ${String(year)}`);
  }
}

function assertKnown(id: string, ids: readonly string[], kind: 'schedule' | 'track set'): void {
  if (!ids.includes(id)) {
    throw new RangeError(`nj counties: unknown ${kind} ${id}`);
  }
}

/** The primary for the general election: the Tuesday next after the first Monday in June. */
export function statutoryPrimary(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 6, MONDAY, 1), TUESDAY);
}

/** The primary held in `year`, with the act or section that dates it. */
export function njPrimary(year: number): Computed<IsoDate> {
  return year === MOVED_PRIMARY_YEAR
    ? computed(MOVED_PRIMARY, PRIMARY_DAY_2025)
    : computed(statutoryPrimary(year), PRIMARY_DAY);
}

/** The general election: the Tuesday next after the first Monday in November. */
export function njGeneral(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, 11, MONDAY, 1), TUESDAY);
}

function electedIn(office: OfficeRef, year: number): boolean {
  switch (office.schedule) {
    // A board elected in part at every general election (D-993 item 1).
    case NJ_COUNTY_ANNUAL:
      return true;
    // An office elected only in the years of its cycle: none is cited, so its derived one (D-923).
    case NJ_COUNTY_TERM: {
      const cycle = cycleOf(office, undefined);
      return cycle !== undefined && inCycle(cycle, year);
    }
    default:
      return false;
  }
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertServed(year);
  assertKnown(office.schedule, [NJ_COUNTY_ANNUAL, NJ_COUNTY_TERM], 'schedule');
  if (!electedIn(office, year)) {
    return [];
  }
  const primary = njPrimary(year);
  return [
    ...PRIMARY_PARTIES.map((party): ContestOut => ({
      date: primary.value,
      kind: 'primary',
      party,
      dateCitation: primary.citation,
      electsOutright: false,
    })),
    {
      date: njGeneral(year),
      kind: 'general',
      party: null,
      dateCitation: GENERAL_DAY,
      electsOutright: false,
    },
  ];
}

/**
 * The primary petition's last day: the 71st day before the primary, or in 2025 the 71st day
 * before the June 3 date P.L.2024, c.107 moved.
 */
function primaryPetitionDue(year: number): Computed<IsoDate> {
  return year === MOVED_PRIMARY_YEAR
    ? computed(addDays(statutoryPrimary(year), -71), PRIMARY_PETITION_DUE_2025)
    : computed(addDays(statutoryPrimary(year), -71), PRIMARY_PETITION_DUE);
}

/**
 * The primary petition, filed with the county clerk by 4:00 p.m. of its last day; the statute
 * gives no first day of filing or signing, and the petition is the filing.
 */
function partyPrimaryTrack(year: number): TrackOut {
  const due = primaryPetitionDue(year);
  return {
    track: 'party_primary',
    opensOn: openingNotSet(due.citation, '2026-12-24', [due.citation.citation]),
    closesOn: due,
    closesTime: computed(FOUR_PM, due.citation),
    petitionOpens: null,
    petitionDue: due,
    fee: computed({ kind: 'none' }, NJ_NO_FEE),
    signatures: computed({ kind: 'range', min: 150, max: 300 }, PRIMARY_PETITION_SIGNERS),
    alternatives: [],
    whereToFile: computed('the county clerk', PRIMARY_PETITION_ADDRESS),
    withdrawalDeadline: null,
  };
}

/**
 * The petition of direct nomination, filed with the county clerk by 4:00 p.m. on the day of the
 * primary; the nomination may be declined until the 81st day before the general election.
 */
function independentTrack(year: number): TrackOut {
  const due = computed(njPrimary(year).value, DIRECT_PETITION_DUE);
  return {
    track: 'independent',
    opensOn: openingNotSet(DIRECT_PETITION_DUE, '2026-12-24', [DIRECT_PETITION_DUE.citation]),
    closesOn: due,
    closesTime: computed(FOUR_PM, DIRECT_PETITION_DUE),
    petitionOpens: null,
    petitionDue: due,
    fee: computed({ kind: 'none' }, NJ_NO_FEE),
    // Five per cent of the last General Assembly vote, at most 250 (N.J.S.A. 19:13-5): a base no
    // signature rule kind expresses, so the count is not given.
    signatures: null,
    alternatives: [],
    whereToFile: computed('the county clerk', DIRECT_PETITION_ADDRESS),
    withdrawalDeadline: computed(addDays(njGeneral(year), -81), DIRECT_DECLINATION),
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  assertKnown(office.trackSet, [NJ_COUNTY_PARTISAN], 'track set');
  const year = Number(contest.date.slice(0, 4));
  assertServed(year);
  if (contest.kind === 'primary') {
    return [partyPrimaryTrack(year)];
  }
  if (contest.kind === 'general') {
    return [independentTrack(year)];
  }
  return [];
}

/** The board of county canvassers meets on the 15th day after the general election (D-322). */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertKnown(office.trackSet, [NJ_COUNTY_PARTISAN], 'track set');
  if (contest.kind !== 'general') {
    return null;
  }
  return computed(addDays(contest.date, 15), COUNTY_CANVASS);
}

// The run plan (PIPE-runplan-format): the generic steps with their generic `when`, anchors and form
// kinds. Each petition is the filing, with the candidate's acceptance attached, so the signature
// step keeps its petition_due anchor; the notes quote the rule that sets each date.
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

function runPlanFor(filer: TrackKind, on: IsoDate): RunPlanTemplate {
  const party = filer === 'party_primary';
  // P.L. 2025 c.20 § 6 is retroactive to January 1. Keep the formula
  // visible when a missing party vote suppresses the signature-count step.
  const formula = party && on >= '2025-01-01';
  return {
    state: STATE,
    validFrom: formula ? '2025-01-01' : SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], null),
      step('choose_ballot_line', 'partisan', null, [], null),
      step(
        'collect_signatures',
        'signatures',
        'petition_due',
        ['petition'],
        note(party ? PRIMARY_PETITION_SIGNERS : DIRECT_PETITION_DUE),
      ),
      step(
        'prepare_declaration',
        'always',
        'closes_on',
        ['declaration'],
        formula ? note(PRIMARY_PETITION_SIGNERS) : null,
      ),
      step('pay_filing_fee', 'fee', 'closes_on', [], null),
      step(
        'file_paperwork',
        'always',
        'closes_on',
        [],
        note(party ? PRIMARY_PETITION_DUE : DIRECT_PETITION_DUE),
      ),
      step('confirm_on_ballot', 'always', null, [], null),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

/** The office types whose run plan this part answers: the county offices of its fragment. */
export const NJ_COUNTY_RUN_PLAN_TYPES = [
  'county-commission',
  'county-executive',
  'sheriff',
  'county-clerk',
  'county-row-other',
] as const;

const FILER_TRACKS: ReadonlySet<TrackKind> = new Set(['party_primary', 'independent']);

function runPlan(
  officeTypeId: string,
  filer: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (
    filer === null ||
    !FILER_TRACKS.has(filer) ||
    !(NJ_COUNTY_RUN_PLAN_TYPES as readonly string[]).includes(officeTypeId) ||
    on < SERVED_FROM
  ) {
    return null;
  }
  return runPlanFor(filer, on);
}

export const njCountiesPart: StateRulesPart = {
  family: 'counties',
  schedules: [NJ_COUNTY_ANNUAL, NJ_COUNTY_TERM],
  trackSets: [NJ_COUNTY_PARTISAN],
  runPlanOfficeTypes: NJ_COUNTY_RUN_PLAN_TYPES,
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
