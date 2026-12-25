// Michigan's party family part (D-318, D-950): the delegates to each party's county convention
// ("precinct delegates"), elected by the party's voters in each precinct at the August primary of
// every even-numbered year (MCL 168.623a(5)). The primary elects them (D-329): the county clerk
// canvasses the delegate ballots and notifies the successful candidates (MCL 168.625). A candidate
// files an affidavit of identity with the county clerk by 4 p.m. on the thirteenth Tuesday before the
// primary, with no petition and no fee (MCL 168.624(2)), and may withdraw within 72 hours after that
// hour (MCL 168.624a(2)). A write-in candidate files a declaration of intent with the county clerk by
// 4 p.m. on the Friday before the primary, or with the precinct's board of election inspectors before
// the polls close (MCL 168.737a(3)). The two parties that hold the August primary are the ones the
// Bureau of Elections' calendars name; the others nominate by caucus or convention.
import type { StateRulesPart } from '../../compose.ts';
import { openingNotSet } from '../../opening.ts';
import {
  MONDAY,
  TUESDAY,
  addDays,
  daysBefore,
  firstWeekdayAfter,
  nthWeekdayOfMonth,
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
import { writeInPlan } from './write-in-plan.ts';

const STATE = 'MI';

/** The precinct delegates: each party's August primary of every even-numbered year. */
export const MI_PARTY_PRECINCT_DELEGATE = 'mi_party_precinct_delegate';

/** The parties that elect precinct delegates on their August primary ballot. */
export const MI_PARTY_PRIMARY_PARTIES = ['democratic', 'republican'] as const;

/** The office type whose run plan the part answers. */
export const PARTY_OFFICE_TYPE = 'party-precinct-committee';

/** The first year the part serves: the earliest published calendar its fixtures reproduce. */
export const FIRST_SERVED_YEAR = 2022;
const LAST_SERVED_YEAR = 2100;
const SERVED_FROM: IsoDate = `${String(FIRST_SERVED_YEAR)}-01-01`;

const AUGUST = 8;
/** Thirteen Tuesdays before the primary, a Tuesday. */
const THIRTEEN_TUESDAYS = 91;
/** 72 hours after 4 p.m. of the last day to file. */
const WITHDRAWAL_DAYS_AFTER = 3;
/** The Friday immediately before a Tuesday election. */
const FRIDAY_BEFORE = 4;
/** The county clerk notifies each delegate elected no later than 7 days after the primary. */
const NOTICE_DAYS_AFTER = 7;
const FOUR_PM = '16:00';

const MCL = (section: string): string =>
  `https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-${section}`;

function cite(citation: string, sourceUrl: string, quote: string): Citation {
  return { citation, sourceUrl, quote, validFrom: SERVED_FROM, validTo: null };
}

function computed<T>(value: T, citation: Citation): Computed<T> {
  return { value, citation };
}

/** The August primary's date (MCL 168.534). */
export const PRIMARY_DAY = cite(
  'MCL 168.534',
  MCL('168-534'),
  'A general primary of all political parties except as provided in sections 532 and 685 must be held in every election precinct in this state on the Tuesday after the first Monday in August before every general November election',
);
/** The delegates are elected at the August primary of every even-numbered year. */
export const DELEGATES_ELECTED = cite(
  'MCL 168.623a(5)',
  MCL('168-623a'),
  'As many delegates in each precinct as a political party is entitled to according to the certificate authorized by the chairperson of the county committee or the board of election commissioners shall be elected at the August primary in even numbered years by direct vote of the registered electors of each political party in the county.',
);
/** The affidavit of identity, filed with the county clerk; its deadline and hour. */
export const AFFIDAVIT = cite(
  'MCL 168.624(2)',
  MCL('168-624'),
  'A candidate must file an affidavit of identity as prescribed in section 558(1) with the county clerk of the county in which the candidate resides. A county clerk shall receive affidavits of identity under this section up to 4 p.m. on the thirteenth Tuesday before the time designated for holding a primary election in the county.',
);
/** The candidate's qualifications: a registered elector residing in the precinct. */
export const QUALIFICATIONS = cite(
  'MCL 168.624(2)',
  MCL('168-624'),
  'A candidate for delegate to the county or district conventions of a political party shall be a qualified and registered elector residing within, as well as having his or her actual bona fide residence within, the election precinct for which he or she desires to become a candidate on the filing deadline.',
);
/** The withdrawal: within 72 hours after 4 p.m. of the last day to file. */
export const WITHDRAWAL = cite(
  'MCL 168.624a(2)',
  MCL('168-624a'),
  'An individual who has filed an affidavit of identity for precinct delegate may withdraw his or her name from the ballot by filing a statement of withdrawal with the county clerk within 72 hours after 4 p.m. of the last day to file for the office of precinct delegate.',
);
/** A precinct delegate's write-in declaration of intent. */
export const WRITE_IN = cite(
  'MCL 168.737a(3)',
  MCL('168-737a'),
  'A write-in candidate for precinct delegate shall file a declaration of intent to be a write-in candidate with the county clerk of the county in which that precinct is located on or before 4 p.m. on the Friday immediately before the election or with the board of election inspectors in the appropriate precinct before the close of the polls on election day.',
);
/** The county clerk notifies each delegate elected within 7 days after the primary. */
export const DELEGATES_NOTIFIED = cite(
  'MCL 168.608(3)',
  MCL('168-608'),
  'No later than 7 days following the primary election, the county clerk shall notify each delegate elected of his or her election as delegate.',
);

function assertServed(year: number): void {
  if (!Number.isInteger(year) || year < FIRST_SERVED_YEAR || year > LAST_SERVED_YEAR) {
    throw new RangeError(`${STATE} party: no rules for ${String(year)}`);
  }
}

function assertSchedule(office: OfficeRef): void {
  if (office.schedule !== MI_PARTY_PRECINCT_DELEGATE) {
    throw new RangeError(`${STATE} party: unknown schedule ${office.schedule}`);
  }
}

function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

/** The August primary: the Tuesday after the first Monday in August (MCL 168.534). */
export function miPartyPrimary(year: number): IsoDate {
  return firstWeekdayAfter(nthWeekdayOfMonth(year, AUGUST, MONDAY, 1), TUESDAY);
}

function contests(office: OfficeRef, year: number): readonly ContestOut[] {
  assertSchedule(office);
  assertServed(year);
  if (year % 2 !== 0) {
    return [];
  }
  const primary = miPartyPrimary(year);
  return MI_PARTY_PRIMARY_PARTIES.map((party) => ({
    date: primary,
    kind: 'primary',
    party,
    dateCitation: PRIMARY_DAY,
    electsOutright: true,
  }));
}

function isPrimary(contest: ContestRef): boolean {
  return contest.kind === 'primary' && contest.date === miPartyPrimary(yearOf(contest.date));
}

/**
 * The affidavit of identity: by 4 p.m. on the thirteenth Tuesday before the primary. A primary on 2
 * to 8 August puts it on a Tuesday from 3 to 9 May, and the withdrawal on the Friday after, 6 to 12
 * May; no legal holiday falls on those days, so no rollover rule moves them.
 */
function affidavitTrack(primary: IsoDate): TrackOut {
  const closesOn = daysBefore(primary, THIRTEEN_TUESDAYS);
  return {
    track: 'party_primary',
    opensOn: openingNotSet(AFFIDAVIT, '2026-12-24', [AFFIDAVIT.citation]),
    closesOn: computed(closesOn, AFFIDAVIT),
    closesTime: computed(FOUR_PM, AFFIDAVIT),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, AFFIDAVIT),
    signatures: computed({ kind: 'none' }, AFFIDAVIT),
    alternatives: [],
    whereToFile: computed(
      'the county clerk of the county in which the candidate resides',
      AFFIDAVIT,
    ),
    withdrawalDeadline: computed(addDays(closesOn, WITHDRAWAL_DAYS_AFTER), WITHDRAWAL),
  };
}

