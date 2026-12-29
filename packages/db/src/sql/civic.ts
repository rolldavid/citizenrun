import { and, asc, eq, isNull, or, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { BuildAliasTable } from 'drizzle-orm/pg-core';
import {
  assertNever,
  daysUntil,
  ELECTORAL_OFFICE_TYPES,
  FALLBACK_TIME_ZONE,
  IMPACT_WEIGHT_OTHER,
  IMPACT_WEIGHT_STARRED,
  roundHalfAwayFromZero,
} from '@citizenrun/shared';
import type {
  Confidence,
  ElectionKind,
  Electorate,
  FitsDayJob,
  JurisdictionKind,
  Level,
  PartySelection,
  PayKind,
  PayMaxPeriod,
  PayPeriod,
  WindowConflicts,
  WindowTrack,
} from '@citizenrun/shared';
import type { Db, Tx } from '../client.ts';
import { createFlagReader } from '../flags.ts';
import { users } from '../schema/accounts.ts';
import { forms, offices } from '../schema/civic.ts';
import type { elections, FormRow } from '../schema/civic.ts';
import type { districts, jurisdictions } from '../schema/geo.ts';
import type { people } from '../schema/people.ts';
import { declarations } from '../schema/social.ts';
import { electionStandsSql, governmentEndedOnSql } from './ended-government.ts';
import { endedTermSql, officeTodaySql } from './ended-term.ts';
import { opportunitySql, overallSql, personalImpactSql, singleIssueImpactSql } from './impact.ts';
import { votesWithinSql } from './next-votes.ts';
import { officeZoneSql } from './office-zone.ts';
import { openOfficeIdsSql, openOfficesSql, openSeatSql } from './open-seat.ts';
import type { OpenSeatReason } from './open-seat.ts';
import { recordsLiveOfficeIds } from './record-surface.ts';
import { closestContestSql, wholeElectorateSql } from './result-seat.ts';
import { withBoundedReads } from './search.ts';
import { seatsKnownSql } from './seats-known.ts';
import { personTakenDown } from './taken-down.ts';
import { visibleUser } from './visibility.ts';

// The query helpers of A4: a list of civic rows leaves retired rows out. Each is built from the
// columns of the table or alias it is given, so `alias(offices, 'o')` gets `"o"."retired_at"`.
// No helper filters `placeholder`. On this Drizzle line an alias has a type of its own, so each
// table type admits the table and its aliases.

export type JurisdictionsTable =
  typeof jurisdictions | BuildAliasTable<typeof jurisdictions, string>;
export type DistrictsTable = typeof districts | BuildAliasTable<typeof districts, string>;
export type OfficesTable = typeof offices | BuildAliasTable<typeof offices, string>;
export type ElectionsTable = typeof elections | BuildAliasTable<typeof elections, string>;
export type PeopleTable = typeof people | BuildAliasTable<typeof people, string>;

/** retired_at is null on the given jurisdictions table or alias. */
export function activeJurisdictions(j: JurisdictionsTable): SQL {
  return sql`${j.retiredAt} is null`;
}

/** retired_at is null on the given districts table or alias. */
export function activeDistricts(d: DistrictsTable): SQL {
  return sql`${d.retiredAt} is null`;
}

/** retired_at is null on the given offices table or alias. */
export function activeOffices(o: OfficesTable): SQL {
  return sql`${o.retiredAt} is null`;
}

/** retired_at is null on the given elections table or alias. */
export function activeElections(e: ElectionsTable): SQL {
  return sql`${e.retiredAt} is null`;
}

/** retired_at is null, merged_into is null, not roster_only (D-316) and under no takedown (D-1124). */
export function activePeople(p: PeopleTable): SQL {
  return sql`(${p.retiredAt} is null and ${p.mergedInto} is null and not ${p.rosterOnly}
    and not ${personTakenDown(sql`${p.id}`)})`;
}

/**
 * The dates of the filing tracks of the election on row `e`, by which a dispute is told to be about
 * the main day or not; null where its sources agree, which reads no track.
 */
export function windowTracksSql(e: string): SQL {
  const row = sql.raw(e);
  // index: filing_tracks_track_key
  return sql`case when ${row}.deadline_conflict is not null then (
    select jsonb_agg(jsonb_build_object('track', wt.track, 'opensOn', wt.opens_on,
                                        'closesOn', wt.closes_on,
                                        'closesTime', to_char(wt.closes_time, 'HH24:MI'),
                                        'petitionDue', wt.petition_due) order by wt.track)
    from filing_tracks wt where wt.election_id = ${row}.id) end`;
}

// ---------------------------------------------------------------------------------------------------
// L-office-summary

/** One next-election candidate of an office as the statement returns it (snake_case, dates as text). */
export type OfficeElectionCandidateRow = {
  id: string;
  election_date: string;
  kind: ElectionKind;
  party: string | null;
  filing_opens: string | null;
  filing_deadline: string | null;
  /** 'HH:MM'. */
  filing_deadline_time: string | null;
  /** What the election's sources disagree on, as stored. */
  deadline_conflict: WindowConflicts;
  /** The dates of the election's tracks (windowTracksSql); null where its sources agree. */
  window_tracks: WindowTrack[] | null;
  /** The headline track's stored proof, or null when the election has no deadline or no such track. */
  proof: unknown;
  /** The headline track's opens_on; null with no headline track. */
  headline_opens_on: string | null;
  /** The law names no first day to file on a track that closes on the headline date; null with no headline track. */
  headline_opening_not_set: boolean | null;
  /** The headline track's fee_cents (L-office-summary step 8c); null with no headline track. */
  headline_fee_cents: number | null;
  /** The headline track's signatures; null with no headline track. */
  headline_signatures: number | null;
  /** The headline track's where_to_file; null with no headline track. */
  headline_where_to_file: string | null;
};

/** The OfficeSummary columns of one office, numbers as numbers, dates as `YYYY-MM-DD`, instants as ISO UTC. */
export type OfficeSummaryRow = {
  id: string;
  slug: string;
  title: string;
  officeTypeId: string;
  level: Level;
  electorate: Electorate;
  state: string;
  placeholder: boolean;
  completeness: 'complete' | 'partial' | 'minimal' | null;
  partisan: boolean | null;
  partySelection: PartySelection | null;
  seats: number;
  /** False when `seats` states nothing (D-1111): seatsKnownSql. */
  seatsKnown: boolean;
  bodySize: number | null;
  seatsUpNext: number | null;
  vacantSeatsUpNext: number | null;
  payAnnualCents: number | null;
  payKind: PayKind | null;
  payAmountCents: number | null;
  payPeriod: PayPeriod | null;
  /** offices.pay_max_cents: a statutory maximum, never pay (D-942). */
  payMaxCents: number | null;
  payMaxPeriod: PayMaxPeriod | null;
  payMaxAnnualCents: number | null;
  /** offices.pay_min_cents: a statutory minimum, shown and never pay: no sort or filter reads it (D-1111). */
  payMinCents: number | null;
  payMinPeriod: PayMaxPeriod | null;
  payMinAnnualCents: number | null;
  hoursPerWeek: number | null;
  fitsDayJob: FitsDayJob | null;
  fullTime: boolean | null;
  signaturesRequired: number | null;
  filingFeeCents: number | null;
  costToRunCents: number | null;
  ease: number | null;
  easeConfidence: Confidence | null;
  votesToWin: number | null;
  votesLow: number | null;
  votesHigh: number | null;
  votesEstimated: boolean | null;
  /** offices.field_meta as stored. */
  fieldMeta: unknown;
  retiredAt: string | null;
  /** The last day of the office's government, once it has ended (D-1111); else null. */
  endedOn: string | null;
  nextElectionId: string | null;
  jurisdictionId: string;
  jurisdictionName: string;
  jurisdictionKind: JurisdictionKind;
  jurisdictionState: string;
  jurisdictionWebsite: string | null;
  jurisdictionTimezone: string | null;
  districtId: string;
  districtTileId: number;
  districtName: string;
  districtLevel: Level;
  districtGeometryQuality: 'exact' | 'parent_fallback' | 'county_approx';
  districtOutlineSvg: string | null;
  districtOutlineBbox: number[] | null;
  /** The viewer has at least one user_issues row; false for a null viewer. */
  hasIssues: boolean;
  /** The viewer's issue ids, starred first, then issues.sort (step 8c, the win line's record item); [] for a null viewer. */
  viewerIssueIds: string[];
  /** `personal` when the viewer has a user_issues row, else `single_issue` (L-impact-office rule 2). */
  impactMode: 'personal' | 'single_issue';
  /** The viewer's Impact, unrounded (L-impact-sql or its single-issue form); null when the office is not scored. Never sent. */
  impactExact: number | null;
  /** Impact × ease ÷ 100, unrounded; null when either is null. Never sent. */
  opportunityExact: number | null;
  /** impactExact as sent: rounded half away from zero (PB-04, L-rounding). */
  impact: number | null;
  /** opportunityExact as sent. */
  opportunity: number | null;
  /** L-overall: opportunityExact × pay_factor × confidence_factor, unrounded; null when any is null. Never sent. */
  overallExact: number | null;
  /** overallExact as sent: rounded half away from zero (L-rounding). */
  overall: number | null;
  /** offices.pay_sort_cents and pay_sort_basis (L-pay-rank); null before J-score.offices writes them. */
  paySortCents: number | null;
  /** offices.term_years: with the pay shown, the pay of one term. */
  termYears: number | null;
  paySortBasis: 'annual' | 'up_to' | null;
  /** offices.pay_factor, confidence_factor, relevance_basis, retention_only as J-score.offices stored them. */
  payFactor: number | null;
  confidenceFactor: number | null;
  relevanceBasis: 'quoted' | 'record_activity' | 'default' | null;
  retentionOnly: boolean | null;
  /** offices.record_activity: the body-level roll-call count (D-948); null when not known. */
  recordActivity: number | null;
  /** Single-issue mode: the given issue, else the office's strongest; null in personal mode. */
  impactIssueId: string | null;
  /** Single-issue mode: the issue of impactIssueId when the office's relevance for it is above 0; null in personal mode. */
  singleIssueHeadlineId: string | null;
  /** The stored next election alone, or the candidates of the two uncertain days and the first certain one. */
  electionCandidates: OfficeElectionCandidateRow[];
  /** The latest election_date of the office's non-retired elections. */
  lastElectionDate: string | null;
  /** The elections still to come whose day a source states, the soonest first, each with the stored proof of its day. */
  comingElections: { electionDate: string; kind: ElectionKind; proof: unknown }[];
  following: boolean;
  bookmarked: boolean;
  /** The viewer's open declaration on the office (`declarations_one_open`); null for a null viewer. */
  viewerDeclarationId: string | null;
  /** At most three issue chips, in chip order. */
  issues: { issueId: string; relevance: 1 | 2 | 3 }[];
  /** The office's issue with the highest relevance, ties by issues.sort (PB-06). */
  strongestIssueId: string | null;
  /** The viewer's issue with the largest weighted relevance; null for a viewer with none. */
  headlineIssueId: string | null;
  /** The featured officeholder's person id, before the person is resolved. */
  featuredPersonId: string | null;
  featuredHolderSince: string | null;
  /** officeholders.term_end of the featured holder. */
  featuredHolderTermEnd: string | null;
  /** The day the featured holder's term ended by law, for the days the holder is still shown (D-1111); else null. */
  featuredHolderTermEndedOn: string | null;
  /** officeholders.field_meta of the featured holder as stored (the proof of since and term_end); null with no holder. */
  featuredHolderFieldMeta: unknown;
  /** officeholders.cash_on_hand_cents of the featured holder; null with no holder or when not known. */
  featuredHolderCashOnHandCents: number | null;
  /** officeholders.cash_as_of of the featured holder. */
  featuredHolderCashAsOf: string | null;
  /**
   * The featured holder as read, kept when step 8 removes a live body's featured officeholder: the
   * holder up next the win line's money and record items name (12c 13.1: L-22 takes the portrait
   * off the card, which still carries those items, D-948). Null with no featured holder.
   */
  winLineHolder: {
    personId: string;
    cashOnHandCents: number | null;
    cashAsOf: string | null;
  } | null;
  /** Why the seat up next is known to be open (openSeatSql); null where it is not known to be. */
  openSeat: OpenSeatReason | null;
  /** The newest general result (step 8b): results.id, or null when the office has none; every lastResult column is then null. */
  lastResultId: string | null;
  lastResultElectionDate: string | null;
  lastResultTotalVotes: number | null;
  lastResultWinnerVotes: number | null;
  lastResultMarginVotes: number | null;
  lastResultContested: boolean | null;
  lastResultCandidates:
    { name: string; party: string | null; votes: number; winner: boolean }[] | null;
  /** results.no_vote as it is stored; null while the table has no such column. */
  lastResultNoVote: unknown;
  lastResultCertified: boolean | null;
  lastResultSourceUrl: string | null;
  lastResultCheckedAt: string | null;
  /** The denominator's basis (step 8b, D-942): a registration row, the district's adults, or null when neither is known or there is no last result. */
  lastResultTurnoutBasis: 'registered' | 'adults' | null;
  /** The registration row's count, or districts.population_18 above 0; null with the basis. */
  lastResultTurnoutDenominator: number | null;
  /** The registration row's as_of; null for adults. */
  lastResultTurnoutAsOf: string | null;
  /** field_meta.population_18.population_year for adults; null for registered. */
  lastResultTurnoutPopulationYear: number | null;
  /** The registration row's source_url, or field_meta.population_18.source_url for adults. */
  lastResultTurnoutSourceUrl: string | null;
  /** The second registration row when its basis differs, it is dated within 7 days and its count is more than 2% apart (D-944). */
  lastResultTurnoutConflict: TurnoutRegistration | null;
  /** The denominator's as-of instant: the registration row's checked_at, or field_meta.population_18.checked_at for adults. */
  lastResultTurnoutCheckedAt: string | null;
  /**
   * A second source disagrees on the newest general (step 8c, D-944). `results` holds no conflict
   * marker of its own (two sources' result totals are compared in the pipeline's reports), so this
   * is false.
   */
  lastResultConflict: boolean;
  /** The newest retention result (step 8c): results.id, or null when the office has none; every retention column is then null. */
  retentionResultId: string | null;
  retentionElectionDate: string | null;
  retentionYesVotes: number | null;
  retentionNoVotes: number | null;
  retentionTotalVotes: number | null;
  retentionCertified: boolean | null;
  /** results.retained: the outcome under the state's cited threshold (D-1049); null when not stated. */
  retentionRetained: boolean | null;
  retentionSourceUrl: string | null;
  retentionCheckedAt: string | null;
  /** The retention result's turnout denominator, read as step 8b reads the general's. */
  retentionTurnoutBasis: 'registered' | 'adults' | null;
  retentionTurnoutDenominator: number | null;
  retentionTurnoutSourceUrl: string | null;
  /** The second count, as lastResultTurnoutConflict: no exact share of either is stated. */
  retentionTurnoutConflict: TurnoutRegistration | null;
  retentionTurnoutCheckedAt: string | null;
  /** The President and the Vice President only (D-943); null on every other office. The date of offices.next_election_id. */
  electoralElectionDate: string | null;
  /** The sum of electoral_votes of the contests of offices.next_election_id; null when it has none. */
  electoralTotalElectors: number | null;
  /** The newest election_date whose contests record electoral votes; null when none does. */
  electoralLastElectionDate: string | null;
  /** That election's contests in state then unit order: `{ state, unit, candidates, source_url, checked_at }` with candidates as stored. */
  electoralLastContests: unknown;
};

/** One district_registrations row as step 8b reads it. */
export type TurnoutRegistration = {
  registered: number;
  basis: 'state_statistics' | 'eavs';
  asOf: string;
  sourceUrl: string;
  /** The row's checked_at, ISO UTC. */
  checkedAt: string;
};

/** The turnout columns of a row (step 8b). */
export type TurnoutDenominator = Pick<
  OfficeSummaryRow,
  | 'lastResultTurnoutBasis'
  | 'lastResultTurnoutDenominator'
  | 'lastResultTurnoutAsOf'
  | 'lastResultTurnoutPopulationYear'
  | 'lastResultTurnoutSourceUrl'
  | 'lastResultTurnoutConflict'
  | 'lastResultTurnoutCheckedAt'
>;

/** Registration counts dated this many days or fewer before the election are its count (D-942). */
export const TURNOUT_REGISTRATION_WINDOW_DAYS = 92;
/** Two counts of other bases dated this many days apart or fewer are compared (D-944). */
export const TURNOUT_CONFLICT_DAYS = 7;

const NO_TURNOUT: TurnoutDenominator = {
  lastResultTurnoutBasis: null,
  lastResultTurnoutDenominator: null,
  lastResultTurnoutAsOf: null,
  lastResultTurnoutPopulationYear: null,
  lastResultTurnoutSourceUrl: null,
  lastResultTurnoutConflict: null,
  lastResultTurnoutCheckedAt: null,
};

/** Whole days from `earlier` to `later`, both `YYYY-MM-DD`, through the one day count. */
function daysBetween(later: string, earlier: string): number {
  return daysUntil(later, 'UTC', new Date(`${earlier}T12:00:00.000Z`));
}

/**
 * The turnout denominator of a last result (L-office-summary step 8b, D-942, D-944). `registrations`
 * are the at most two rows of the window, newest first and a state count before an EAVS count of one
 * date. The first is the denominator; the second is the conflict when its basis differs, it is dated
 * within 7 days of the first and the counts differ by more than 2% of the first. With no row, the
 * district's adults above 0; else nothing is known.
 */
export function turnoutDenominatorOf(input: {
  hasLastResult: boolean;
  registrations: readonly TurnoutRegistration[];
  population18: number | null;
  population18SourceUrl: string | null;
  population18Year: number | null;
  population18CheckedAt: string | null;
}): TurnoutDenominator {
  if (!input.hasLastResult) {
    return NO_TURNOUT;
  }
  const [first, second] = input.registrations;
  if (first !== undefined) {
    const conflict =
      second !== undefined &&
      second.basis !== first.basis &&
      Math.abs(daysBetween(first.asOf, second.asOf)) <= TURNOUT_CONFLICT_DAYS &&
      // More than 2% apart, in integers: 50 x |difference| above the first count.
      50 * Math.abs(first.registered - second.registered) > first.registered
        ? second
        : null;
    return {
      lastResultTurnoutBasis: 'registered',
      lastResultTurnoutDenominator: first.registered,
      lastResultTurnoutAsOf: first.asOf,
      lastResultTurnoutPopulationYear: null,
      lastResultTurnoutSourceUrl: first.sourceUrl,
      lastResultTurnoutConflict: conflict,
      lastResultTurnoutCheckedAt: first.checkedAt,
    };
  }
  if (input.population18 !== null && input.population18 > 0) {
    return {
      lastResultTurnoutBasis: 'adults',
      lastResultTurnoutDenominator: input.population18,
      lastResultTurnoutAsOf: null,
      lastResultTurnoutPopulationYear: input.population18Year,
      lastResultTurnoutSourceUrl: input.population18SourceUrl,
      lastResultTurnoutConflict: null,
      lastResultTurnoutCheckedAt: input.population18CheckedAt,
    };
  }
  return NO_TURNOUT;
}

type NumericText = string | number;

/** The step 8b registration rows as the statement returns them (jsonb). */
type StoredTurnoutRegistration = {
  registered: number;
  basis: string;
  as_of: string;
  source_url: string;
  checked_at: string;
};

function toTurnoutRegistrations(value: StoredTurnoutRegistration[] | null): TurnoutRegistration[] {
  return (value ?? []).map((item) => {
    if (
      !Number.isSafeInteger(item.registered) ||
      (item.basis !== 'state_statistics' && item.basis !== 'eavs') ||
      typeof item.as_of !== 'string' ||
      typeof item.source_url !== 'string' ||
      typeof item.checked_at !== 'string'
    ) {
      throw new RangeError('A registration row is not in the stored shape.');
    }
    return {
      registered: item.registered,
      basis: item.basis,
      asOf: item.as_of,
      sourceUrl: item.source_url,
      checkedAt: item.checked_at,
    };
  });
}

// The columns node-pg returns as text (bigint, numeric, jsonb ->>), converted once here.
type OfficeSummaryDbRow = Omit<
  OfficeSummaryRow,
  | 'payAnnualCents'
  | 'payAmountCents'
  | 'payMaxCents'
  | 'payMaxAnnualCents'
  | 'payMinCents'
  | 'payMinAnnualCents'
  | 'hoursPerWeek'
  | 'termYears'
  | 'filingFeeCents'
  | 'costToRunCents'
  | 'ease'
  | 'impactExact'
  | 'opportunityExact'
  | 'impact'
  | 'opportunity'
  | 'overallExact'
  | 'overall'
  | 'paySortCents'
  | 'payFactor'
  | 'confidenceFactor'
  | 'districtTileId'
  | 'districtOutlineBbox'
  | 'featuredHolderCashOnHandCents'
  | 'winLineHolder'
  | 'lastResultConflict'
  | keyof TurnoutDenominator
  | 'retentionTurnoutBasis'
  | 'retentionTurnoutDenominator'
  | 'retentionTurnoutSourceUrl'
  | 'retentionTurnoutConflict'
  | 'retentionTurnoutCheckedAt'
> & {
  payAnnualCents: NumericText | null;
  payAmountCents: NumericText | null;
  payMaxCents: NumericText | null;
  payMaxAnnualCents: NumericText | null;
  payMinCents: NumericText | null;
  payMinAnnualCents: NumericText | null;
  hoursPerWeek: NumericText | null;
  termYears: NumericText | null;
  filingFeeCents: NumericText | null;
  costToRunCents: NumericText | null;
  ease: NumericText | null;
  impactExact: NumericText | null;
  opportunityExact: NumericText | null;
  overallExact: NumericText | null;
  paySortCents: NumericText | null;
  payFactor: NumericText | null;
  confidenceFactor: NumericText | null;
  districtTileId: NumericText;
  districtOutlineBbox: NumericText[] | null;
  featuredHolderCashOnHandCents: NumericText | null;
  /** False where the result is of a seat that not every voter of the office may have voted on. */
  lastResultWholeElectorate: boolean | null;
  retentionWholeElectorate: boolean | null;
  turnoutRegistrations: StoredTurnoutRegistration[] | null;
  retentionRegistrations: StoredTurnoutRegistration[] | null;
  districtPopulation18: number | null;
  districtPopulation18SourceUrl: string | null;
  /** The stored population_year (jsonb), checked to be a whole number before it is used. */
  districtPopulation18Year: unknown;
  /** The stored checked_at of population_18 (jsonb text). */
  districtPopulation18CheckedAt: string | null;
};

function toNumber(value: NumericText): number {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    throw new RangeError('A numeric column is not a finite number.');
  }
  return n;
}

