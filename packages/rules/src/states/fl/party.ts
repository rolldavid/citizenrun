// Florida's party family part (D-318, D-950): the members of each major party's county executive
// committee (precinct committeemen and committeewomen) and the Republican Party's state committeeman
// and committeewoman of each county. A party other than a minor party may by rule have them elected
// for four-year terms at the primary of each presidential election year, decided by plurality, and
// its candidates qualify with the Department of State or the supervisor of elections from noon of the
// 71st day to noon of the 67th day before the primary (s. 103.091(4)). The primary is the Tuesday
// eleven weeks before the general (s. 100.061), which is the first Tuesday after the first Monday in
// November (s. 100.031). No section read gives a party office a fee, a petition, a write-in or a
// no-party route, so the one track is the candidate's own qualifying papers, with its fee left null.
import type { StateRulesPart } from '../../compose.ts';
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

const STATE = 'FL';

/** The party executive committees: each major party's primary of every presidential election year. */
export const FL_PARTY_EXECUTIVE_COMMITTEE = 'fl_party_executive_committee';

/** The parties whose executive committee members are on their primary ballot. */
export const FL_PARTY_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office types whose run plans the part answers. */
export const PARTY_OFFICE_TYPES = ['party-precinct-committee', 'party-committee'] as const;

/**
 * The first year the part serves: the primary has been the Tuesday eleven weeks before the general
 * since ch. 2019-162, and the 2020 primary is the earliest its fixtures reproduce.
 */
export const FIRST_SERVED_YEAR = 2020;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