/**
 * The write-in declaration of intent: by 4 p.m. on the Friday before the primary, a Friday from 29
 * July to 4 August, which no legal holiday reaches. The section also lets the candidate file with
 * the precinct's board on election day; the earlier day is the deadline given, so days left are
 * never overstated.
 */
function writeInTrack(primary: IsoDate): TrackOut {
  return {
    track: 'write_in',
    opensOn: openingNotSet(WRITE_IN, '2026-12-24', [WRITE_IN.citation]),
    closesOn: computed(daysBefore(primary, FRIDAY_BEFORE), WRITE_IN),
    closesTime: computed(FOUR_PM, WRITE_IN),
    petitionOpens: null,
    petitionDue: null,
    fee: computed({ kind: 'none' }, WRITE_IN),
    signatures: computed({ kind: 'none' }, WRITE_IN),
    alternatives: [],
    whereToFile: computed(
      'the county clerk of the county in which the precinct is located',
      WRITE_IN,
    ),
    withdrawalDeadline: null,
  };
}

function filingTracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  if (office.trackSet !== MI_PARTY_PRECINCT_DELEGATE) {
    throw new RangeError(`${STATE} party: unknown track set ${office.trackSet}`);
  }
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest) || yearOf(contest.date) % 2 !== 0) {
    return [];
  }
  return [affidavitTrack(contest.date), writeInTrack(contest.date)];
}