function toSafeInteger(value: NumericText): number {
  const n = Number(value);
  if (!Number.isSafeInteger(n)) {
    throw new RangeError('An integer column is not a safe integer.');
  }
  return n;
}

function nullable<T>(value: NumericText | null, convert: (v: NumericText) => T): T | null {
  return value === null ? null : convert(value);
}

/** An instant column as ISO 8601 UTC with milliseconds and Z, the wire form. */
function isoInstant(column: SQL): SQL {
  return sql`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
}

/**
 * The at most two district_registrations rows of the turnout window before `electionDate` (step
 * 8b), newest first and a state count before an EAVS count of one date, as one jsonb array; null
 * when there are none. Read inside the statement, where `o` is the office.
 */
function registrationsSql(electionDate: SQL): SQL {
  return sql`select jsonb_agg(jsonb_build_object(
                   'registered', x.registered,
                   'basis', x.basis,
                   'as_of', x.as_of,
                   'source_url', x.source_url,
                   'checked_at', ${isoInstant(sql`x.checked_at`)})
                 order by x.as_of desc, (x.basis = 'state_statistics') desc) as registrations
          from (
            select dr.registered, dr.basis, dr.as_of, dr.source_url, dr.checked_at
            from district_registrations dr
            where dr.district_id = o.district_id and dr.retired_at is null
              and dr.as_of between ${electionDate} - ${TURNOUT_REGISTRATION_WINDOW_DAYS}::int
                               and ${electionDate}
            order by dr.as_of desc, (dr.basis = 'state_statistics') desc
            limit 2
          ) x`;
}

/** The OfficeSummary columns of the given offices in one statement, with the viewer's flags; rows in no particular order. */
export async function officeSummaryRows(
  db: Db | Tx,
  input: {
    officeIds: readonly string[];
    viewerId: string | null;
    /** The issue of single-issue Impact (L-impact-office rule 3); null takes the office's strongest. */
    singleIssueId: string | null;
    todayPagoPago: string;
    /** Counts the days since a holder's term ended, on each office's own day (D-1111). */
    now: Date;
  },
): Promise<OfficeSummaryRow[]> {
  const { officeIds, viewerId, singleIssueId, todayPagoPago } = input;
  if (officeIds.length === 0) {
    return [];
  }
  const viewer = sql`${viewerId}::uuid`;
  const today = sql`${todayPagoPago}::date`;
  const single = sql`${singleIssueId}::text`;
  // L-office-summary step 2: the mode is read once per statement (vi); a null viewer is single-issue.
  const singleImpact = singleIssueImpactSql('o', 'oi1');
  const impact =
    viewerId === null
      ? singleImpact
      : sql`(case when vi.has_issues then ${personalImpactSql(viewerId, 'o')} else ${singleImpact} end)`;
  // A single-seat office: seats = 1 and body_size null or 1 (L-holders-up-next), never one whose
  // number of seats is not known (D-1111).
  const singleSeat = sql`(${seatsKnownSql('o')} and o.seats = 1 and (o.body_size is null or o.body_size = 1))`;
  // D-1111: a holder whose term ended is featured with the mark, after every holder in their term
  // (D-1114), and then no longer; what such a holder said of the race for the next term no longer
  // opens the seat.
  const officeToday = officeTodaySql(sql`j.timezone`, input.now);
  const ended = endedTermSql('oh', officeToday);
  // D-1111: a government that ended has no holder to feature and no seat to call open, and no
  // election after its last day is one of its own.
  const governmentEndedOn = governmentEndedOnSql('j', officeToday);
  const stands = sql`(${governmentEndedOn}) is null`;
  // The Pago Pago date keeps every deadline still open somewhere, and a day its sources differ on may
  // be a later one; the exact test is pickNextElection's, in the jurisdiction's zone. A runoff or a retention is never fileable
  // (L-target-election rule 1).
  const stillOpen = sql`e.kind not in ('primary_runoff', 'general_runoff', 'retention')
      and ${electionStandsSql('e', 'j')}
      and (e.filing_deadline >= ${today}
           or ((e.filing_deadline is null or e.deadline_conflict is not null)
               and e.election_date > ${today}))`;
  // L-office-summary step 4: the viewer's open declaration gives running and declarationId.
  // index: declarations_one_open
  const viewerDeclaration =
    viewerId === null
      ? sql`null::uuid`
      : sql`(select dc.id from declarations dc
              where dc.user_id = ${viewer} and dc.office_id = o.id and dc.ended_at is null)`;
  // index: offices_pkey, office_types_pkey, jurisdictions_pkey, districts_pkey
  // index: elections_contest_key (office prefix), filing_tracks_track_key (election prefix)
  // index: follows_pkey, bookmarks_pkey, declarations_one_open, office_issues_pkey, user_issues_pkey
  // index: officeholders_office, people_pkey
  // index: results_contest_key (office prefix), L-office-summary step 8b
  // index: district_registrations_district, L-office-summary step 8b (turnout)
  // index: results_contest_key (office prefix), L-office-summary step 8c (retention)
  // index: elections_pkey, elector_contests_election, elector_contests_contest_key (office prefix)
  // The electoral figures are read only for the President's and the Vice President's offices (D-943).
  const electoral = sql`o.office_type_id = any(${sql.param([...ELECTORAL_OFFICE_TYPES])}::text[])`;
  const rows = await db.execute<OfficeSummaryDbRow>(
    sql`with vi as (
          select exists (select 1 from user_issues where user_id = ${viewer}) as has_issues,
                 coalesce((select array_agg(ui.issue_id order by ui.starred desc, i.sort)
                           from user_issues ui
                           join issues i on i.id = ui.issue_id
                           where ui.user_id = ${viewer}), '{}'::text[]) as issue_ids
        )
        select
          o.id as "id",
          o.slug as "slug",
          o.title as "title",
          o.office_type_id as "officeTypeId",
          t.level as "level",
          t.electorate as "electorate",
          o.state::text as "state",
          o.placeholder as "placeholder",
          o.completeness as "completeness",
          o.partisan as "partisan",
          o.party_selection as "partySelection",
          o.seats as "seats",
          ${seatsKnownSql('o')} as "seatsKnown",
          o.body_size as "bodySize",
          o.seats_up_next as "seatsUpNext",
          o.vacant_seats_up_next as "vacantSeatsUpNext",
          o.pay_annual_cents as "payAnnualCents",
          o.pay_kind as "payKind",
          o.pay_amount_cents as "payAmountCents",
          o.pay_period as "payPeriod",
          o.pay_max_cents as "payMaxCents",
          o.pay_max_period as "payMaxPeriod",
          o.pay_max_annual_cents as "payMaxAnnualCents",
          o.pay_min_cents as "payMinCents",
          o.pay_min_period as "payMinPeriod",
          o.pay_min_annual_cents as "payMinAnnualCents",
          o.hours_per_week as "hoursPerWeek",
          o.fits_day_job as "fitsDayJob",
          o.full_time as "fullTime",
          o.signatures_required as "signaturesRequired",
          o.filing_fee_cents as "filingFeeCents",
          (o.effort ->> 'dollars')::float8 as "costToRunCents",
          o.ease::float8 as "ease",
          o.ease_confidence as "easeConfidence",
          o.votes_to_win as "votesToWin",
          o.votes_low as "votesLow",
          o.votes_high as "votesHigh",
          o.votes_estimated as "votesEstimated",
          o.field_meta as "fieldMeta",
          ${isoInstant(sql`o.retired_at`)} as "retiredAt",
          (${governmentEndedOn})::text as "endedOn",
          o.next_election_id as "nextElectionId",
          j.id as "jurisdictionId",
          j.name as "jurisdictionName",
          j.kind as "jurisdictionKind",
          j.state::text as "jurisdictionState",
          j.website as "jurisdictionWebsite",
          ${officeZoneSql('j')} as "jurisdictionTimezone",
          d.id as "districtId",
          d.tile_id as "districtTileId",
          d.name as "districtName",
          d.level as "districtLevel",
          d.geometry_quality as "districtGeometryQuality",
          d.outline_svg as "districtOutlineSvg",
          d.outline_bbox as "districtOutlineBbox",
          vi.has_issues as "hasIssues",
          vi.issue_ids as "viewerIssueIds",
          case when vi.has_issues then 'personal' else 'single_issue' end as "impactMode",
          (${impact})::float8 as "impactExact",
          (${opportunitySql(impact, 'o')})::float8 as "opportunityExact",
          (${overallSql(opportunitySql(impact, 'o'), 'o')})::float8 as "overallExact",
          o.pay_sort_cents as "paySortCents",
          o.term_years as "termYears",
          o.pay_sort_basis as "paySortBasis",
          o.pay_factor::float8 as "payFactor",
          o.confidence_factor::float8 as "confidenceFactor",
          o.relevance_basis as "relevanceBasis",
          o.retention_only as "retentionOnly",
          o.record_activity as "recordActivity",
          case when vi.has_issues then null else coalesce(${single}, oi1.issue_id) end as "impactIssueId",
          case when vi.has_issues then null else oi1.issue_id end as "singleIssueHeadlineId",
          coalesce(nx.candidates, '[]'::jsonb) as "electionCandidates",
          (select max(e3.election_date) from elections e3
            where e3.office_id = o.id and e3.retired_at is null
              and ${electionStandsSql('e3', 'j')})::text as "lastElectionDate",
          (select coalesce(jsonb_agg(jsonb_build_object(
                    'electionDate', e4.election_date, 'kind', e4.kind,
                    'proof', e4.field_meta -> 'election_date') order by e4.election_date, e4.id), '[]'::jsonb)
           from elections e4
           where e4.office_id = o.id and e4.retired_at is null and e4.election_date >= ${today}
             and e4.field_meta ? 'election_date'
             and ${electionStandsSql('e4', 'j')}) as "comingElections",
          exists (select 1 from follows f
            where f.follower_id = ${viewer} and f.target_type = 'office' and f.target_id = o.id) as "following",
          exists (select 1 from bookmarks b
            where b.user_id = ${viewer} and b.office_id = o.id) as "bookmarked",
          ${viewerDeclaration} as "viewerDeclarationId",
          ch.issues as "issues",
          si.issue_id as "strongestIssueId",
          hi.issue_id as "headlineIssueId",
          fh.person_id as "featuredPersonId",
          fh.since::text as "featuredHolderSince",
          fh.term_end::text as "featuredHolderTermEnd",
          fh.term_ended_on::text as "featuredHolderTermEndedOn",
          fh.field_meta as "featuredHolderFieldMeta",
          fh.cash_on_hand_cents as "featuredHolderCashOnHandCents",
          fh.cash_as_of::text as "featuredHolderCashAsOf",
          ${openSeatSql(input.now)} as "openSeat",
          lr.id as "lastResultId",
          lr.election_date::text as "lastResultElectionDate",
          lr.total_votes as "lastResultTotalVotes",
          lr.winner_votes as "lastResultWinnerVotes",
          lr.margin_votes as "lastResultMarginVotes",
          lr.contested as "lastResultContested",
          lr.candidates as "lastResultCandidates",
          lr.no_vote as "lastResultNoVote",
          lr.certified as "lastResultCertified",
          lr.source_url as "lastResultSourceUrl",
          ${isoInstant(sql`lr.checked_at`)} as "lastResultCheckedAt",
          lr.whole_electorate as "lastResultWholeElectorate",
          tr.registrations as "turnoutRegistrations",
          d.population_18 as "districtPopulation18",
          d.field_meta -> 'population_18' ->> 'source_url' as "districtPopulation18SourceUrl",
          d.field_meta -> 'population_18' -> 'population_year' as "districtPopulation18Year",
          d.field_meta -> 'population_18' ->> 'checked_at' as "districtPopulation18CheckedAt",
          rr.id as "retentionResultId",
          rr.election_date::text as "retentionElectionDate",
          rr.yes_votes as "retentionYesVotes",
          rr.no_votes as "retentionNoVotes",
          rr.total_votes as "retentionTotalVotes",
          rr.certified as "retentionCertified",
          rr.retained as "retentionRetained",
          rr.whole_electorate as "retentionWholeElectorate",
          rr.source_url as "retentionSourceUrl",
          ${isoInstant(sql`rr.checked_at`)} as "retentionCheckedAt",
          rtr.registrations as "retentionRegistrations",
          el.election_date::text as "electoralElectionDate",
          el.total_electors as "electoralTotalElectors",
          ll.election_date::text as "electoralLastElectionDate",
          ll.contests as "electoralLastContests"
        from offices o
        join office_types t on t.id = o.office_type_id
        join jurisdictions j on j.id = o.jurisdiction_id
        join districts d on d.id = o.district_id
        cross join vi
        left join lateral (
          select jsonb_agg(jsonb_build_object(
                   'id', c.id,
                   'election_date', c.election_date,
                   'kind', c.kind,
                   'party', c.party,
                   'filing_opens', c.filing_opens,
                   'filing_deadline', c.filing_deadline,
                   'filing_deadline_time', to_char(c.filing_deadline_time, 'HH24:MI'),
                   'deadline_conflict', c.deadline_conflict,
                   'window_tracks', ${windowTracksSql('c')},
                   'proof', hp.proof,
                   'headline_opens_on', hp.opens_on,
                   'headline_opening_not_set', hp.opening_not_set,
                   'headline_fee_cents', hp.fee_cents,
                   'headline_signatures', hp.signatures,
                   'headline_where_to_file', hp.where_to_file)) as candidates
          from (
            select e.id, e.election_date, e.kind, e.party, e.filing_opens, e.filing_deadline,
                   e.filing_deadline_time, e.deadline_conflict
            from elections e
            where o.next_election_id is not null and e.id = o.next_election_id
              and ${electionStandsSql('e', 'j')}
            union all
            select e.id, e.election_date, e.kind, e.party, e.filing_opens, e.filing_deadline,
                   e.filing_deadline_time, e.deadline_conflict
            from elections e
            where o.next_election_id is null and e.office_id = o.id and e.retired_at is null
              and ${stillOpen}
              and coalesce(e.filing_deadline, e.election_date) <= ${today} + 1
            union all
            (select e.id, e.election_date, e.kind, e.party, e.filing_opens, e.filing_deadline,
                    e.filing_deadline_time, e.deadline_conflict
             from elections e
             where o.next_election_id is null and e.office_id = o.id and e.retired_at is null
               and ${stillOpen}
               and coalesce(e.filing_deadline, e.election_date) > ${today} + 1
             order by coalesce(e.filing_deadline, e.election_date), e.election_date,
                      array_position(array['primary', 'general', 'special', 'primary_runoff',
                                           'general_runoff', 'retention'], e.kind),
                      coalesce(e.party, ''), e.id
             limit 1)
          ) c
          left join lateral (
            select case when ft.field_meta ? 'closes_on' then ft.field_meta -> 'closes_on'
                        else jsonb_build_object(
                               'source_url', ft.source_url,
                               'quote', ft.quote,
                               'confidence', ft.confidence,
                               'checked_at', ${isoInstant(sql`ft.checked_at`)})
                             || case when ft.rule_citation is null then '{}'::jsonb
                                     else jsonb_build_object('rule_citation', ft.rule_citation) end
                   end as proof,
                   ft.opens_on,
                   coalesce(bool_or(ft.opening_basis = 'not_set_by_law') over (), false) as opening_not_set,
                   ft.fee_cents,
                   ft.signatures,
                   ft.where_to_file
            from filing_tracks ft
            where c.filing_deadline is not null
              and ft.election_id = c.id and ft.closes_on = c.filing_deadline
            order by ft.closes_time nulls last, ft.track
            limit 1
          ) hp on true
        ) nx on true
        left join lateral (
          select coalesce(jsonb_agg(jsonb_build_object('issueId', x.issue_id, 'relevance', x.relevance)
                                    order by x.mine desc, x.relevance desc, x.sort), '[]'::jsonb) as issues
          from (
            select oi.issue_id, oi.relevance, (ui.user_id is not null) as mine, i.sort
            from office_issues oi
            join issues i on i.id = oi.issue_id
            left join user_issues ui on ui.user_id = ${viewer} and ui.issue_id = oi.issue_id
            where oi.office_id = o.id
            order by (ui.user_id is not null) desc, oi.relevance desc, i.sort
            limit 3
          ) x
        ) ch on true
        left join lateral (
          select oi.issue_id
          from office_issues oi
          join issues i on i.id = oi.issue_id
          where oi.office_id = o.id
          order by oi.relevance desc, i.sort
          limit 1
        ) si on true
        left join lateral (
          select ui.issue_id
          from user_issues ui
          join office_issues oi on oi.office_id = o.id and oi.issue_id = ui.issue_id
          join issues i on i.id = ui.issue_id
          where ui.user_id = ${viewer}
          order by (case when ui.starred then ${IMPACT_WEIGHT_STARRED}::float8
                         else ${IMPACT_WEIGHT_OTHER}::float8 end) * oi.relevance desc,
                   ui.starred desc, i.sort
          limit 1
        ) hi on true
        left join lateral (
          select oi.issue_id, oi.relevance
          from office_issues oi
          join issues i on i.id = oi.issue_id
          where oi.office_id = o.id and (${single} is null or oi.issue_id = ${single})
          order by oi.relevance desc, i.sort
          limit 1
        ) oi1 on true
        left join lateral (
          select oh.person_id, oh.since, oh.term_end, ${ended.endedOn} as term_ended_on,
                 oh.field_meta, oh.cash_on_hand_cents, oh.cash_as_of
          from officeholders oh
          join people p on p.id = oh.person_id
          where oh.office_id = o.id and oh.until is null and ${ended.shown} and ${stands}
            and (${singleSeat} or oh.seat_up_next = true)
            and not ${personTakenDown(sql`oh.person_id`)}
          order by ${ended.inTerm} desc, oh.seat_up_next desc nulls last, oh.since nulls last,
                   p.name
          limit 1
        ) fh on true
        left join lateral (
          select r.id, r.election_date, r.total_votes, r.winner_votes, r.margin_votes, r.contested,
                 r.candidates, to_jsonb(r) -> 'no_vote' as no_vote,
                 r.certified, r.source_url, r.checked_at,
                 ${wholeElectorateSql(sql`r`)} as whole_electorate
          from results r
          where r.office_id = o.id and r.kind = 'general'
          order by r.election_date desc, r.certified desc, ${closestContestSql(sql`r`)}
          limit 1
        ) lr on true
        left join lateral (${registrationsSql(sql`lr.election_date`)}) tr on true
        left join lateral (
          select r.id, r.election_date, r.yes_votes, r.no_votes, r.total_votes, r.certified,
                 r.retained, r.source_url, r.checked_at,
                 ${wholeElectorateSql(sql`r`)} as whole_electorate
          from results r
          where r.office_id = o.id and r.kind = 'retention'
          order by r.election_date desc, r.certified desc, r.id
          limit 1
        ) rr on true
        left join lateral (${registrationsSql(sql`rr.election_date`)}) rtr on true
        left join lateral (
          select (select e4.election_date from elections e4 where e4.id = o.next_election_id)
                   as election_date,
                 (select sum(ec.electoral_votes)::int from elector_contests ec
                   where ec.election_id = o.next_election_id and ec.office_id = o.id)
                   as total_electors
          where ${electoral}
        ) el on true
        left join lateral (
          select lc.election_date,
                 (select jsonb_agg(jsonb_build_object(
                           'state', ec.state::text,
                           'unit', ec.unit,
                           'candidates', ec.candidates,
                           'source_url', ec.source_url,
                           'checked_at', ${isoInstant(sql`ec.checked_at`)})
                         order by ec.state, ec.unit)
                  from elector_contests ec
                  where ec.office_id = o.id and ec.election_date = lc.election_date) as contests
          from (
            select max(ec.election_date) as election_date
            from elector_contests ec
            where ${electoral} and ec.office_id = o.id
              and jsonb_typeof(ec.candidates) = 'array'
              and exists (select 1 from jsonb_array_elements(ec.candidates) c
                          where jsonb_typeof(c -> 'electoral_votes') = 'number')
          ) lc
          where lc.election_date is not null
        ) ll on true
        where o.id = any(${sql.param(officeIds)}::uuid[])`,
    'objects',
  );
  const summaries = rows.map((stored) => {
    const {
      lastResultWholeElectorate,
      retentionWholeElectorate,
      turnoutRegistrations,
      retentionRegistrations,
      districtPopulation18,
      districtPopulation18SourceUrl,
      districtPopulation18Year,
      districtPopulation18CheckedAt,
      ...row
    } = stored;
    const impactExact = nullable(row.impactExact, toNumber);
    const opportunityExact = nullable(row.opportunityExact, toNumber);
    const overallExact = nullable(row.overallExact, toNumber);
    const adults = {
      population18: districtPopulation18,
      population18SourceUrl: districtPopulation18SourceUrl,
      population18Year:
        typeof districtPopulation18Year === 'number' &&
        Number.isSafeInteger(districtPopulation18Year)
          ? districtPopulation18Year
          : null,
      population18CheckedAt: districtPopulation18CheckedAt,
    };
    // Step 8c: the retention result's denominator is read the way step 8b reads the general's.
    const retention = turnoutDenominatorOf({
      hasLastResult: row.retentionResultId !== null && retentionWholeElectorate !== false,
      registrations: toTurnoutRegistrations(retentionRegistrations),
      ...adults,
    });
    const featuredHolderCashOnHandCents = nullable(
      row.featuredHolderCashOnHandCents,
      toSafeInteger,
    );
    return {
      ...row,
      ...turnoutDenominatorOf({
        hasLastResult: row.lastResultId !== null && lastResultWholeElectorate !== false,
        registrations: toTurnoutRegistrations(turnoutRegistrations),
        ...adults,
      }),
      lastResultConflict: false,
      retentionTurnoutBasis: retention.lastResultTurnoutBasis,
      retentionTurnoutDenominator: retention.lastResultTurnoutDenominator,
      retentionTurnoutSourceUrl: retention.lastResultTurnoutSourceUrl,
      retentionTurnoutConflict: retention.lastResultTurnoutConflict,
      retentionTurnoutCheckedAt: retention.lastResultTurnoutCheckedAt,
      featuredHolderCashOnHandCents,
      winLineHolder:
        row.featuredPersonId === null
          ? null
          : {
              personId: row.featuredPersonId,
              cashOnHandCents: featuredHolderCashOnHandCents,
              cashAsOf: row.featuredHolderCashAsOf,
            },
      payAnnualCents: nullable(row.payAnnualCents, toSafeInteger),
      payAmountCents: nullable(row.payAmountCents, toSafeInteger),
      payMaxCents: nullable(row.payMaxCents, toSafeInteger),
      payMaxAnnualCents: nullable(row.payMaxAnnualCents, toSafeInteger),
      payMinCents: nullable(row.payMinCents, toSafeInteger),
      payMinAnnualCents: nullable(row.payMinAnnualCents, toSafeInteger),
      hoursPerWeek: nullable(row.hoursPerWeek, toNumber),
      termYears: nullable(row.termYears, toNumber),
      filingFeeCents: nullable(row.filingFeeCents, toSafeInteger),
      costToRunCents: nullable(row.costToRunCents, toSafeInteger),
      ease: nullable(row.ease, toNumber),
      impactExact,
      opportunityExact,
      impact: impactExact === null ? null : roundHalfAwayFromZero(impactExact),
      opportunity: opportunityExact === null ? null : roundHalfAwayFromZero(opportunityExact),
      overallExact,
      overall: overallExact === null ? null : roundHalfAwayFromZero(overallExact),
      paySortCents: nullable(row.paySortCents, toSafeInteger),
      payFactor: nullable(row.payFactor, toNumber),
      confidenceFactor: nullable(row.confidenceFactor, toNumber),
      districtTileId: toSafeInteger(row.districtTileId),
      districtOutlineBbox:
        row.districtOutlineBbox === null ? null : row.districtOutlineBbox.map(toNumber),
    };
  });
  return withoutLiveFeatured(db, summaries);
}

/**
 * The offices among `officeIds` whose body's records are live (L-22), in one read for the set. The
 * kill switch is read through a flag reader made for this call, whose fixed clock reads no wall
 * time, so every call reads it afresh. No statement for an empty list.
 */
export async function officesWithLiveRecords(
  db: Db | Tx,
  officeIds: readonly string[],
): Promise<Set<string>> {
  if (officeIds.length === 0) {
    return new Set();
  }
  const flags = createFlagReader(db, { now: () => new Date(0) });
  return recordsLiveOfficeIds(db, officeIds, { recordsOn: await flags.isOn('records_on') });
}

/**
 * L-office-summary step 8 (L-22, D-591): an office whose body is live shows no featured
 * officeholder. Only offices that have one are looked up. The person is removed and nothing is put
 * in its place; `winLineHolder` stays (12c 13.1, D-948), and so does the day a term ended: it says
 * of the office that no holder is confirmed (D-1111).
 */
async function withoutLiveFeatured(
  db: Db | Tx,
  rows: OfficeSummaryRow[],
): Promise<OfficeSummaryRow[]> {
  const featured = rows.flatMap((row) => (row.featuredPersonId === null ? [] : [row.id]));
  const live = await officesWithLiveRecords(db, featured);
  if (live.size === 0) {
    return rows;
  }
  return rows.map((row) =>
    live.has(row.id)
      ? {
          ...row,
          featuredPersonId: null,
          featuredHolderSince: null,
          featuredHolderTermEnd: null,
          featuredHolderFieldMeta: null,
          featuredHolderCashOnHandCents: null,
          featuredHolderCashAsOf: null,
        }
      : row,
  );
}

// ---------------------------------------------------------------------------------------------------
// L-office-list: the candidate ids of the office list, in order, with the keyset of step 5. Every
// value is bound; the sort expression is the only SQL chosen in code, from a closed switch.

export type OfficeListSort =
  'opportunity' | 'overall' | 'impact' | 'ease' | 'pay' | 'pay_term' | 'pay_hourly' | 'deadline';

/** The sorts whose exact value is the viewer's: a personal list of these is the bound scan's on the ranked path. */
export type OfficeListScoreSort = 'opportunity' | 'overall' | 'impact';

/** Whether a sort's exact key reads the viewer's Impact. */
export function isScoreSort(sort: OfficeListSort): sort is OfficeListScoreSort {
  return sort === 'opportunity' || sort === 'overall' || sort === 'impact';
}

/** The filters of L-office-list step 4; null (or false) is no filter. */
export type OfficeListFilters = {
  issueIds: readonly string[] | null;
  levels: readonly string[] | null;
  officeTypeIds: readonly string[] | null;
  jurisdictionKinds: readonly string[] | null;
  minPayCents: number | null;
  fitsDayJob: boolean;
  maxHours: number | null;
  deadlineWithinDays: number | null;
  /** The viewer's Impact (the mode's expression) at least this; absent is no filter. */
  minImpact?: number | null;
  /** `ease` at least this; absent is no filter. */
  minEase?: number | null;
  /** Only offices whose seat a source says is open at this moment (openOfficeIdsSql); absent is no filter. */
  openAt?: Date | null;
  /** Only offices whose next vote is within `days` days of `now`, on their own day; absent is no filter. */
  voteWithin?: { now: Date; days: number } | null;
  q: string | null;
  /** Leave out the offices of this user's districts (L-explore-mix's state phase); absent is no filter. */
  excludeDistrictsOf?: string | null;
  /** Leave out the offices of these districts, a visitor's ZIP code's (D-1088); absent is no filter. */
  excludeDistrictIds?: readonly string[] | null;
  /** Leave out the offices of these states (L-explore-mix's nation phase); absent is no filter. */
  excludeStates?: readonly string[] | null;
  /** Leave out these offices, which came before the list (L-explore-window); absent is no filter. */
  excludeOfficeIds?: readonly string[] | null;
};

/**
 * The viewer whose Impact a list sorts and filters by, in the mode read once per request
 * (L-impact-office rule 2): personal with the viewer's id, or single-issue. A list given no viewer
 * is single-issue.
 */
export type OfficeListViewer = { personal: true; viewerId: string } | { personal: false };

const SINGLE_ISSUE: OfficeListViewer = { personal: false };

/**
 * A latitude band and one longitude range, or two when the area crosses the antimeridian (PB-09),
 * in degrees. Its numbers are only ever bound parameters.
 */
export type LabelPointBox = {
  south: number;
  north: number;
  lngRanges: readonly { west: number; east: number }[];
};

/**
 * The `near` set of step 2: the districts whose lookup parts cover the point (L-point-lookup's ids,
 * exact and approximate), and the districts whose label point inside `box` lies within the radius.
 */
export type OfficeListNear = {
  lng: number;
  lat: number;
  radiusKm: number;
  pointDistrictIds: readonly string[];
  box: LabelPointBox;
};

/** The parts of the set path's candidate set (step 2), intersected; null (or absent) is not given. */
export type OfficeListSet = {
  mineUserId: string | null;
  /** The districts of a ZIP code, in place of a user's own (D-1088). */
  mineDistrictIds?: readonly string[] | null;
  districtId: string | null;
  includeContained: boolean;
  /** Every district that covers some or all of this place (placeDistrictsSql); absent is not given. */
  placeId?: string | null;
  jurisdictionId: string | null;
  state: string | null;
  near?: OfficeListNear | null;
  /** The `bbox` set: districts whose label point is inside the box, edges included. */
  bbox?: LabelPointBox | null;
};

/** The last row of the page before: its key, id and placeholder flag; null for the first page. */
export type OfficeListAfter = { k: number | string | null; id: string; p: boolean } | null;

/** One candidate office: its sort key, placeholder flag, the stored deadline and zone for the exact day test, and the set path's count. */
export type OfficeListRow = {
  id: string;
  k: number | string | null;
  p: boolean;
  nextFilingDeadline: string | null;
  timezone: string | null;
  total: number | null;
};

export const SET_PATH_MAX = 5_000; // PB-10
/** The set path's bound for a place: the party seats of a large county alone pass SET_PATH_MAX (D-1087). */
export const PLACE_SET_MAX = 25_000;

/** The state code of the nation's offices, the President and the Vice President (D-943). */
export const NATION_STATE = 'US';

type OfficeListDbRow = {
  id: string;
  k: string | null;
  p: boolean;
  nextFilingDeadline: string | null;
  timezone: string | null;
  total: number | null;
};

/**
 * The sort key of an office row: `order` is the expression rows are ordered by, `cmp` the one the
 * keyset compares and the cursor's key is read from (the same but for the ranked path's PB-12 sorts,
 * which order by the index's own expression and compare its float8 value); null when the sort has
 * no key.
 */
type SortKey = {
  order: SQL | null;
  cmp: SQL | null;
  direction: 'asc' | 'desc';
  bind: (k: number | string) => SQL;
  read: (k: string | null) => number | string | null;
};

function numberKey(k: string | null): number | null {
  return k === null ? null : toNumber(k);
}

/** The bound expression of the ranked sorts: Opportunity's is rank_base, overall's overall_base, Impact's S × P × T. */
function boundExpr(sort: OfficeListScoreSort): SQL {
  switch (sort) {
    case 'opportunity':
      return sql`o.rank_base`;
    case 'overall':
      return sql`o.overall_base`;
    case 'impact':
      return sql`(o.scale * o.pivot * o.term_factor)`;
    default:
      return assertNever(sort);
  }
}

/** The exact key of a score sort over `o` for the given Impact expression. */
function scoreKeyExpr(sort: OfficeListScoreSort, impact: SQL): SQL {
  switch (sort) {
    case 'opportunity':
      return opportunitySql(impact, 'o');
    case 'overall':
      return overallSql(opportunitySql(impact, 'o'), 'o');
    case 'impact':
      return impact;
    default:
      return assertNever(sort);
  }
}

/** A whole-number-of-cents column, desc nulls last, its index order the sort order. */
function centsKey(column: SQL): SortKey {
  return {
    order: column,
    cmp: column,
    direction: 'desc',
    bind: (k) => sql`${k}::bigint`,
    read: numberKey,
  };
}

/** The viewer's Impact of `o` in the mode of the request; the single-issue form reads `oi1` (strongestIssueJoin). */
function impactOf(viewer: OfficeListViewer): SQL {
  return viewer.personal
    ? personalImpactSql(viewer.viewerId, 'o')
    : singleIssueImpactSql('o', 'oi1');
}

/** The office's strongest issue as `oi1`: the highest relevance, ties by issues.sort (L-impact-office rule 3). */
const strongestIssueJoin = sql`left join lateral (
          select oi.issue_id, oi.relevance
          from office_issues oi
          join issues i on i.id = oi.issue_id
          where oi.office_id = o.id
          order by oi.relevance desc, i.sort
          limit 1
        ) oi1 on true`;

/** The `oi1` join when the statement reads the single-issue Impact, else nothing. */
function impactJoin(viewer: OfficeListViewer, filters: OfficeListFilters): SQL {
  return !viewer.personal && (filters.minImpact ?? null) !== null ? strongestIssueJoin : sql``;
}

/**
 * The key of a sort (step 5). Personal Opportunity, overall and Impact are the exact values; a viewer
 * with no user_issues row is ordered by rank_base, overall_base or S × P × T instead (PB-12). Every score key is compared
 * as float8, so a cursor's key never changes type between pages. On the set path a stale deadline
 * sorts with the unknown ones.
 */
function sortKeyOf(
  sort: OfficeListSort,
  todayPagoPago: string,
  path: 'set' | 'ranked',
  viewer: OfficeListViewer,
): SortKey {
  switch (sort) {
    case 'opportunity':
    case 'overall':
    case 'impact': {
      const float = (k: number | string): SQL => sql`${k}::float8`;
      if (viewer.personal) {
        const exact = scoreKeyExpr(sort, personalImpactSql(viewer.viewerId, 'o'));
        const value = sql`(${exact})::float8`;
        return { order: value, cmp: value, direction: 'desc', bind: float, read: numberKey };
      }
      const bound = boundExpr(sort);
      const value = sql`(${bound})::float8`;
      return {
        order: path === 'ranked' ? bound : value,
        cmp: value,
        direction: 'desc',
        bind: float,
        read: numberKey,
      };
    }
    case 'ease':
      return {
        order: sql`o.ease`,
        cmp: sql`o.ease`,
        direction: 'desc',
        bind: (k) => sql`${k}::numeric`,
        read: numberKey,
      };
    // L-pay-rank: annual pay, else the statutory yearly maximum; over the term; per hour.
    case 'pay':
      return centsKey(sql`o.pay_sort_cents`);
    case 'pay_term':
      return centsKey(sql`o.term_pay_cents`);
    case 'pay_hourly':
      return centsKey(sql`o.effective_hourly_cents`);
    case 'deadline': {
      const deadline =
        path === 'set'
          ? sql`(case when o.next_filing_deadline >= ${todayPagoPago}::date then o.next_filing_deadline end)`
          : sql`o.next_filing_deadline`;
      return {
        order: deadline,
        cmp: deadline,
        direction: 'asc',
        bind: (k) => sql`${k}::date`,
        read: (k) => k,
      };
    }
    default:
      return assertNever(sort);
  }
}

/** `d.label_point` inside one of the box's envelopes; for a point, `&&` is containment, edges included. */
function labelPointIn(box: LabelPointBox): SQL {
  if (box.lngRanges.length === 0) {
    return sql`false`;
  }
  const envelopes = box.lngRanges.map(
    (range) =>
      sql`d.label_point && st_makeenvelope(${range.west}::float8, ${box.south}::float8,
                                           ${range.east}::float8, ${box.north}::float8, 4326)`,
  );
  return sql`(${sql.join(envelopes, sql` or `)})`;
}

/**
 * The districts that cover some or all of the place: the place, every district that overlaps it, and
 * every district with no boundary that is drawn through one of these, marked approximate (D-1087). The
 * nation's too.
 */
function placeDistrictsSql(placeId: string): SQL {
  const place = sql`${placeId}::uuid`;
  // index: district_overlaps_pkey, district_fallbacks_via, offices_state_rank
  const inside = sql`select ${place} as id union all
    select v.district_id from district_overlaps v where v.place_id = ${place}`;
  // One row a district, so an office is counted once; a district found both ways is not approximate.
  return sql`select q.id, bool_and(q.approximate) as approximate from (
      select i.id, false as approximate from (${inside}) i
      union all select f.district_id, true from (${inside}) i join district_fallbacks f on f.via_district_id = i.id
      union all select n.district_id, false from offices n where n.state = ${NATION_STATE} and n.retired_at is null
    ) q group by q.id`;
}

/** The candidate set of the set path (step 2): never retired, placeholders only when kept. */
function setPredicate(set: OfficeListSet, keepPlaceholders: boolean): SQL {
  const parts: SQL[] = [sql`o.retired_at is null`];
  if (!keepPlaceholders) {
    parts.push(sql`not o.placeholder`);
  }
  if (set.mineUserId !== null) {
    // index: user_districts_pkey, offices_district
    parts.push(
      sql`o.district_id in (select ud.district_id from user_districts ud
                            where ud.user_id = ${set.mineUserId}::uuid)`,
    );
  }
  const mineDistrictIds = set.mineDistrictIds ?? null;
  if (mineDistrictIds !== null) {
    // index: offices_district
    parts.push(sql`o.district_id = any(${sql.param(mineDistrictIds)}::uuid[])`);
  }
  if (set.districtId !== null) {
    const district = sql`${set.districtId}::uuid`;
    // index: offices_district, district_fallbacks_via
    parts.push(
      set.includeContained
        ? // One list of districts, so the planner probes offices_district for each; an OR of the
          // district and the contained ones scans every office (a 2-second timeout at state scale).
          sql`o.district_id in (select ${district}
                                union all
                                select f.district_id from district_fallbacks f
                                where f.via_district_id = ${district})`
        : sql`o.district_id = ${district}`,
    );
  }
  if ((set.placeId ?? null) !== null) {
    // index: offices_district
    parts.push(
      sql`o.district_id in (select p.id from (${placeDistrictsSql(set.placeId ?? '')}) p)`,
    );
  }
  if (set.jurisdictionId !== null) {
    // index: offices_jurisdiction
    parts.push(sql`o.jurisdiction_id = ${set.jurisdictionId}::uuid`);
  }
  if (set.state !== null) {
    // The President and the Vice President (state US) are listed in every state (D-943).
    parts.push(sql`(o.state = ${set.state} or o.state = ${NATION_STATE})`);
  }
  const near = set.near ?? null;
  if (near !== null) {
    const point = sql`st_setsrid(st_makepoint(${near.lng}::float8, ${near.lat}::float8), 4326)`;
    // index: district_parts_geom (L-point-lookup), district_fallbacks_via, districts_label_point,
    // offices_district
    parts.push(
      sql`o.district_id in (
            select unnest(${sql.param(near.pointDistrictIds)}::uuid[])
            union
            select d.id from districts d
            where d.retired_at is null
              and ${labelPointIn(near.box)}
              and st_distancesphere(d.label_point, ${point}) <= ${near.radiusKm}::float8 * 1000)`,
    );
  }
  const bbox = set.bbox ?? null;
  if (bbox !== null) {
    // index: districts_label_point, offices_district
    parts.push(
      sql`o.district_id in (select d.id from districts d
                            where d.retired_at is null and ${labelPointIn(bbox)})`,
    );
  }
  return sql.join(parts, sql` and `);
}

/**
 * The filters of step 4 over `o`, `t` (office type) and `j` (jurisdiction); a nullable column never
 * matches null. `impact` is the mode's Impact expression, which `minImpact` reads.
 */
export function officeListFilterSql(
  filters: OfficeListFilters,
  todayPagoPago: string,
  impact: SQL,
): SQL[] {
  const parts: SQL[] = [];
  if (filters.issueIds !== null) {
    // index: office_issues_pkey
    parts.push(
      sql`exists (select 1 from office_issues oi
                  where oi.office_id = o.id and oi.issue_id = any(${sql.param(filters.issueIds)}::text[]))`,
    );
  }
  if (filters.levels !== null) {
    parts.push(sql`t.level = any(${sql.param(filters.levels)}::text[])`);
  }
  if (filters.officeTypeIds !== null) {
    parts.push(sql`o.office_type_id = any(${sql.param(filters.officeTypeIds)}::text[])`);
  }
  if (filters.jurisdictionKinds !== null) {
    parts.push(sql`j.kind = any(${sql.param(filters.jurisdictionKinds)}::text[])`);
  }
  if (filters.minPayCents !== null) {
    parts.push(sql`o.pay_annual_cents >= ${filters.minPayCents}::bigint`);
  }
  if (filters.fitsDayJob) {
    parts.push(sql`o.fits_day_job in ('yes', 'likely')`);
  }
  if (filters.maxHours !== null) {
    parts.push(sql`o.hours_per_week <= ${filters.maxHours}::numeric`);
  }
  if (filters.deadlineWithinDays !== null) {
    // One day past the bound: another zone's today can be one day after Pago Pago's; the exact
    // daysUntil test drops the extra day.
    parts.push(
      sql`o.next_filing_deadline >= ${todayPagoPago}::date
          and o.next_filing_deadline <= ${todayPagoPago}::date + ${filters.deadlineWithinDays}::int + 1`,
    );
  }
  const minImpact = filters.minImpact ?? null;
  if (minImpact !== null) {
    // A null Impact (an office not scored) never matches.
    parts.push(sql`(${impact}) >= ${minImpact}::numeric`);
  }
  const minEase = filters.minEase ?? null;
  if (minEase !== null) {
    parts.push(sql`o.ease >= ${minEase}::numeric`);
  }
  const openAt = filters.openAt ?? null;
  if (openAt !== null) {
    // Joined to the open offices, which are worked out once.
    parts.push(sql`o.id in (${openOfficeIdsSql(openAt)})`);
  }
  const voteWithin = filters.voteWithin ?? null;
  if (voteWithin !== null) {
    parts.push(sql`o.id in (${votesWithinSql(voteWithin)})`);
  }
  if (filters.q !== null) {
    // index: offices_search, offices_title_near
    parts.push(textMatch(sql`o`, filters.q));
  }
  const excludeDistrictsOf = filters.excludeDistrictsOf ?? null;
  if (excludeDistrictsOf !== null) {
    // index: user_districts_pkey
    parts.push(
      sql`not exists (select 1 from user_districts ud
                      where ud.user_id = ${excludeDistrictsOf}::uuid and ud.district_id = o.district_id)`,
    );
  }
  const excludeDistrictIds = filters.excludeDistrictIds ?? null;
  if (excludeDistrictIds !== null && excludeDistrictIds.length > 0) {
    parts.push(sql`o.district_id <> all(${sql.param(excludeDistrictIds)}::uuid[])`);
  }
  const excludeStates = filters.excludeStates ?? null;
  if (excludeStates !== null && excludeStates.length > 0) {
    parts.push(sql`o.state <> all(${sql.param(excludeStates)}::char(2)[])`);
  }
  const excludeOfficeIds = filters.excludeOfficeIds ?? null;
  if (excludeOfficeIds !== null && excludeOfficeIds.length > 0) {
    parts.push(sql`o.id <> all(${sql.param(excludeOfficeIds)}::uuid[])`);
  }
  return parts;
}

/** "After the cursor" of step 5 for the given key; with placeholders kept, the placeholder flag leads. */
function afterPredicate(key: SortKey, after: OfficeListAfter, keepPlaceholders: boolean): SQL[] {
  if (after === null) {
    return [];
  }
  const id = sql`${after.id}::uuid`;
  let condition: SQL;
  if (key.cmp === null) {
    condition = sql`o.id > ${id}`;
  } else if (after.k === null) {
    condition = sql`(${key.cmp} is null and o.id > ${id})`;
  } else {
    const k = key.bind(after.k);
    const beyond = key.direction === 'desc' ? sql`${key.cmp} < ${k}` : sql`${key.cmp} > ${k}`;
    condition = sql`(${beyond} or (${key.cmp} = ${k} and o.id > ${id}) or ${key.cmp} is null)`;
  }
  if (keepPlaceholders) {
    const p = sql`${after.p}::boolean`;
    condition = sql`(o.placeholder > ${p} or (o.placeholder = ${p} and ${condition}))`;
  }
  return [condition];
}

/** `<expr> desc nulls last` or `<expr> asc nulls last`. */
function keyOrder(expr: SQL, direction: 'asc' | 'desc'): SQL {
  return direction === 'desc' ? sql`${expr} desc nulls last` : sql`${expr} asc nulls last`;
}

function toOfficeListRows(rows: readonly OfficeListDbRow[], key: SortKey): OfficeListRow[] {
  return rows.map((row) => ({
    id: row.id,
    k: key.read(row.k),
    p: row.p,
    nextFilingDeadline: row.nextFilingDeadline,
    timezone: row.timezone,
    total: row.total,
  }));
}

/** Candidate offices of the set path before the other filters, counted up to `max` + 1. */
export async function countSetCandidates(
  db: Db | Tx,
  input: { set: OfficeListSet; keepPlaceholders: boolean; max?: number },
): Promise<number> {
  // index: user_districts_pkey, offices_district, district_fallbacks_via, offices_jurisdiction
  const rows = await db.execute<{ n: number }>(
    sql`select count(*)::int as n
        from (select 1 from offices o
              where ${setPredicate(input.set, input.keepPlaceholders)}
              limit ${(input.max ?? SET_PATH_MAX) + 1}) x`,
    'objects',
  );
  return rows[0]?.n ?? 0;
}

/** The offices of a place of one level and type: how many, and how many of them have a district with no boundary of its own. */
export type PlaceOfficeCount = {
  level: string;
  officeTypeId: string;
  count: number;
  approximate: number;
};

/**
 * Counts the offices of a place by level and type under the list's filters: of a state by the
 * offices' own state, which is certain, and without placeholders as its list; of any other place by
 * placeDistrictsSql. The deadline window is exact here, in each office's own zone.
 */
export async function placeOfficeCounts(
  db: Db | Tx,
  input: {
    place: { id: string } | { state: string };
    filters: OfficeListFilters;
    viewer: OfficeListViewer;
    todayPagoPago: string;
    now: Date;
  },
): Promise<PlaceOfficeCount[]> {
  const { filters, viewer, place } = input;
  const byState = 'state' in place;
  const days = filters.deadlineWithinDays;
  const parts = [
    ...(byState
      ? // index: offices_state_rank
        [
          sql`o.state in (${place.state}::char(2), ${NATION_STATE}::char(2)) and o.retired_at is null and not o.placeholder`,
        ]
      : // index: offices_district
        [sql`o.retired_at is null`]),
    ...officeListFilterSql(filters, input.todayPagoPago, impactOf(viewer)),
    ...(days === null
      ? []
      : [
          sql`o.next_filing_deadline - (${input.now.toISOString()}::timestamptz at time zone coalesce(${officeZoneSql('j')}, ${FALLBACK_TIME_ZONE}::text))::date between 0 and ${days}::int`,
        ]),
  ];
  const jurisdiction =
    days !== null || filters.jurisdictionKinds !== null
      ? sql`join jurisdictions j on j.id = o.jurisdiction_id`
      : sql``;
  const approximate = byState ? sql`0` : sql`(count(*) filter (where p.approximate))::int`;
  return db.execute<PlaceOfficeCount>(
    sql`select t.level, o.office_type_id as "officeTypeId", count(*)::int as count, ${approximate} as approximate
        from offices o
        join office_types t on t.id = o.office_type_id
        ${byState ? sql`` : sql`join (${placeDistrictsSql(place.id)}) p on p.id = o.district_id`}
        ${jurisdiction}
        ${impactJoin(viewer, filters)}
        where ${sql.join(parts, sql` and `)}
        group by t.level, o.office_type_id
        order by count(*) desc, o.office_type_id`,
    'objects',
  );
}

/**
 * One page of the set path (steps 2, 4 and 5): `limit + 1` rows after `after`, placeholders last
 * when kept; with `withTotal` the same statement counts every match before the limit (D-518).
 * Personal Opportunity and Impact are computed for every candidate in this one statement.
 */
export async function officeListSetPage(
  db: Db | Tx,
  input: {
    set: OfficeListSet;
    keepPlaceholders: boolean;
    filters: OfficeListFilters;
    sort: OfficeListSort;
    /** Absent is single-issue mode. */
    viewer?: OfficeListViewer;
    todayPagoPago: string;
    after: OfficeListAfter;
    limit: number;
    withTotal: boolean;
  },
): Promise<OfficeListRow[]> {
  const viewer = input.viewer ?? SINGLE_ISSUE;
  const key = sortKeyOf(input.sort, input.todayPagoPago, 'set', viewer);
  const where = sql.join(
    [
      setPredicate(input.set, input.keepPlaceholders),
      ...officeListFilterSql(input.filters, input.todayPagoPago, impactOf(viewer)),
      ...afterPredicate(key, input.after, input.keepPlaceholders),
    ],
    sql` and `,
  );
  const order = sql.join(
    [
      ...(input.keepPlaceholders ? [sql`o.placeholder asc`] : []),
      ...(key.order === null ? [] : [keyOrder(key.order, key.direction)]),
      sql`o.id`,
    ],
    sql`, `,
  );
  const total = input.withTotal ? sql`(count(*) over ())::int` : sql`null::int`;
  // index: offices_pkey, office_types_pkey, jurisdictions_pkey, office_issues_pkey, user_issues_pkey
  const rows = await db.execute<OfficeListDbRow>(
    sql`select o.id,
               ${key.cmp ?? sql`null`}::text as k,
               o.placeholder as p,
               o.next_filing_deadline::text as "nextFilingDeadline",
               ${officeZoneSql('j')} as timezone,
               ${total} as total
        from offices o
        join office_types t on t.id = o.office_type_id
        join jurisdictions j on j.id = o.jurisdiction_id
        ${impactJoin(viewer, input.filters)}
        where ${where}
        order by ${order}
        limit ${input.limit + 1}`,
    'objects',
  );
  return toOfficeListRows(rows, key);
}

const NO_LIST_FILTERS: OfficeListFilters = {
  issueIds: null,
  levels: null,
  officeTypeIds: null,
  jurisdictionKinds: null,
  minPayCents: null,
  fitsDayJob: false,
  maxHours: null,
  deadlineWithinDays: null,
  q: null,
};

/** Whether a filter other than the search text narrows the list. */
export function narrows(filters: OfficeListFilters): boolean {
  return (
    filters.issueIds !== null ||
    filters.levels !== null ||
    filters.officeTypeIds !== null ||
    filters.jurisdictionKinds !== null ||
    filters.minPayCents !== null ||
    filters.fitsDayJob ||
    filters.maxHours !== null ||
    filters.deadlineWithinDays !== null ||
    (filters.minImpact ?? null) !== null ||
    (filters.minEase ?? null) !== null ||
    (filters.voteWithin ?? null) !== null ||
    asksOpen(filters)
  );
}

/**
 * Whether the list asks for open seats alone, which are so few that a walk of a sort's index would
 * read thousands of offices to find none: the page is read from them at once.
 */
export function asksOpen(filters: OfficeListFilters): boolean {
  return (filters.openAt ?? null) !== null;
}

/**
 * Whether the typed words have a read of their own. Of open seats alone they do not: the words are
 * tested on those few offices, which are worked out once.
 */
export function readsWords(filters: OfficeListFilters): boolean {
  return filters.q !== null && !asksOpen(filters);
}

/** Whether the walk of a sort's index answers every filter of the list. */
export function onlyIssues(filters: OfficeListFilters): boolean {
  return filters.q === null && !narrows({ ...filters, issueIds: null });
}

/**
 * The offices a whole list is read from, and the filters left to test on them: the open offices
 * themselves where the list asks for those alone.
 */
export function listSource(filters: OfficeListFilters): { from: SQL; tests: OfficeListFilters } {
  const openAt = filters.openAt ?? null;
  return openAt === null
    ? { from: sql`offices`, tests: filters }
    : { from: openOfficesSql(openAt), tests: { ...filters, openAt: null } };
}

/** The office's type and jurisdiction, each joined only for a filter that reads it. */
export function filterJoins(filters: OfficeListFilters): SQL {
  const type = sql`join office_types t on t.id = o.office_type_id`;
  const jurisdiction = sql`join jurisdictions j on j.id = o.jurisdiction_id`;
  return sql`${filters.levels === null ? sql`` : type}
                    ${filters.jurisdictionKinds === null ? sql`` : jurisdiction}`;
}

/** Which opening order a list begins with: the whole list's, or the one of a level of government alone. */
export type OpeningOf = { level: string | null };

type RankedPageInput = {
  states: readonly string[];
  filters: OfficeListFilters;
  sort: OfficeListSort;
  /** Absent is single-issue mode. */
  viewer?: OfficeListViewer;
  todayPagoPago: string;
  after: OfficeListAfter;
  limit: number;
  /** Leave out the offices of this opening order, which came before these. */
  pastOpening?: OpeningOf;
};

/** What every listed office of the ranked path passes, besides its state, the filters and the cursor. */
function listedSql(input: RankedPageInput): SQL[] {
  return [
    sql`o.retired_at is null`,
    sql`not o.placeholder`,
    ...(input.sort === 'deadline'
      ? [sql`o.next_filing_deadline >= ${input.todayPagoPago}::date`]
      : []),
    ...(input.pastOpening === undefined
      ? []
      : [
          sql`not exists (select from ${openingRowsSql(input.pastOpening)} w
                          where w.office_id = o.id and ${stillOpensSql(input.todayPagoPago)})`,
        ]),
  ];
}

/** The rows (place, office_id) of an opening order. */
function openingRowsSql({ level }: OpeningOf): SQL {
  return level === null
    ? sql`office_opening_order`
    : sql`(select l.place, l.office_id from office_level_order l where l.level = ${level})`;
}

/**
 * Whether the office `o` keeps its place in an opening order on `today`. A scoring run stores no
 * deadline that has passed, so one before `today` has passed since: the office then has its place by
 * Opportunity among the offices after the order, until the next run (D-1170).
 */
export function stillOpensSql(today: string): SQL {
  return sql`(o.next_filing_deadline is null or o.next_filing_deadline >= ${today}::date)`;
}

/**
 * The offices of an opening order (L-office-list) after `place`, at most `limit`, with their places. An
 * office retired since the last scoring run is left out, and one whose deadline has passed since.
 */
export async function officeOpeningPage(
  db: Db | Tx,
  input: OpeningOf & {
    place: number;
    limit: number;
    todayPagoPago: string;
    /** Offices that came before the order (L-explore-window). */
    excludeOfficeIds?: readonly string[] | null;
  },
): Promise<(OfficeListRow & { place: number })[]> {
  // index: office_opening_order_pkey, office_level_order_pkey, offices_pkey, jurisdictions_pkey
  const rows = await db.execute<OfficeListDbRow & { place: number }>(
    sql`select o.id, (o.rank_base::float8)::text as k, false as p, w.place,
               o.next_filing_deadline::text as "nextFilingDeadline", ${officeZoneSql('j')} as timezone, null::int as total
        from ${openingRowsSql(input)} w
        join offices o on o.id = w.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        where w.place > ${input.place}::int and o.retired_at is null and not o.placeholder
          and ${stillOpensSql(input.todayPagoPago)}
          and o.id <> all(${sql.param([...(input.excludeOfficeIds ?? [])])}::uuid[])
        order by w.place
        limit ${input.limit}`,
    'objects',
  );
  return rows.map((row) => ({
    id: row.id,
    k: numberKey(row.k),
    p: row.p,
    nextFilingDeadline: row.nextFilingDeadline,
    timezone: row.timezone,
    total: row.total,
    place: row.place,
  }));
}

/**
 * Whether the office aliased `o` holds the typed words, or has a title near them. A hyphen, a quote
 * mark or the word "or" is no instruction: "-dock" would ask for every office without the word.
 */
function textMatch(o: SQL, q: string): SQL {
  return sql`(${o}.search @@ plainto_tsquery('english', ${q}) or ${o}.title % ${q})`;
}

/** The offices whose text is tested in the list's own order: enough for a page of a common word. */
const LIST_TEXT_FIRST = 2_000;
/** The most offices holding a typed word that a list reads when those hold no full page. */
const LIST_TEXT_HITS = 30_000;

/**
 * How a list reads its typed words: `first` tests the first LIST_TEXT_FIRST offices of the list,
 * `matches` starts from the offices that match, and null is a list with no typed words.
 */
type TextRead = 'first' | 'matches' | null;

/**
 * The ids of the states' offices that match the typed words, at most `most` of them by the words.
 * The list's other filters, and `also`, a test of the office `o`, are asked of each office before it
 * counts, so that the limit never drops one that the list holds.
 */
export function textHits(
  q: string,
  states: readonly string[],
  filters: OfficeListFilters,
  todayPagoPago: string,
  also: SQL = sql`true`,
  most: number = LIST_TEXT_HITS,
): SQL {
  const tests = sql.join(
    [
      ...officeListFilterSql({ ...filters, minImpact: null, q: null }, todayPagoPago, sql`null`),
      also,
    ],
    sql` and `,
  );
  // index: offices_search, offices_title_near
  return sql`(select o.id from offices o
              ${filterJoins(filters)}
              where o.search @@ plainto_tsquery('english', ${q}) and o.retired_at is null
                and not o.placeholder
                and o.state = any(${sql.param(states)}::char(2)[]) and ${tests}
              limit ${most})
             union
             select h.id from offices h where h.title % ${q} and h.retired_at is null`;
}

/**
 * The page of a narrowed list: every listed office of the states is read from `offices_list` alone,
 * so a page costs the same whether many offices match or none do. Reading in sort order until enough
 * match costs one office row each, for most of the table when the matches are few or sort last.
 */
function narrowedPageSql(
  input: RankedPageInput,
  key: SortKey,
  viewer: OfficeListViewer,
  text: TextRead,
): SQL {
  const { filters, todayPagoPago } = input;
  const minImpact = filters.minImpact ?? null;
  const source = listSource(filters);
  const where = sql.join(
    [
      sql`o.state = any(${sql.param(input.states)}::char(2)[])`,
      ...listedSql(input),
      ...officeListFilterSql(
        { ...source.tests, minImpact: null, q: readsWords(filters) ? null : filters.q },
        todayPagoPago,
        impactOf(viewer),
      ),
      ...(text === 'matches' ? [sql`o.id in (select hits.id from hits)`] : []),
      // No Impact is above 100 × S × P × T, so an office below that is never scored.
      ...(minImpact === null
        ? []
        : [sql`o.scale * o.pivot * o.term_factor * 100 >= ${minImpact}::numeric`]),
      ...afterPredicate(key, input.after, false),
    ],
    sql` and `,
  );
  const limit = sql`limit ${input.limit + 1}`;
  const listed = sql`select o.id, o.jurisdiction_id, o.next_filing_deadline, o.scale, o.pivot,
                            o.term_factor,
                            ${key.order ?? sql`null::text`} as sk,
                            ${key.cmp ?? sql`null`}::text as k
                     from ${source.from} o
                     ${filterJoins(filters)}
                     where ${where}
                     order by ${key.order === null ? sql`o.id` : sql`${keyOrder(key.order, key.direction)}, o.id`}
                     ${text === 'first' ? sql`limit ${LIST_TEXT_FIRST}` : minImpact === null ? limit : sql``}`;
  const order = key.order === null ? sql`o.id` : sql`${keyOrder(sql`o.sk`, key.direction)}, o.id`;
  // The text and the Impact are worked out for one office after another in sort order, until the page
  // is full.
  const tests = [
    ...(text === 'first' && filters.q !== null ? [textMatch(sql`w`, filters.q)] : []),
    ...(minImpact === null ? [] : [sql`(${impactOf(viewer)}) >= ${minImpact}::numeric`]),
  ];
  const page =
    tests.length === 0
      ? listed
      : sql`select o.* from (${listed}) o
            ${text === 'first' ? sql`join offices w on w.id = o.id` : sql``}
            ${impactJoin(viewer, filters)}
            where ${sql.join(tests, sql` and `)}
            order by ${order}
            ${limit}`;
  const hits =
    text === 'matches' && filters.q !== null
      ? sql`with hits as materialized (${textHits(filters.q, input.states, filters, todayPagoPago)}) `
      : sql``;
  // index: offices_list, office_issues_list, office_issues_pkey, user_issues_pkey, jurisdictions_pkey
  return sql`${hits}select o.id, o.k, false as p, o.next_filing_deadline::text as "nextFilingDeadline",
                    ${officeZoneSql('j')} as timezone, null::int as total
             from (${page}) o
             join jurisdictions j on j.id = o.jurisdiction_id
             order by ${order}`;
}

/**
 * The page of a list with no filter: the first rows of every state in index order, merged. The merge
 * reads one row of each state and then only the page's own.
 */
function orderedPageSql(input: RankedPageInput, key: SortKey, viewer: OfficeListViewer): SQL {
  const limit = sql`limit ${input.limit + 1}`;
  const rest = sql.join(
    [
      ...listedSql(input),
      ...officeListFilterSql(input.filters, input.todayPagoPago, impactOf(viewer)),
      ...afterPredicate(key, input.after, false),
    ],
    sql` and `,
  );
  const branches = [...new Set(input.states)].map(
    (state) => sql`(select o.id, o.jurisdiction_id, o.next_filing_deadline,
                           ${key.order ?? sql`null::text`} as sk,
                           ${key.cmp ?? sql`null`}::text as k
                    from offices o
                    ${filterJoins(input.filters)}
                    ${impactJoin(viewer, input.filters)}
                    where o.state = ${state}::char(2) and ${rest}
                    order by ${key.order === null ? sql`o.id` : sql`${keyOrder(key.order, key.direction)}, o.id`}
                    ${limit})`,
  );
  const order = key.order === null ? sql`x.id` : sql`${keyOrder(sql`x.sk`, key.direction)}, x.id`;
  // index: offices_state_ease, offices_state_pay_sort, offices_state_pay_term,
  // offices_state_pay_hourly, offices_state_deadline, offices_state_rank, offices_state_overall,
  // offices_state_spt, jurisdictions_pkey
  return sql`select x.id, x.k, false as p, x.next_filing_deadline::text as "nextFilingDeadline",
                    ${officeZoneSql('j')} as timezone, null::int as total
             from (select x.* from (${sql.join(branches, sql` union all `)}) x
                   order by ${order} ${limit}) x
             join jurisdictions j on j.id = x.jurisdiction_id
             order by ${order}`;
}

/** The offices of a list's own order that are walked on the sort's index before the whole list is read. */
const LIST_WALK = 60_000;
/** The same for a filter that needs the offices' rows, and the most of those rows that are read. */
export const LIST_WALK_BATCH = { offices: 20_000, rows: 2_500 } as const;

/**
 * The first `most.rows` listed offices in the order of a score sort, of the filters' issues when they name
 * any: every state's part of the sort's index, merged. The issue is looked up for one office after
 * another, so the walk ends with the last office it needs and reads no offices row.
 */
function walkSql(
  input: RankedPageInput,
  key: SortKey,
  bound: SQL,
  most: { offices: number; rows: number },
): SQL {
  const { after, filters } = input;
  const where = sql.join(
    [
      ...listedSql(input),
      ...officeListFilterSql(
        {
          ...NO_LIST_FILTERS,
          excludeDistrictsOf: filters.excludeDistrictsOf ?? null,
          excludeDistrictIds: filters.excludeDistrictIds ?? null,
          excludeStates: filters.excludeStates ?? null,
          excludeOfficeIds: filters.excludeOfficeIds ?? null,
        },
        input.todayPagoPago,
        sql`null`,
      ),
      // The index starts at the cursor's key, which is a rounded copy of the stored one.
      ...(after === null || after.k === null
        ? []
        : [sql`${bound} <= ${key.bind(after.k)}::numeric + 0.000001`]),
      ...afterPredicate(key, after, false),
    ],
    sql` and `,
  );
  const branches = [...new Set(input.states)].map(
    (state) => sql`(select o.id, ${bound} as sk, ${key.cmp ?? sql`null`}::text as k
                    from offices o
                    where o.state = ${state}::char(2) and ${where}
                    order by ${keyOrder(bound, 'desc')}, o.id
                    limit ${most.offices})`,
  );
  const issue =
    filters.issueIds === null
      ? sql``
      : sql`cross join lateral (select 1 from office_issues oi
                                where oi.office_id = x.id
                                  and oi.issue_id = any(${sql.param(filters.issueIds)}::text[])
                                limit 1) i`;
  // index: offices_state_rank, offices_state_overall, offices_state_spt, office_issues_list
  return sql`select x.id, x.sk, x.k
             from (select x.* from (${sql.join(branches, sql` union all `)}) x
                   order by x.sk desc nulls last, x.id limit ${most.offices}) x
             ${issue}
             order by x.sk desc nulls last, x.id
             limit ${most.rows}`;
}

/**
 * The first offices of a score sort by their stored bound (PB-12), of the filters' issues when they name
 * any; no other filter is applied. `bound` is 100 × the stored value.
 */
export async function walkedOffices(
  db: Db | Tx,
  input: Omit<RankedPageInput, 'viewer' | 'limit'> & { sort: OfficeListScoreSort },
  most: { offices: number; rows: number } = LIST_WALK_BATCH,
): Promise<{ id: string; bound: number | null }[]> {
  const key = sortKeyOf(input.sort, input.todayPagoPago, 'ranked', SINGLE_ISSUE);
  const rows = await db.execute<{ id: string; k: string | null }>(
    walkSql({ ...input, limit: most.rows }, key, boundExpr(input.sort), most),
    'objects',
  );
  return rows.map((row) => {
    const k = numberKey(row.k);
    return { id: row.id, bound: k === null ? null : 100 * k };
  });
}

/**
 * The page of a narrowed list by a score sort when its first offices hold a full one, else null. A page
 * that is full here is the page: every office before its last one was tested.
 */
async function walkedPage(
  db: Db | Tx,
  input: RankedPageInput,
  key: SortKey,
  viewer: OfficeListViewer,
): Promise<OfficeListDbRow[] | null> {
  const { filters, sort, limit } = input;
  if (!isScoreSort(sort) || asksOpen(filters) || (input.after !== null && input.after.k === null)) {
    return null;
  }
  const bound = boundExpr(sort);
  const columns = sql`false as p, o.next_filing_deadline::text as "nextFilingDeadline", ${officeZoneSql('j')} as timezone,
                      null::int as total`;
  if (onlyIssues(filters)) {
    // index: offices_pkey, jurisdictions_pkey
    const rows = await db.execute<OfficeListDbRow>(
      sql`select x.id, x.k, ${columns}
          from (${walkSql(input, key, bound, { offices: LIST_WALK, rows: limit + 1 })}) x
          join offices o on o.id = x.id
          join jurisdictions j on j.id = o.jurisdiction_id
          order by x.sk desc nulls last, x.id`,
      'objects',
    );
    return rows.length > limit ? rows : null;
  }
  const first = await walkedOffices(db, { ...input, sort });
  if (first.length <= limit) {
    return null;
  }
  const ids = sql.param(first.map((row) => row.id));
  const tests = officeListFilterSql(
    { ...filters, issueIds: null },
    input.todayPagoPago,
    impactOf(viewer),
  );
  // index: offices_pkey, office_types_pkey, office_issues_pkey, jurisdictions_pkey
  // The fence keeps the filters' own indexes out of a read of rows already named by id.
  const rows = await withBoundedReads(db, (tx) =>
    tx.execute<OfficeListDbRow>(
      sql`select o.id, o.k, ${columns}
          from (select o.id, o.jurisdiction_id, o.next_filing_deadline, ${bound} as sk,
                       ${key.cmp ?? sql`null`}::text as k
                from (select o.* from offices o where o.id = any(${ids}::uuid[]) offset 0) o
                ${filterJoins(filters)}
                ${impactJoin(viewer, filters)}
                where ${sql.join(tests, sql` and `)}
                order by ${keyOrder(bound, 'desc')}, o.id
                limit ${limit + 1}) o
          join jurisdictions j on j.id = o.jurisdiction_id
          order by o.sk desc nulls last, o.id`,
      'objects',
    ),
  );
  return rows.length > limit ? rows : null;
}

/**
 * One page of the ranked path (steps 3 to 5) over one state or many, placeholders excluded:
 * `limit + 1` rows after `after` in the order of the sort; `total` is null (D-518). Serves `ease`,
 * `pay`, `pay_term`, `pay_hourly`, `deadline`, and `opportunity`, `overall` and `impact` for a viewer
 * with no user_issues row (PB-12). A personal `opportunity`, `overall` or `impact` list is the bound
 * scan's (civic-ranked.ts). The states are read as given, so the nation's US, which has no
 * state_rules row, is read too (D-943).
 */
export async function officeListRankedPage(
  db: Db | Tx,
  input: RankedPageInput,
): Promise<OfficeListRow[]> {
  const viewer = input.viewer ?? SINGLE_ISSUE;
  if (viewer.personal && isScoreSort(input.sort)) {
    throw new Error('A personal opportunity, overall or impact list is read by the bound scan.');
  }
  if (input.states.length === 0) {
    return [];
  }
  const key = sortKeyOf(input.sort, input.todayPagoPago, 'ranked', viewer);
  // A page that continues among the offices with no key starts after every office that has one.
  const pastKeys = input.after !== null && input.after.k === null;
  if (narrows(input.filters) || input.filters.q !== null) {
    const walked = await walkedPage(db, input, key, viewer);
    if (walked !== null) {
      return toOfficeListRows(walked, key);
    }
  }
  if (readsWords(input.filters)) {
    // A full page of the first offices is the page. Otherwise the matches are few, or sort late.
    const first = isScoreSort(input.sort)
      ? []
      : await db.execute<OfficeListDbRow>(narrowedPageSql(input, key, viewer, 'first'), 'objects');
    const rows =
      first.length > input.limit
        ? first
        : await withBoundedReads(db, (tx) =>
            tx.execute<OfficeListDbRow>(narrowedPageSql(input, key, viewer, 'matches'), 'objects'),
          );
    return toOfficeListRows(rows, key);
  }
  const statement =
    narrows(input.filters) || pastKeys
      ? narrowedPageSql(input, key, viewer, null)
      : orderedPageSql(input, key, viewer);
  const rows = await db.execute<OfficeListDbRow>(statement, 'objects');
  return toOfficeListRows(rows, key);
}

// ---------------------------------------------------------------------------------------------------
// L-forms-match

/** The most forms that apply to one declaration (E-FORM-01). */
export const FORMS_PER_DECLARATION_MAX = 50;

/**
 * The forms that apply to a declaration, in E-FORM-01's order; at most 50. The declaration's
 * ballot line is read from its row, so a caller that changed the line in a transaction passes it.
 */
export async function formsForDeclaration(db: Db | Tx, declarationId: string): Promise<FormRow[]> {
  // index: forms_lookup, forms_jurisdiction
  const rows = await db
    .select({ f: forms })
    .from(declarations)
    .innerJoin(offices, eq(offices.id, declarations.officeId))
    .innerJoin(
      forms,
      and(
        eq(forms.state, offices.state),
        or(isNull(forms.officeTypeId), eq(forms.officeTypeId, offices.officeTypeId)),
        or(isNull(forms.jurisdictionId), eq(forms.jurisdictionId, offices.jurisdictionId)),
        or(isNull(forms.ballotLine), eq(forms.ballotLine, declarations.ballotLine)),
      ),
    )
    .where(eq(declarations.id, declarationId))
    .orderBy(
      sql`case ${forms.kind} when 'declaration' then 1 when 'petition' then 2 when 'finance_registration' then 3 else 4 end`,
      sql`(${forms.jurisdictionId} is null)`,
      sql`(${forms.officeTypeId} is null)`,
      asc(forms.title),
      asc(forms.id),
    )
    .limit(FORMS_PER_DECLARATION_MAX);
  return rows.map((row) => row.f);
}

// ---------------------------------------------------------------------------------------------------
// E-OFF-10: the declared-runner prefilter. Private, ended, hidden and candidacy-linked rows, and
// declarers the viewer may not see (inactive, or a block either way: visibleUser, D-236), are left
// out here; the exact 14-day test in the jurisdiction's zone is the caller's (isListedPublicly,
// D-477).

/** One declared runner as the prefilter returns it; `announcedAtKey` is the exact microsecond keyset text. */
export type DeclaredRunnerRow = {
  id: string;
  userId: string;
  announcedAt: Date;
  /** `announced_at` in UTC as `YYYY-MM-DDTHH:MM:SS.ffffff`, the cursor's sort value. */
  announcedAtKey: string;
  electionId: string | null;
  filingDeadline: string | null;
  timezone: string | null;
};

type DeclaredRunnerDbRow = Omit<DeclaredRunnerRow, 'announcedAt'> & {
  announcedAt: Date | string;
};

// The declarer, under the alias the visibility fragment renders.
const u = alias(users, 'u');

// The from and where shared by the page and the count: listed, open, unhidden, unlinked, announced,
// by a declarer who passes `declarerTest`, and not past the deadline plus 14 days on the earliest
// US date.
function declaredRunnerScope(officeId: string, declarerTest: SQL, todayPagoPago: string): SQL {
  return sql`from declarations dc
        join ${users} ${u} on ${u.id} = dc.user_id
        join offices o on o.id = dc.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        left join elections e on e.id = dc.election_id
        where dc.office_id = ${officeId}::uuid
          and dc.is_public and dc.ended_at is null and dc.hidden_at is null and dc.candidacy_id is null
          and dc.announced_at is not null
          and (${governmentEndedOnSql('j', sql`${todayPagoPago}::date`)}) is null
          and ${declarerTest}
          and not (e.filing_deadline is not null and e.filing_deadline + 14 < ${todayPagoPago}::date)`;
}

/** The office's declared runners after the prefilter, `announced_at` descending, `id` ascending on a tie; at most `take` rows. */
export async function declaredRunnerRows(
  db: Db | Tx,
  input: {
    officeId: string;
    viewerId: string | null;
    todayPagoPago: string;
    after: { announcedAtKey: string; id: string } | null;
    take: number;
  },
): Promise<DeclaredRunnerRow[]> {
  const afterKey = input.after?.announcedAtKey ?? null;
  const afterId = input.after?.id ?? null;
  // index: declarations_office_public; blocks primary key
  const rows = await db.execute<DeclaredRunnerDbRow>(
    sql`select dc.id,
               dc.user_id as "userId",
               dc.announced_at as "announcedAt",
               to_char(dc.announced_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as "announcedAtKey",
               dc.election_id as "electionId",
               e.filing_deadline::text as "filingDeadline",
               ${officeZoneSql('j')} as timezone
        ${declaredRunnerScope(input.officeId, visibleUser(input.viewerId, u), input.todayPagoPago)}
          and (${afterKey}::text is null
               or dc.announced_at < (${afterKey}::timestamp at time zone 'UTC')
               or (dc.announced_at = (${afterKey}::timestamp at time zone 'UTC')
                   and dc.id > ${afterId}::uuid))
        order by dc.announced_at desc, dc.id
        limit ${input.take}`,
    'objects',
  );
  return rows.map((row) => ({
    ...row,
    announcedAt: row.announcedAt instanceof Date ? row.announcedAt : new Date(row.announcedAt),
  }));
}

/**
 * The prefilter's rows in one statement: `sure` counts those listed in every zone, and `edge` holds
 * the deadline and zone of each row whose deadline plus 14 days falls on today to today plus 2 on
 * the earliest US date, where only the jurisdiction's own date decides.
 */
export async function declaredRunnerCounts(
  db: Db | Tx,
  input: { officeId: string; viewerId: string | null; todayPagoPago: string },
): Promise<{ sure: number; edge: Array<{ filingDeadline: string; timezone: string | null }> }> {
  const today = sql`${input.todayPagoPago}::date`;
  // index: declarations_office_public; blocks primary key
  const rows = await db.execute<{
    sure: number;
    edge: Array<{ filingDeadline: string; timezone: string | null }>;
  }>(
    sql`select (count(*) filter (where e.filing_deadline is null
                                   or e.filing_deadline + 14 > ${today} + 2))::int as sure,
               coalesce(jsonb_agg(jsonb_build_object('filingDeadline', e.filing_deadline::text,
                                                     'timezone', ${officeZoneSql('j')}))
                          filter (where e.filing_deadline + 14 between ${today} and ${today} + 2),
                        '[]'::jsonb) as edge
        ${declaredRunnerScope(input.officeId, visibleUser(input.viewerId, u), input.todayPagoPago)}`,
    'objects',
  );
  const row = rows[0];
  return { sure: row?.sure ?? 0, edge: row?.edge ?? [] };
}