/** The primary is the Tuesday eleven weeks before the general (s. 100.061). */
const PRIMARY_DAYS_BEFORE_GENERAL = 77;
/** Qualifying opens at noon of the 71st day and closes at noon of the 67th day before the primary. */
const OPENS_DAYS_BEFORE = 71;
const CLOSES_DAYS_BEFORE = 67;
/** Presidential elections are held every fourth year, in the years divisible by four. */
const PRESIDENTIAL_CYCLE = 4;
const NOON = '12:00';

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The primary's date (s. 100.061). */
export const PRIMARY_DAY = cite(
  's. 100.061, F.S.',
  statute('100.061'),
  'In each year in which a general election is held, a primary election for nomination of candidates of political parties shall be held on the Tuesday 11 weeks prior to the general election.',
);
/** The members are elected at the primary of each presidential election year. */
export const COMMITTEES_ELECTED = cite(
  's. 103.091(4), F.S.',
  statute('103.091'),
  'Any political party other than a minor political party may by rule provide for the membership of its state or county executive committee to be elected for 4-year terms at the primary election in each year a presidential election is held.',
);
/** The qualifying period, its hours and the officers who take the papers. */
export const QUALIFYING = cite(
  's. 103.091(4), F.S.',
  statute('103.091'),
  'In such event, electors seeking to qualify for such office shall do so with the Department of State or supervisor of elections not earlier than noon of the 71st day, or later than noon of the 67th day, preceding the primary election.',
);
/** A county committeeman or committeewoman lives in the precinct. */
export const RESIDENCY = cite(
  's. 103.091(1), F.S.',
  statute('103.091'),
  'Each county committeeman or committeewoman shall be a resident of the precinct from which he or she is elected.',
);
/** The candidate's oath is the one every candidate takes. */
export const OATH = cite(
  's. 99.021(2), F.S.',
  statute('99.021'),
  'The provisions of subsection (1) relating to the oath required of candidates, and the form of oath prescribed, shall apply with equal force and effect to, and shall be the oath required of, a candidate for election to a political party executive committee office, as provided by law.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE} party: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== FL_PARTY_EXECUTIVE_COMMITTEE) {
    throw new RangeError(`${STATE} party: unknown schedule ${office.schedule}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

function isPresidentialYear(year: number): boolean {
  return year % PRESIDENTIAL_CYCLE === 0;
}

/** The primary of a year: the Tuesday eleven weeks before the general (ss. 100.031, 100.061). */
export function flPartyPrimary(year: number): IsoDate {
  return daysBefore(novemberElectionDay(year), PRIMARY_DAYS_BEFORE_GENERAL);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  if (!isPresidentialYear(year)) {
    return [];
  }
  const primary = flPartyPrimary(year);
  // "The results of such election are determined by a plurality of the votes cast" (s. 103.091(4)).
  return FL_PARTY_PRIMARY_PARTIES.map((party) => ({
    date: primary,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: true,
  }));
}

function isCommitteePrimary(contest: ContestRef): boolean {
  const year = yearOf(contest.date);
  return (
    contest.kind === 'primary' && isPresidentialYear(year) && contest.date === flPartyPrimary(year)
  );
}

/**
 * The qualifying papers: noon of the 71st day (a Monday) to noon of the 67th day (a Friday) before
 * the primary. No section moves either day off a legal holiday: the 2024 period ended on Friday
 * 14 June, Flag Day, unmoved.
 */
function qualifyingTrack(primary: IsoDate): TrackOut {
  return {
    track: 'party_primary',
    opensOn: computed(daysBefore(primary, OPENS_DAYS_BEFORE), QUALIFYING),
    closesOn: computed(daysBefore(primary, CLOSES_DAYS_BEFORE), QUALIFYING),
    closesTime: computed(NOON, QUALIFYING),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, QUALIFYING),
    signatures: computed({ kind: 'none' }, QUALIFYING),
    alternatives: [],
    whereToFile: computed('the supervisor of elections or the Department of State', QUALIFYING),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== FL_PARTY_EXECUTIVE_COMMITTEE) {
    throw new RangeError(`${STATE} party: unknown track set ${office.trackSet}`);
  }
  assertServed(yearOf(contest.date));
  if (!isCommitteePrimary(contest)) {
    return [];
  }
  return [qualifyingTrack(contest.date)];
}

/** No section read gives a computable day on which a party office's result is certified (D-322). */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertSchedule(office);
  assertServed(yearOf(contest.date));
  return null;
}

type Note = NonNullable<RunPlanTemplateStep['note']>;

function noteOf(citation: Citation): Note {
  return { quote: citation.quote, sourceUrl: citation.sourceUrl, ruleCitation: citation.citation };
}

function step(
  id: RunPlanTemplateStep['id'],
  when: RunPlanTemplateStep['when'],
  anchor: RunPlanTemplateStep['anchor'],
  formKinds: RunPlanTemplateStep['formKinds'],
  note: Note | null = null,
): RunPlanTemplateStep {
  return { id, when, anchor, offsetDays: 0, ruleCitation: null, formKinds, note };
}

/**
 * The run plan of an executive committee candidate: the seven generic steps with their generic
 * `when`, anchors and form kinds; the candidate's oath is the paper. No campaign finance
 * registration rule for a party office was read, so no `register_committee` step is added.
 */
function committeePlan(eligibility: Citation): RunPlanTemplate {
  return {
    state: STATE,
    validFrom: SERVED_FROM,
    steps: [
      step('check_eligibility', 'always', null, [], noteOf(eligibility)),
      step('choose_ballot_line', 'partisan', null, []),
      step('collect_signatures', 'signatures', 'petition_due', ['petition']),
      step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(OATH)),
      step('pay_filing_fee', 'fee', 'closes_on', []),
      step('file_paperwork', 'always', 'closes_on', [], noteOf(QUALIFYING)),
      step('confirm_on_ballot', 'always', null, []),
    ],
    notarizationCents: null,
    requiredAdsCents: null,
    campaignFundsChildcare: null,
  };
}

const PRECINCT_PLAN = committeePlan(RESIDENCY);
const STATE_COMMITTEE_PLAN = committeePlan(COMMITTEES_ELECTED);

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (track !== 'party_primary' || on < SERVED_FROM) {
    return null;
  }
  if (officeTypeId === 'party-precinct-committee') {
    return PRECINCT_PLAN;
  }
  if (officeTypeId === 'party-committee') {
    return STATE_COMMITTEE_PLAN;
  }
  return null;
}

export const flPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [FL_PARTY_EXECUTIVE_COMMITTEE],
  trackSets: [FL_PARTY_EXECUTIVE_COMMITTEE],
  runPlanOfficeTypes: [...PARTY_OFFICE_TYPES],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