/** The county clerk's notice to the delegates elected, 7 days after the primary (MCL 168.608(3)). */
function certificationDate(office: OfficeRef, contest: ContestRef): Computed<IsoDate> | null {
  assertSchedule(office);
  assertServed(yearOf(contest.date));
  if (!isPrimary(contest) || yearOf(contest.date) % 2 !== 0) {
    return null;
  }
  return computed(addDays(contest.date, NOTICE_DAYS_AFTER), DELEGATES_NOTIFIED);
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
 * The run plan of a precinct delegate candidate: the seven generic steps with their generic `when`,
 * anchors and form kinds; the affidavit of identity is the paper. No campaign finance registration
 * rule for the office was read, so no `register_committee` step is added.
 */
const PRECINCT_DELEGATE_PLAN: RunPlanTemplate = {
  state: STATE,
  validFrom: SERVED_FROM,
  steps: [
    step('check_eligibility', 'always', null, [], noteOf(QUALIFICATIONS)),
    step('choose_ballot_line', 'partisan', null, []),
    step('collect_signatures', 'signatures', 'petition_due', ['petition']),
    step('prepare_declaration', 'always', 'closes_on', ['declaration'], noteOf(AFFIDAVIT)),
    step('pay_filing_fee', 'fee', 'closes_on', []),
    step('file_paperwork', 'always', 'closes_on', []),
    step('confirm_on_ballot', 'always', null, []),
  ],
  notarizationCents: null,
  requiredAdsCents: null,
  campaignFundsChildcare: null,
};

function runPlan(
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (officeTypeId !== PARTY_OFFICE_TYPE || on < SERVED_FROM) {
    return null;
  }
  if (track === 'write_in') {
    return writeInPlan(WRITE_IN, QUALIFICATIONS);
  }
  return track === 'party_primary' ? PRECINCT_DELEGATE_PLAN : null;
}

export const miPartyPart: StateRulesPart = {
  family: 'party',
  schedules: [MI_PARTY_PRECINCT_DELEGATE],
  trackSets: [MI_PARTY_PRECINCT_DELEGATE],
  runPlanOfficeTypes: [PARTY_OFFICE_TYPE],
  contests: ({ office, year }) => contests(office, year),
  filingTracks: ({ office, contest }) => filingTracks(office, contest),
  certificationDate: ({ office, contest }) => certificationDate(office, contest),
  runPlan,
};
