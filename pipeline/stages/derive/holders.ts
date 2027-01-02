// Stage 10a step 1: derive officeholders from certified election results when terms are active.
// Multi-seat boards stack active certified cohorts across staggered cycles; a certified winner
// replaces a stale sourced holder only when a cited term-start rule exists, handover has arrived,
// the sourced term ended, and the sourced evidence predates handover. Pure.
import { novemberElectionDay, rulesFor } from '@citizenrun/rules';
import { mnCharterTermYears } from '@citizenrun/rules/states/mn/municipal';
import { nhCountyCommissionerTermYearsForOffice } from '@citizenrun/rules/states/nh/counties';
import { AR_MUNICIPAL_RUNOFF_OFFICE_TYPES } from '../../sources/state-results/aggregate.ts';
import {
  alSeatNextRegularElectionDate,
  alSeatTermYearsForOffice,
} from '../../sources/state-results/al-seats-and-cycles.ts';
import { mnCityTermYearsForOffice } from '../../sources/state-results/mn-city-terms.ts';
import { evaluateNyEvenYearGuard } from '../../sources/state-results/ny-dutchess.ts';
import {
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  looksPersonal,
  nameKeyReadings,
  parseName,
  personSlug,
  sourceKeyName,
} from '@citizenrun/shared';
import type {
  BElection,
  BOffice,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  BResult,
  FieldMetaRow,
  NameParts,
  Suffix,
} from '@citizenrun/shared';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import type { ConflictRow } from '../../lib/conflicts.ts';
import { listedNameParts, namedBefore } from '../local/same-on-list.ts';
import { movedSeats, nameParts } from './moved-seats.ts';
import type { SeatWin } from './moved-seats.ts';
import { idahoRegister, idahoWinners } from '../../sources/id-precincts.ts';
import {
  arkansasWinnerThreshold,
  meetsWinnerThreshold,
} from '../../sources/state-results/aggregate.ts';
import { MAJOR_PARTIES, officeAllowsBallotParty } from '../../people/party.ts';
import type { PartyDisagreementRecord } from '../../people/party.ts';
import {
  compatibleGivenName,
  matchUniquePartyPerson,
  samePersonByKnownNickname,
  suffixesConflict,
} from '../../sources/state-local-rosters/party-table.ts';
import type {
  OfficialPartyRow,
  UniquePersonCandidate,
} from '../../sources/state-local-rosters/party-table.ts';
import {
  buildOfficialPartyTable,
  resolvePartiesForTargets,
  verifiedPeopleFromSourced,
} from './party-table.ts';
import type {
  OfficialPartyFilingInput,
  OfficialPartyRow as DerivedOfficialPartyRow,
  PartyResolutionTarget,
} from './party-table.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { evaluateTermStart, termEndFor } from '../../templates/term-start.ts';
import { nextRegularContestAfter } from '../shared/contests.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import {
  effectiveEvidenceDate,
  evaluateTurnoverFreshness,
  isDynamicPrintedDate,
  isFutureRunningTermEnd,
  isOutgoingTermEnd,
  statutoryHoldoverPolicy,
} from '../shared/turnover.ts';
import type { EvidenceDateInput } from '../shared/turnover.ts';
import { normalizeSeatLabel } from './vacancies.ts';
import {
  ElectRowSchema,
  ResultStartRowSchema,
  addDays,
  addYears,
  bump,
  byteOrder,
  dayNumber,
  isCurrentHolder,
  proofEvidence,
} from './output.ts';
import type { Counts, DerivedFact, ElectRow, ResultStartRow } from './output.ts';
import {
  collectUnopposedEvidence,
  matchUnopposedWinnersToOffices,
  unopposedWinnersToResults,
} from './unopposed-holders.ts';
import type {
  UnopposedEvidenceInput,
  UnopposedOfficeWinner,
  UnopposedResultProvenance,
} from './unopposed-holders.ts';
import { detectPromotedVacancies } from './promoted-vacancies.ts';
import type {
  IncumbentSeat,
  OfficeGeo,
  PromotedReviewEntry,
  PromotedVacancy,
  SeatedWinClaim,
} from './promoted-vacancies.ts';
import { evaluateElectedSeatsStatus } from './holders-seat-outcome.ts';
import type {
  ElectedSeatStatus,
  ExplicitVacancyEvidence,
  NobodyRanProof,
  SeatAppointmentEvidence,
  SeatOutcomeReportSummary,
} from './holders-seat-outcome.ts';
import type { VacantSeatDirective } from './vacancies.ts';

/** Confirmation from an official page or meeting minutes naming a certified winner during a statutory window. */
export type WindowWinnerConfirmation = {
  readonly name: string;
  readonly confirmedOn: string;
  readonly sourceUrl?: string | null;
};

/** Multi-seat board whose partial handover stayed ambiguous rather than guessing who left. */
export type UnresolvedPartialBoardException = {
  readonly officeKey: string;
  readonly officeTitle: string;
  readonly seats: number;
  readonly winnerCount: number;
  readonly sittingCount: number;
  readonly reason: 'ambiguous_outgoing_members';
};

/** Office whose election was held and statutory first day passed with no certified winner on file. */
export type ExpiredUnknownHolderEntry = {
  readonly officeKey: string;
  readonly officeTitle: string;
  readonly electionDate: string;
  readonly termEndedOn: string;
  readonly status: 'term_ended_new_holder_unknown';
  readonly holderKeys: readonly string[];
};

type Winner = NonNullable<BResult['candidates']>[number];

/**
 * Days after an election to hold back a certified winner when the office has no cited term-start
 * rule. Most regular terms begin within 90 days (December through February 1); holding for 100
 * days keeps recent winners from being seated prematurely while keeping earlier-cycle holders
 * seated across the turnover gap.
 */
export const UNKNOWN_START_HOLD_DAYS = 100;

/** Days to hold a prior certified winner past term end when no successor result is yet on file. */
export const DERIVED_TURNOVER_HOLD_DAYS = 60;

/**
 * Days after term start beyond which a seat absent from a full current roster is left empty
 * instead of re-seating the prior election winner.
 */
export const SEAT_EMPTY_TERM_AGE_DAYS = 60;

/** Maximum gap in days between a general election and a subsequent runoff in the same cycle. */
const RUNOFF_WINDOW_DAYS = 90;

/** Days after the first day (or election day when unknown) to keep incoming-winner fields active. */
export const INCOMING_WINNER_DAYS = 100;

export type SeatClaimBasis = 'cited_term_start' | 'window_start' | 'unknown_start';

/** Explicit term override parsed from a certified result's ballot title. */
export type ContestTermOverride = {
  readonly kind: 'full' | 'short';
  readonly years: number | null;
  readonly start: string | null;
  readonly end: string | null;
  readonly end_year?: number | null | undefined;
  readonly seat_label?: string | null | undefined;
};

export type SeatClaim =
  | {
      readonly state: 'seated';
      readonly from: string;
      readonly to: string;
      readonly basis: SeatClaimBasis;
      readonly startWindow?: { readonly earliest: string; readonly latest: string };
      /** Explicit published `since` when a ballot title specifies or withholds the start date. */
      readonly publishedSince?: string | null;
      /** Explicit published `term_end` when a ballot title specifies or withholds the end date. */
      readonly publishedTermEnd?: string | null;
    }
  | {
      readonly state: 'elect';
      readonly takesOfficeOn: string | null;
      readonly basis: SeatClaimBasis;
      readonly window?: { readonly earliest: string; readonly latest: string };
    }
  | { readonly state: 'term_unknown' }
  | { readonly state: 'expired' };

/**
 * Supplemental holdover or no-contest officeholder candidate (for example, Indiana Gateway Form
 * 100R township board members). Certified election winners always seat first; fallback candidates
 * NEVER override or clash with certified winners or existing sourced holders and only fill
 * uncontested boards or unambiguous remaining open seats.
 */
export type FallbackHolderCandidate = {
  readonly officeKey: string;
  readonly sourceKey: string;
  readonly name: string;
  readonly dataset: string;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly checkedAt: string;
  readonly confidence?: 'low' | 'medium';
  readonly ruleCitation?: string;
};

export type HoldersInput = {
  readonly today: string;
  /** Two-letter state code; inferred from office slug prefix when omitted. */
  readonly state?: string;
  /** State elections, used to identify primaries that elect outright. */
  readonly elections?: readonly BElection[];
  /** Only Idaho's statutory party office, with both vacancy sources checked. */
  readonly idaho?: { elections: readonly BElection[]; blocked: ReadonlySet<string> };
  readonly offices: readonly BOffice[];
  /** Optional office reference rows carrying schedule and stagger metadata for rules lookups. */
  readonly officeRefs?: readonly OfficeRefRow[];
  /** Cited term-start rule by office slug, when known. Absent means start date is unknown. */
  readonly termStarts?: ReadonlyMap<string, TermStartRule>;
  /** Stage 7's results of the state. */
  readonly results: readonly BResult[];
  /** The `checked_at` of a result that has none: the results output's finish time. */
  readonly resultsCheckedAt: string;
  /** The dataset a result was read from, for its people's `origin.datasets`. */
  readonly datasetOf: (result: BResult) => string;
  /** Every other stage's officeholders of the state. */
  readonly holders: readonly BOfficeholder[];
  /** Every other stage's people, by key. */
  readonly people: ReadonlyMap<string, BPerson>;
  /** Optional pre-turnover baseline holder name keys by office slug (e.g. from a Dec 31 snapshot). */
  readonly baselineHolderNames?: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * ISO date (`YYYY-MM-DD`) of the `baselineHolderNames` snapshot (defaults to `<year-1>-12-31`).
   * The baseline snapshot is only applied to winners whose term starts strictly after this date.
   */
  readonly baselinePeriod?: string;
  /** Optional page/roster evidence metadata by officeholder source_key or office slug. */
  readonly turnoverEvidence?: ReadonlyMap<string, EvidenceDateInput>;
  /** Optional pre-matched unopposed/cancelled-election winners to derive alongside certified results. */
  readonly unopposedWinners?: readonly UnopposedOfficeWinner[];
  /** Optional raw unopposed evidence inputs (explicit reports, set subtraction, cancellation notices). */
  readonly unopposedEvidence?: readonly UnopposedEvidenceInput[];
  /** Optional map of jurisdiction_key -> canonical jurisdiction name for matching unopposed winners. */
  readonly jurisdictionNames?: ReadonlyMap<string, string>;
  /** Offices whose open seats stage 9b already marked for open-seat fill beside kept members. */
  readonly laterVoteOffices?: ReadonlySet<string>;
  /** Offices explicitly reported as vacant by a current source. */
  readonly vacantOffices?: ReadonlySet<string>;
  /** Offices whose list names an officer somebody else has replaced: no older winner is held there. */
  readonly replacedOffices?: ReadonlySet<string>;
  /** By office, the names a list still prints after their term: an older winner is held beside a
   * full list only when it names him. */
  readonly endedNames?: ReadonlyMap<string, readonly string[]>;
  /** Detailed active single-seat empty-seat directives by office slug (with effective day and person). */
  readonly emptySeatByOffice?: ReadonlyMap<string, VacantSeatDirective>;
  /** Multi-seat board labeled vacancies: office slug -> normalized seat label -> directive. */
  readonly vacantSeatsByBoard?: ReadonlyMap<string, ReadonlyMap<string, VacantSeatDirective>>;
  /** Offices covered by a complete current roster read without a holder for the seat. */
  readonly fullRosterOffices?: ReadonlySet<string>;
  /**
   * Optional certified general election dates (`YYYY-MM-DD`) whose full state results file has
   * been loaded. Used with statutory holdover rules to distinguish an office absent because nobody
   * ran from an election whose results have not yet been loaded.
   */
  readonly certifiedElectionDates?: ReadonlySet<string>;
  /**
   * Supplemental holdover/fallback candidates evaluated strictly AFTER certified winners. Never
   * replaces or blocks certified winners or sourced holders; fills only uncontested boards or
   * unambiguous remaining open seats.
   */
  readonly fallbackHolders?: readonly FallbackHolderCandidate[];
  /** Optional shared official party affiliation rows to fill remaining empty holder parties. */
  readonly officialPartyRows?: readonly OfficialPartyRow[];
  /** Optional Stage 8 candidate filings (Tier 2 / Tier 5 FEC) for authoritative party resolution. */
  readonly candidateFilings?: readonly OfficialPartyFilingInput[];
  /** Optional pre-built 5-tier official party rows for direct resolution. */
  readonly derivedPartyRows?: readonly DerivedOfficialPartyRow[];
  /** Optional jurisdiction metadata (county, place) by jurisdiction_key for official party table joins. */
  readonly jurisdictionInfo?: ReadonlyMap<
    string,
    { readonly county: string | null; readonly place: string | null }
  >;
  /** Optional explicit term metadata parsed from ballot titles, keyed by `BResult.source_key`. */
  readonly contestTerms?: ReadonlyMap<string, ContestTermOverride>;
  /** Optional geographic scope metadata by office slug for promoted-incumbent vacancy corroboration. */
  readonly officeGeo?: ReadonlyMap<string, OfficeGeo>;
  /** Optional official page or meeting-minutes confirmations naming certified winners during a start window. */
  readonly windowConfirmations?: ReadonlyMap<string, readonly WindowWinnerConfirmation[]>;
  /** Optional complete official papers proving nobody ran for specific offices (DN-27). */
  readonly noCandidateProofByOffice?: ReadonlyMap<string, NobodyRanProof>;
  /** Optional official minutes/body-page appointments by office slug (DN-27). */
  readonly appointmentsByOffice?: ReadonlyMap<string, SeatAppointmentEvidence>;
  /** Optional explicit official vacancy sources by office slug (DN-27). */
  readonly vacancySourcesByOffice?: ReadonlyMap<string, ExplicitVacancyEvidence>;
};

export type HoldersOutput = {
  readonly people: readonly BPerson[];
  readonly aliases: readonly BPersonAlias[];
  readonly officeholders: readonly BOfficeholder[];
  readonly elects: readonly ElectRow[];
  readonly resultStarts: readonly ResultStartRow[];
  readonly partyFacts: readonly DerivedFact[];
  readonly termEndFacts: readonly DerivedFact[];
  readonly termEndedFacts: readonly DerivedFact[];
  readonly untilFacts: readonly DerivedFact[];
  readonly promotedVacancies: readonly PromotedVacancy[];
  readonly promotedReview: readonly PromotedReviewEntry[];
  readonly unresolvedPartialBoards: readonly UnresolvedPartialBoardException[];
  readonly expiredUnknownHolderOffices: readonly ExpiredUnknownHolderEntry[];
  readonly partyFusionLines: ReadonlyMap<string, readonly string[]>;
  readonly partyDisagreements: readonly PartyDisagreementRecord[];
  readonly seatOutcomes: readonly ElectedSeatStatus[];
  readonly seatStatusSummary: SeatOutcomeReportSummary;
  readonly conflicts: readonly ConflictRow[];
  readonly replacedSourcedKeys: ReadonlySet<string>;
  readonly counts: Counts;
};

const GENERAL_KINDS: ReadonlySet<BResult['kind']> = new Set(['general', 'general_runoff']);
const PARTY_RESULT_KINDS: ReadonlySet<BResult['kind']> = new Set([
  'general',
  'general_runoff',
  'special',
  'primary',
  'primary_runoff',
]);
const DEFAULT_PARTY_LOOKBACK_YEARS = 4;
/** Stand-in lookback years by office type when `term_years` is empty; never used to end a term. */
const OFFICE_TYPE_PARTY_LOOKBACK_YEARS: Readonly<Record<string, number>> = {
  'trial-judge': 6,
  'appellate-judge': 6,
  'supreme-court': 6,
  'us-senate': 6,
};
const UNEXPIRED_KEY = /\b(?:unexpired|short-term)\b/iu;

/**
 * The optional 5th segment of a result's source_key (`office|date|kind|party|<seat>`), or null
 * when the result carries no seat/term discriminator.
 */
export function resultSeatKey(sourceKey: string): string | null {
  const parts = sourceKey.split('|');
  if (parts.length < 5) return null;
  const seat = parts.slice(4).join('|').trim();
  return seat === '' ? null : seat;
}

/**
 * The seat identity carried by a result's source_key (stripping a trailing `-short-term` marker),
 * or null when the result is whole-board / unlabelled or bare `short-term`.
 */
function seatIdentityOf(sourceKey: string): string | null {
  const raw = resultSeatKey(sourceKey);
  if (raw === null || raw === 'short-term') return null;
  return raw.endsWith('-short-term') ? raw.slice(0, -'-short-term'.length) || null : raw;
}

/** True when a later special/unexpired/runoff on `otherSeatId` can apply to `targetSeatId`. */
function seatApplies(targetSeatId: string | null, otherSeatId: string | null): boolean {
  return targetSeatId === null || otherSeatId === null || targetSeatId === otherSeatId;
}

/** Municipal office types requiring a general-election majority in AL and MS. */
const MUNICIPAL_MAJORITY_TYPES: ReadonlySet<string> = new Set([
  'mayor',
  'city-council',
  'city-officer',
]);

/** Judicial office types requiring a general-election majority in MS. */
const MS_JUDICIAL_MAJORITY_TYPES: ReadonlySet<string> = new Set([
  'supreme-court',
  'state-appellate-judge',
  'trial-judge',
]);

/**
 * True when the office's general election requires a majority vote to elect outright (either
 * because a general runoff is scheduled or state law requires a majority for that office).
 */
export function requiresGeneralMajority(
  officeState: string,
  office: Pick<BOffice, 'office_type_id' | 'seats'>,
  result: Pick<BResult, 'kind' | 'election_date'>,
  hasScheduledRunoff: boolean,
): boolean {
  if (result.kind !== 'general') return false;
  if (hasScheduledRunoff) return true;
  if (officeState === 'GA') return true;
  if (
    arkansasWinnerThreshold(
      officeState,
      result.election_date,
      result.kind,
      office.office_type_id,
    ) !== null
  ) {
    return true;
  }
  if (officeState === 'AL' && MUNICIPAL_MAJORITY_TYPES.has(office.office_type_id)) return true;
  if (
    officeState === 'MS' &&
    (MUNICIPAL_MAJORITY_TYPES.has(office.office_type_id) ||
      MS_JUDICIAL_MAJORITY_TYPES.has(office.office_type_id))
  ) {
    return true;
  }
  return false;
}

/**
 * True when a result records an explicit unopposed election without vote counts (`contested === false`,
 * between one and `officeSeats` named winners, no non-winning opponents, and no votes recorded).
 * When vote totals are present or `contested` is not explicitly `false`, vote-based checks apply.
 */
function isUnopposedWithoutVotes(result: BResult, officeSeats: number): boolean {
  if (result.contested !== false) return false;
  const candidates = result.candidates ?? [];
  const winners = candidates.filter((candidate) => candidate.winner);
  if (winners.length === 0 || winners.length > officeSeats) return false;
  if (candidates.length !== winners.length) return false;
  if (result.total_votes !== null && result.total_votes > 0) return false;
  if (result.winner_votes !== null && result.winner_votes > 0) return false;
  return candidates.every((candidate) => candidate.votes === 0);
}

/**
 * True when a result proves a clear majority (>50%) for a single-seat winner, or records an
 * explicit unopposed election without vote counts for up to `officeSeats` winners. Includes a
 * safety buffer when `total_votes` equals only the sum of named candidates (where omitted
 * write-ins could otherwise push a thin >50% margin below a majority).
 */
export function hasClearMajorityForIncoming(result: BResult, officeSeats: number): boolean {
  if (isUnopposedWithoutVotes(result, officeSeats)) return true;
  const candidates = result.candidates ?? [];
  const winners = candidates.filter((candidate) => candidate.winner);
  if (officeSeats !== 1 || winners.length !== 1) return false;
  const top = winners[0];
  if (top === undefined || top.votes <= 0) return false;
  if (result.winner_votes !== null && result.winner_votes !== top.votes) return false;
  const totalVotes = result.total_votes;
  if (totalVotes === null || totalVotes <= 0) return false;
  const namedVotes = candidates.reduce((sum, candidate) => sum + candidate.votes, 0);
  if (totalVotes < namedVotes) return false;
  if (top.votes * 2 <= totalVotes) return false;
  // When total_votes is only the sum of named candidates on a contested ballot, missing write-ins
  // could erase a razor-thin majority. Require at least a 0.5-point cushion above 50% (50.5%+).
  if (totalVotes === namedVotes && candidates.length >= 2) {
    return (top.votes * 2 - totalVotes) * 100 >= totalVotes;
  }
  return true;
}
/**
 * True when an Arkansas local November general election leader fell below the statutory threshold
 * to win outright and therefore required a December runoff before anyone could be seated.
 * County and township offices require a strict majority (>50%); municipal offices win outright
 * with a strict majority or at least 40% of votes cast and a lead of at least 20 percentage points
 * over second place (Ark. Code § 7-5-106).
 */
export function requiresArkansasLocalRunoff(
  result: BResult,
  office: Pick<BOffice, 'office_type_id' | 'seats'>,
  officeState: string,
): boolean {
  if (office.seats !== 1) return false;
  const rule = arkansasWinnerThreshold(
    officeState,
    result.election_date,
    result.kind,
    office.office_type_id,
  );
  if (rule === null) return false;
  const candidates = result.candidates ?? [];
  const winners = candidates.filter((candidate) => candidate.winner);
  if (winners.length !== 1) return false;
  const top = winners[0];
  if (top === undefined) return false;
  // Off-ballot unopposed Arkansas declarations carry contested: false, total_votes: null,
  // and a single winning candidate with 0 votes (no ballot line under Ark. Code § 7-5-207).
  if (
    result.contested === false &&
    result.total_votes === null &&
    candidates.length === 1 &&
    candidates.every((candidate) => candidate.votes === 0)
  ) {
    return false;
  }
  const totalVotes =
    result.total_votes ?? candidates.reduce((sum, candidate) => sum + candidate.votes, 0);
  const runnerUpVotes = candidates
    .filter((candidate) => candidate !== top)
    .reduce((max, candidate) => Math.max(max, candidate.votes), 0);
  return !meetsWinnerThreshold({
    rule,
    leaderVotes: top.votes,
    runnerUpVotes,
    totalVotes,
  });
}

function partyResultKindRank(kind: BResult['kind']): number {
  switch (kind) {
    case 'general_runoff':
      return 0;
    case 'general':
      return 1;
    case 'special':
      return 2;
    case 'primary_runoff':
      return 3;
    case 'primary':
      return 4;
    case 'retention':
      return 5;
  }
}

function comparePartyResultsDesc(a: BResult, b: BResult): number {
  if (a.election_date !== b.election_date) {
    return a.election_date > b.election_date ? -1 : 1;
  }
  if (a.certified !== b.certified) return a.certified ? -1 : 1;
  const kindCmp = partyResultKindRank(a.kind) - partyResultKindRank(b.kind);
  if (kindCmp !== 0) return kindCmp;
  return byteOrder(b.source_key, a.source_key);
}

function electingKindRank(kind: BResult['kind']): number {
  switch (kind) {
    case 'general_runoff':
      return 0;
    case 'general':
      return 1;
    case 'primary_runoff':
      return 2;
    case 'primary':
      return 3;
    case 'special':
      return 4;
    case 'retention':
      return 5;
  }
}

function compareGeneralDesc(a: BResult, b: BResult): number {
  if (a.election_date !== b.election_date) {
    return a.election_date > b.election_date ? -1 : 1;
  }
  const kindCmp = electingKindRank(a.kind) - electingKindRank(b.kind);
  if (kindCmp !== 0) return kindCmp;
  return byteOrder(b.source_key, a.source_key);
}

/** Provenance phrase attached when a Georgia party primary winner had no opposite-party candidate. */
export const GA_UNOPPOSED_PRIMARY_PROVENANCE = 'won the primary, no candidate of the other party';

const GA_MAJOR_PARTIES: ReadonlySet<string> = new Set(['democratic', 'republican']);

/**
 * True when a single-seat result has a strict majority winner (>50% of votes cast) under
 * Georgia's majority-vote requirement (O.C.G.A. § 21-2-501(a)(1)).
 */
function hasStrictMajorityWinner(result: BResult): boolean {
  const candidates = result.candidates ?? [];
  const winners = candidates.filter((candidate) => candidate.winner);
  if (winners.length !== 1) return false;
  const top = winners[0];
  if (top === undefined) return false;
  const totalVotes =
    result.total_votes ?? candidates.reduce((sum, candidate) => sum + candidate.votes, 0);
  return totalVotes > 0 && top.votes * 2 > totalVotes;
}

/**
 * True when a Georgia May nonpartisan single-seat general election leader failed to win a strict
 * majority (>50%) and therefore requires a June runoff under O.C.G.A. § 21-2-501(a)(1).
 */
export function requiresGeorgiaMayNonpartisanRunoff(
  result: BResult,
  office: Pick<BOffice, 'seats'>,
  officeState: string,
): boolean {
  if (
    officeState !== 'GA' ||
    result.kind !== 'general' ||
    result.party !== null ||
    result.election_date.slice(5, 7) !== '05' ||
    office.seats !== 1
  ) {
    return false;
  }
  return !hasStrictMajorityWinner(result);
}

/**
 * Finds Georgia partisan primary (or primary runoff) winners in cycles where only one major party
 * fielded candidates and no certified general/runoff result has superseded the primary. Requires a
 * strict majority (>50%) in the deciding primary or primary runoff.
 */
function georgiaUnopposedPrimaryResults(
  results: readonly BResult[],
  office: Pick<BOffice, 'seats' | 'partisan'>,
  officeState: string,
): readonly BResult[] {
  if (officeState !== 'GA' || office.seats !== 1 || office.partisan === false) return [];

  const generalYears = new Set<string>();
  for (const result of results) {
    if (
      result.certified &&
      result.party === null &&
      GENERAL_KINDS.has(result.kind) &&
      !UNEXPIRED_KEY.test(result.source_key)
    ) {
      generalYears.add(result.election_date.slice(0, 4));
    }
  }

  const primariesByYear = new Map<string, BResult[]>();
  for (const result of results) {
    if (
      (result.kind !== 'primary' && result.kind !== 'primary_runoff') ||
      result.party === null ||
      UNEXPIRED_KEY.test(result.source_key)
    ) {
      continue;
    }
    const year = result.election_date.slice(0, 4);
    const list = primariesByYear.get(year) ?? [];
    list.push(result);
    primariesByYear.set(year, list);
  }

  const selected: BResult[] = [];
  for (const [year, yearPrimaries] of primariesByYear.entries()) {
    if (generalYears.has(year)) continue;
    const partiesWithCandidates = new Set<string>();
    for (const primary of yearPrimaries) {
      if ((primary.candidates ?? []).length > 0 && primary.party !== null) {
        partiesWithCandidates.add(primary.party.toLowerCase());
      }
    }
    if (partiesWithCandidates.size !== 1) continue;
    const [soleParty] = [...partiesWithCandidates];
    if (soleParty === undefined || !GA_MAJOR_PARTIES.has(soleParty)) continue;

    const certifiedForParty = yearPrimaries.filter(
      (r) => r.certified && r.party?.toLowerCase() === soleParty,
    );
    const runoff = certifiedForParty
      .filter((r) => r.kind === 'primary_runoff')
      .sort(compareGeneralDesc)[0];
    if (runoff !== undefined) {
      if (hasStrictMajorityWinner(runoff)) selected.push(runoff);
      continue;
    }
    const primary = certifiedForParty
      .filter((r) => r.kind === 'primary')
      .sort(compareGeneralDesc)[0];
    if (primary !== undefined && hasStrictMajorityWinner(primary)) {
      selected.push(primary);
    }
  }
  return selected;
}

/**
 * True when a certified Georgia June nonpartisan runoff (labeled `primary_runoff` with no party on
 * the statewide primary runoff ballot) decides the office outright with a majority winner under
 * O.C.G.A. § 21-2-501(a)(1).
 */
function isGeorgiaJuneNonpartisanRunoffWinner(
  result: BResult,
  office: Pick<BOffice, 'seats'>,
  officeState: string,
): boolean {
  if (
    officeState !== 'GA' ||
    !result.certified ||
    result.kind !== 'primary_runoff' ||
    result.party !== null ||
    result.election_date.slice(5, 7) !== '06' ||
    UNEXPIRED_KEY.test(result.source_key)
  ) {
    return false;
  }
  if (office.seats === 1) return hasStrictMajorityWinner(result);
  const candidates = result.candidates ?? [];
  const winners = candidates.filter((candidate) => candidate.winner);
  if (winners.length === 0) return false;
  const totalVotes =
    result.total_votes ?? candidates.reduce((sum, candidate) => sum + candidate.votes, 0);
  if (totalVotes <= 0) return false;
  const thresholdNumerator = totalVotes / Math.max(1, winners.length);
  return winners.every((winner) => winner.votes * 2 > thresholdNumerator);
}

/** True when a certified nonpartisan primary elects outright with a majority winner. */
function isOutrightPrimaryWinner(
  result: BResult,
  officeState: string,
  electionsByKey: ReadonlyMap<string, BElection>,
): boolean {
  if (!result.certified || result.kind !== 'primary' || result.party !== null) return false;
  const election =
    result.election_key === null ? undefined : electionsByKey.get(result.election_key);
  const electsOutright =
    election !== undefined
      ? election.elects_outright === true
      : officeState === 'LA' || (officeState === 'GA' && result.election_date.slice(5, 7) === '05');
  if (!electsOutright) return false;
  const candidates = result.candidates ?? [];
  const winners = candidates.filter((candidate) => candidate.winner);
  if (winners.length === 0) return false;
  const totalVotes =
    result.total_votes ?? candidates.reduce((sum, candidate) => sum + candidate.votes, 0);
  if (totalVotes <= 0) return false;
  const thresholdNumerator = totalVotes / Math.max(1, winners.length);
  return winners.every((winner) => winner.votes * 2 > thresholdNumerator);
}

/**
 * True when a certified judicial retention result retained a single named judge by a strict
 * Yes majority (`retained === true` and, when vote counts are present, `yes_votes > no_votes`).
 * A No majority, tie, uncertified row, or row without a single named judge never seats anyone.
 */
export function isCertifiedRetained(result: BResult): boolean {
  if (!result.certified || result.kind !== 'retention' || result.party !== null) return false;
  if (result.retained !== true) return false;
  if (
    result.yes_votes !== null &&
    result.no_votes !== null &&
    result.yes_votes <= result.no_votes
  ) {
    return false;
  }
  const candidates = result.candidates ?? [];
  return candidates.length === 1 && candidates[0] !== undefined && candidates[0].name.trim() !== '';
}

/** True when a certified judicial retention vote retained a named sitting judge. */
function isCertifiedRetainedJudgeResult(result: BResult): boolean {
  return isCertifiedRetained(result) && !UNEXPIRED_KEY.test(result.source_key);
}

/** Winners of a result row: marked winners on regular elections, or the sole named judge on a retained retention vote. */
function resultWinners(result: BResult): readonly Winner[] {
  if (result.kind === 'retention') {
    return isCertifiedRetained(result) ? (result.candidates ?? []) : [];
  }
  return (result.candidates ?? []).filter((candidate) => candidate.winner);
}

/**
 * Certified regular generals, general runoffs, judicial retentions naming a retained judge,
 * parsed short-term special contests, outright nonpartisan primaries, and Georgia unopposed-party
 * primaries, newest first (full-term contests ahead of same-date short-term specials). Excludes
 * opaque unexpired/short-term contests without parsed term metadata and primaries superseded by a
 * same-cycle general/runoff.
 */
function certifiedElectingDesc(
  results: readonly BResult[],
  office: Pick<BOffice, 'office_type_id' | 'seats' | 'partisan'>,
  officeState: string,
  electionsByKey: ReadonlyMap<string, BElection>,
  contestTerms?: ReadonlyMap<string, ContestTermOverride>,
): { readonly electing: BResult[]; readonly gaUnopposedPrimaryKeys: ReadonlySet<string> } {
  const generals = results.filter(
    (result) =>
      result.certified &&
      result.party === null &&
      GENERAL_KINDS.has(result.kind) &&
      (!UNEXPIRED_KEY.test(result.source_key) || contestTerms?.has(result.source_key) === true) &&
      !requiresArkansasLocalRunoff(result, office, officeState) &&
      !requiresGeorgiaMayNonpartisanRunoff(result, office, officeState),
  );
  const gaJuneNonpartisanRunoffs = results.filter((result) =>
    isGeorgiaJuneNonpartisanRunoffWinner(result, office, officeState),
  );
  const decidingGenerals = [...generals, ...gaJuneNonpartisanRunoffs];
  const shortTermSpecials =
    contestTerms === undefined
      ? []
      : results.filter(
          (result) =>
            result.certified &&
            result.party === null &&
            result.kind === 'special' &&
            contestTerms.has(result.source_key),
        );
  const retentions = results.filter(
    (result) =>
      result.certified &&
      result.party === null &&
      result.kind === 'retention' &&
      !UNEXPIRED_KEY.test(result.source_key),
  );
  const outrightPrimaries = results.filter((result) => {
    if (UNEXPIRED_KEY.test(result.source_key)) return false;
    if (!isOutrightPrimaryWinner(result, officeState, electionsByKey)) return false;
    const primaryDay = dayNumber(result.election_date);
    const hasSameCycleGeneral = decidingGenerals.some((g) => {
      const gap = dayNumber(g.election_date) - primaryDay;
      return gap > 0 && gap <= RUNOFF_WINDOW_DAYS;
    });
    return !hasSameCycleGeneral;
  });
  const gaUnopposed = georgiaUnopposedPrimaryResults(results, office, officeState);
  const gaUnopposedPrimaryKeys = new Set(gaUnopposed.map((r) => r.source_key));
  return {
    electing: [
      ...decidingGenerals,
      ...retentions,
      ...shortTermSpecials,
      ...outrightPrimaries,
      ...gaUnopposed,
    ].sort(compareGeneralDesc),
    gaUnopposedPrimaryKeys,
  };
}

/** Certified regular generals (and general runoffs) with no party, newest first. */
function certifiedGeneralsDesc(results: readonly BResult[]): BResult[] {
  return results
    .filter((result) => result.certified && result.party === null && GENERAL_KINDS.has(result.kind))
    .sort(compareGeneralDesc);
}

/** The office's newest certified regular general (or general runoff), with no party. */
export function newestGeneral(results: readonly BResult[]): BResult | null {
  return certifiedGeneralsDesc(results)[0] ?? null;
}

/** All certified regular general (or general runoff) contests on the office's newest election date. */
export function newestGenerals(results: readonly BResult[]): readonly BResult[] {
  const sorted = certifiedGeneralsDesc(results);
  const newestDate = sorted[0]?.election_date;
  if (newestDate === undefined) return [];
  return sorted.filter((row) => row.election_date === newestDate);
}

/**
 * Classifies a certified general result that marks zero winners:
 * - `'no_winner'`: no candidates filed, zero votes cast, or exact tie at the top (failure to elect).
 * - `'unmarked_leader'`: candidates received votes with a clear leader whose winner flag is absent
 *   (the seat was contested and the incumbent may have lost; never apply statutory holdover).
 */
function classifyZeroWinnerResult(result: BResult): 'no_winner' | 'unmarked_leader' {
  const candidates = result.candidates ?? [];
  if (candidates.length === 0) return 'no_winner';
  const sortedVotes = candidates.map((c) => c.votes).sort((a, b) => b - a);
  const topVotes = sortedVotes[0] ?? 0;
  if (topVotes <= 0) return 'no_winner';
  const secondVotes = sortedVotes[1] ?? 0;
  if (candidates.length >= 2 && topVotes === secondVotes) return 'no_winner';
  return 'unmarked_leader';
}

export type PageVoteOutcome = 'confirmed' | 'stale_loser' | 'dispute';

export type PageVoteComparison = {
  readonly outcome: PageVoteOutcome;
  readonly matchedWinner: Winner | null;
  readonly matchedLoser: Winner | null;
};

function firstTokenWord(value: string | null | undefined): string {
  if (value === null || value === undefined) return '';
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9 ]+/gu, ' ')
      .trim()
      .split(/\s+/u)[0] ?? ''
  );
}

function isInitialOnlyMatch(a: NameParts, b: NameParts): boolean {
  const aFirst = firstTokenWord(a.first);
  const bFirst = firstTokenWord(b.first);
  if (aFirst === bFirst) return false;
  return aFirst.length === 1 || bFirst.length === 1;
}

/**
 * True when a sourced holder's parsed name refers to the same person as a ballot candidate,
 * supporting two-part surname readings, common short-name/spelling variants (such as Mike/Michael
 * and Brian/Bryan), and quoted nicknames while rejecting conflicting generational suffixes.
 */
function candidateMatchesPerson(
  holderParts: NameParts | null,
  candidateParts: NameParts,
): 'exact' | 'variant' | 'initial' | null {
  if (holderParts === null) return null;
  if (suffixesConflict(holderParts.suffix, candidateParts.suffix)) return null;
  const hReadings = nameKeyReadings(holderParts);
  const cReadings = nameKeyReadings(candidateParts);
  if (hReadings.length > 0 && cReadings.some((key) => hReadings.includes(key))) {
    return 'exact';
  }
  if (!compatibleGivenName(holderParts, candidateParts)) return null;
  return isInitialOnlyMatch(holderParts, candidateParts) ? 'initial' : 'variant';
}

/**
 * Compares a scraped/sourced page holder against the last certified contest for the seat:
 * - `'confirmed'` when the page already prints a winning candidate (exact or short-name variant);
 * - `'stale_loser'` when the page prints someone who LOST the last vote for the seat;
 * - `'dispute'` for every other name difference (for example, an appointee or special-vote winner).
 *
 * Single-initial matches that could refer to both a winner and a loser stay `'dispute'`.
 */
export function comparePageHolderToResult(input: {
  readonly holderPerson: BPerson | undefined;
  readonly lastContestWinners: readonly Winner[];
  readonly lastContestLosers: readonly Winner[];
  readonly otherActiveWinners?: readonly Winner[];
}): PageVoteComparison {
  const holderParts = personParts(input.holderPerson);
  if (holderParts === null) {
    return { outcome: 'dispute', matchedWinner: null, matchedLoser: null };
  }

  let strongWinner: Winner | null = null;
  let initialWinner: Winner | null = null;
  for (const winner of input.lastContestWinners) {
    const match = candidateMatchesPerson(holderParts, parseName(winner.name, 'auto'));
    if (match === 'exact' || match === 'variant') {
      strongWinner = winner;
      break;
    }
    if (match === 'initial' && initialWinner === null) {
      initialWinner = winner;
    }
  }
  if (strongWinner !== null) {
    return { outcome: 'confirmed', matchedWinner: strongWinner, matchedLoser: null };
  }

  let strongLoser: Winner | null = null;
  let initialLoser: Winner | null = null;
  for (const loser of input.lastContestLosers) {
    const match = candidateMatchesPerson(holderParts, parseName(loser.name, 'auto'));
    if (match === 'exact' || match === 'variant') {
      strongLoser = loser;
      break;
    }
    if (match === 'initial' && initialLoser === null) {
      initialLoser = loser;
    }
  }
  if (strongLoser !== null) {
    return { outcome: 'stale_loser', matchedWinner: null, matchedLoser: strongLoser };
  }

  if (initialWinner !== null && initialLoser !== null) {
    return { outcome: 'dispute', matchedWinner: null, matchedLoser: null };
  }
  if (initialWinner !== null) {
    return { outcome: 'confirmed', matchedWinner: initialWinner, matchedLoser: null };
  }
  if (initialLoser !== null) {
    return { outcome: 'stale_loser', matchedWinner: null, matchedLoser: initialLoser };
  }

  for (const winner of input.otherActiveWinners ?? []) {
    const match = candidateMatchesPerson(holderParts, parseName(winner.name, 'auto'));
    if (match !== null) {
      return { outcome: 'confirmed', matchedWinner: winner, matchedLoser: null };
    }
  }

  return { outcome: 'dispute', matchedWinner: null, matchedLoser: null };
}

/**
 * Whether a certified winner may replace a sourced holder. A page that already prints the winner
 * is confirmed and never replaced. A page that prints a losing candidate of the last vote for the
 * seat is stale once handover has arrived (even on multi-seat boards with no printed term end or
 * after a post-handover re-read), unless the holder row carries a post-handover `since` date.
 * Any other unexplained name difference requires a cited term-start rule, an ended term, and
 * pre-handover or stale-baseline evidence rather than silently overwriting an appointee.
 */
export function canReplaceSourcedHolder(input: {
  readonly holder: BOfficeholder;
  readonly officeSeats: number;
  readonly seatCountKnown?: boolean;
  readonly claimFrom: string;
  readonly evidenceCheckDate?: string;
  readonly electionDate: string;
  readonly winnerCount: number;
  readonly today: string;
  readonly hasCitedTermStart: boolean;
  readonly holderNameReadings?: readonly string[];
  readonly winnerNameReadings?: ReadonlySet<string>;
  readonly priorHolderNameReadings?: ReadonlySet<string>;
  readonly loserNameReadings?: ReadonlySet<string>;
  readonly holderMatchesWinner?: boolean;
  readonly holderLostLastVote?: boolean;
  readonly holderParts?: NameParts | null;
  readonly winnerParts?: readonly NameParts[];
  readonly priorHolderParts?: readonly NameParts[];
  readonly isPriorCycleWinner?: boolean;
  readonly turnoverEvidence?: EvidenceDateInput;
  readonly baselineCutoff?: string;
}): boolean {
  if (!input.hasCitedTermStart) return false;
  if (input.seatCountKnown === false) return false;
  if (input.today < input.claimFrom) return false;
  const evidenceAnchor = input.evidenceCheckDate ?? input.claimFrom;
  const { holder } = input;
  const heldPastEnd =
    holder.term_ended_on !== undefined &&
    holder.term_ended_on !== null &&
    holder.term_ended_on <= input.today;
  // A printed term end strictly beyond the 31-day outgoing-term grace window shows the sitting
  // person is serving a running future term; an older certified vote must not push them out.
  if (!heldPastEnd && isFutureRunningTermEnd(holder.term_end, input.claimFrom)) {
    return false;
  }
  const readings = input.holderNameReadings ?? [];
  const holderParts = input.holderParts ?? null;
  const matchesWinner =
    input.holderMatchesWinner === true ||
    (input.winnerNameReadings !== undefined &&
      readings.some((key) => input.winnerNameReadings?.has(key) === true)) ||
    (holderParts !== null &&
      input.winnerParts !== undefined &&
      input.winnerParts.some((winner) => samePersonByKnownNickname(holderParts, winner)));
  const printedTermEnded = isOutgoingTermEnd(holder.term_end, input.claimFrom);
  if (matchesWinner && !heldPastEnd && !printedTermEnded) return false;

  const lostLastVote =
    input.holderLostLastVote ??
    (input.loserNameReadings !== undefined &&
      readings.some((key) => input.loserNameReadings?.has(key) === true));
  const matchesPriorByReadings =
    input.priorHolderNameReadings !== undefined &&
    readings.some((key) => input.priorHolderNameReadings?.has(key) === true);
  const matchesPriorByNickname =
    holderParts !== null &&
    input.priorHolderParts !== undefined &&
    input.priorHolderParts.some((prior) => samePersonByKnownNickname(holderParts, prior));
  const matchesPriorHolder = matchesPriorByReadings || matchesPriorByNickname;

  // Evaluate turnover evidence before loser replacement so a list dated after handover naming a
  // genuinely new appointee (not in the pre-turnover baseline copy and not a losing candidate) is
  // never overridden by an older vote. However, do NOT let a printed date alone beat a certified
  // winner with a statutory first day when the listed incumbent was in the baseline copy or lost.
  let turnoverDecision: ReturnType<typeof evaluateTurnoverFreshness> | null = null;
  if (input.turnoverEvidence !== undefined) {
    const baselineCutoff =
      input.turnoverEvidence.baselineCapturedOn ??
      input.baselineCutoff ??
      `${String(Number(input.today.slice(0, 4)) - 1).padStart(4, '0')}-12-31`;
    const baselineApplies = evidenceAnchor > baselineCutoff;
    const rawPrinted = input.turnoverEvidence.printedDate ?? null;
    const dynamicPrinted = isDynamicPrintedDate(rawPrinted, input.turnoverEvidence.readOn);
    const hasPostHandoverTextChange =
      input.turnoverEvidence.textChangedOn !== undefined &&
      input.turnoverEvidence.textChangedOn !== null &&
      input.turnoverEvidence.textChangedOn >= evidenceAnchor;
    const suppressStalePrinted =
      dynamicPrinted ||
      (!hasPostHandoverTextChange && (lostLastVote || (baselineApplies && matchesPriorHolder)));
    const effectivePrinted = suppressStalePrinted ? null : rawPrinted;
    const scopedEvidence: EvidenceDateInput = baselineApplies
      ? {
          ...input.turnoverEvidence,
          printedDate: effectivePrinted,
        }
      : {
          printedDate: effectivePrinted,
          readOn: input.turnoverEvidence.readOn ?? null,
          textChangedOn: input.turnoverEvidence.textChangedOn ?? null,
        };
    const evidence = effectiveEvidenceDate(scopedEvidence);
    turnoverDecision = evaluateTurnoverFreshness({
      today: input.today,
      termStartedOn: evidenceAnchor,
      evidenceDate: evidence.effectiveDate,
      hasBaselineComparison: evidence.hasBaselineComparison,
      hasCertifiedWinner: true,
    });
    if (turnoverDecision.status === 'current') return false;
  }

  if (lostLastVote) {
    if (holder.since !== null && holder.since >= input.claimFrom) return false;
    return true;
  }

  const activeFutureTerm = isFutureRunningTermEnd(holder.term_end, input.claimFrom);
  const termEnded =
    heldPastEnd ||
    printedTermEnded ||
    (!activeFutureTerm &&
      (holder.since === null || holder.since < input.electionDate) &&
      (input.officeSeats === 1 ||
        holder.seat_up_next === true ||
        input.winnerCount >= input.officeSeats ||
        input.isPriorCycleWinner === true));
  if (!termEnded) return false;
  if (heldPastEnd) return true;
  if (holder.since !== null && holder.since >= evidenceAnchor) return false;

  if (turnoverDecision !== null && turnoverDecision.status === 'superseded_by_winner') {
    return true;
  }

  if (matchesPriorHolder) {
    return true;
  }

  const isWindowRule =
    input.evidenceCheckDate !== undefined && input.evidenceCheckDate < input.claimFrom;
  const checkedAt = holder.field_meta['person']?.checked_at ?? null;
  if (isWindowRule && checkedAt !== null && checkedAt.slice(0, 10) >= evidenceAnchor) {
    return false;
  }

  // The list's own last day of the term has come: its row is about the old term. The winner takes
  // the seat, or keeps it with the new last day. One family name with another first name may be
  // one person, so such a row stays.
  if (printedTermEnded) {
    const family = (key: string): string => key.split(' ').at(-1) ?? key;
    const winners = new Set([...(input.winnerNameReadings ?? [])].map(family));
    if (matchesWinner || !readings.some((key) => winners.has(family(key)))) return true;
  }

  return checkedAt !== null && checkedAt.slice(0, 10) < evidenceAnchor;
}

/**
 * Identifies which holders on a partially up multi-seat board sit in seats expiring at `claimFrom`
 * using winners from one term earlier (by exact readings or known nickname), matching seat labels
 * on the current or prior-term results, explicit `seat_up_next === true`, or printed outgoing term
 * ends (within 31 days of `claimFrom`). Returns the set of expiring holder `source_key`s without
 * ever guessing when ambiguous.
 */
export function inferExpiringBoardSeats(input: {
  readonly sourced: readonly BOfficeholder[];
  readonly claimFrom: string;
  readonly electionDate: string;
  readonly termYears: number | null;
  readonly sameDay: readonly BResult[];
  readonly prior: readonly BResult[];
  readonly readingsOf: (holder: BOfficeholder) => readonly string[];
  readonly partsOf?: (holder: BOfficeholder) => NameParts | null;
}): ReadonlySet<string> {
  const normSeat = (raw: string): string => normalizeSeatLabel(raw.replace(/[-_]+/gu, ' '));
  const expiring = new Set<string>();
  const priorTermWinners: Winner[] = [];
  const seatLabelsUp = new Set<string>();
  for (const result of input.sameDay) {
    const seat = seatIdentityOf(result.source_key);
    if (seat !== null) seatLabelsUp.add(normSeat(seat));
  }
  for (const result of input.prior) {
    if (input.termYears === null) break;
    const age = (dayNumber(input.electionDate) - dayNumber(result.election_date)) / 365.25;
    if (Math.abs(age - input.termYears) > 0.25) continue;
    for (const w of resultWinners(result)) priorTermWinners.push(w);
    const seat = seatIdentityOf(result.source_key);
    if (seat !== null) seatLabelsUp.add(normSeat(seat));
  }
  const priorWinnerReadings = new Set(priorTermWinners.flatMap((w) => winnerReadings(w)));
  const priorWinnerParts = priorTermWinners.map((w) => parseName(w.name, 'auto'));

  for (const holder of input.sourced) {
    if (holder.seat_up_next === true) {
      expiring.add(holder.source_key);
      continue;
    }
    if (isFutureRunningTermEnd(holder.term_end, input.claimFrom)) continue;
    const printed = holder.term_ended_on ?? holder.term_end;
    if (isOutgoingTermEnd(printed, input.claimFrom)) {
      expiring.add(holder.source_key);
      continue;
    }
    if (holder.seat_label !== null && seatLabelsUp.has(normSeat(holder.seat_label))) {
      expiring.add(holder.source_key);
      continue;
    }
    const keys = input.readingsOf(holder);
    if (keys.some((k) => priorWinnerReadings.has(k))) {
      expiring.add(holder.source_key);
      continue;
    }
    const hParts = input.partsOf?.(holder) ?? null;
    if (
      hParts !== null &&
      priorWinnerParts.some((prior) => samePersonByKnownNickname(hParts, prior))
    ) {
      expiring.add(holder.source_key);
    }
  }
  return expiring;
}

/** Who of a board leaves, stays and comes when a part of its seats was elected. Null: nothing to say. */
function partOfBoard(input: {
  readonly sourced: readonly BOfficeholder[];
  readonly seats: number;
  readonly claimFrom: string;
  readonly today: string;
  readonly termYears: number | null;
  readonly general: BResult;
  /** Every result of that day for this board: one for each ward where the wards vote apart. */
  readonly sameDay: readonly BResult[];
  /** Active winners of `sameDay` after deduplication and moved-seat filtering. */
  readonly winners: readonly Winner[];
  readonly older: readonly Winner[];
  readonly prior: readonly BResult[];
  /** The names of the list before the turn; a name that is not in it came with the new term. */
  readonly december: ReadonlySet<string> | undefined;
  readonly readingsOf: (holder: BOfficeholder) => readonly string[];
  readonly partsOf?: (holder: BOfficeholder) => NameParts | null;
  readonly evidenceOf: (holder: BOfficeholder) => EvidenceDateInput | undefined;
  readonly deferOpenSeats: boolean;
}): {
  readonly compared: readonly BOfficeholder[];
  readonly write: ReadonlySet<Winner>;
  readonly ambiguous?: true;
} | null {
  const { winners } = input;
  if (winners.length === 0) return null;
  const names = (list: readonly Winner[]) => new Set(list.flatMap((w) => winnerReadings(w)));
  const older = names(input.older);
  const losers = names(
    input.sameDay.flatMap((r) => {
      const won = new Set(resultWinners(r));
      return (r.candidates ?? []).filter((c) => !won.has(c));
    }),
  );
  const before = new Set(losers);
  const inferredExpiring = inferExpiringBoardSeats({
    sourced: input.sourced,
    claimFrom: input.claimFrom,
    electionDate: input.general.election_date,
    termYears: input.termYears,
    sameDay: input.sameDay,
    prior: input.prior,
    readingsOf: input.readingsOf,
    ...(input.partsOf === undefined ? {} : { partsOf: input.partsOf }),
  });
  for (const result of input.prior) {
    if (input.termYears === null) break;
    const age = (dayNumber(input.general.election_date) - dayNumber(result.election_date)) / 365.25;
    if (Math.abs(age - input.termYears) > 0.25) continue;
    for (const key of names(resultWinners(result))) before.add(key);
  }
  const has = (set: ReadonlySet<string>, keys: readonly string[]) => keys.some((k) => set.has(k));
  const matched = new Set<Winner>();
  // Every member of the other half is on the list: whoever is left over sat in a seat of this vote.
  const onList = new Set(input.sourced.flatMap((holder) => input.readingsOf(holder)));
  const halfKnown =
    input.older.length + winners.length === input.seats &&
    input.older.every((w) => winnerReadings(w).some((k) => onList.has(k)));
  const again: BOfficeholder[] = [];
  const left: BOfficeholder[] = [];
  let stay = 0;
  for (const holder of input.sourced) {
    const keys = input.readingsOf(holder);
    const winner = winners.find((w) => !matched.has(w) && has(new Set(winnerReadings(w)), keys));
    const heldPastEnd =
      holder.term_ended_on !== undefined &&
      holder.term_ended_on !== null &&
      holder.term_ended_on <= input.today;
    const printed = holder.term_ended_on ?? holder.term_end;
    const evidence = input.evidenceOf(holder);
    const inBaseline = input.december !== undefined && has(input.december, keys);
    const lost = has(losers, keys);
    let listCurrent = false;
    if (evidence !== undefined) {
      const dynamicPrinted = isDynamicPrintedDate(evidence.printedDate, evidence.readOn);
      const hasPostHandoverChange =
        evidence.textChangedOn !== undefined &&
        evidence.textChangedOn !== null &&
        evidence.textChangedOn >= input.claimFrom;
      const suppressPrinted = dynamicPrinted || (!hasPostHandoverChange && (lost || inBaseline));
      const resolved = effectiveEvidenceDate({
        ...evidence,
        printedDate: suppressPrinted ? null : (evidence.printedDate ?? null),
      });
      listCurrent =
        evaluateTurnoverFreshness({
          today: input.today,
          termStartedOn: input.claimFrom,
          evidenceDate: resolved.effectiveDate,
          hasBaselineComparison: resolved.hasBaselineComparison,
          hasCertifiedWinner: true,
        }).status === 'current';
    }
    if (winner !== undefined) {
      matched.add(winner);
      again.push(holder);
    } else if (
      listCurrent ||
      (!heldPastEnd && isFutureRunningTermEnd(holder.term_end, input.claimFrom)) ||
      has(older, keys) ||
      (holder.since !== null && holder.since >= input.claimFrom) ||
      (input.december !== undefined && !inBaseline)
    ) {
      stay++;
    } else if (
      halfKnown ||
      inferredExpiring.has(holder.source_key) ||
      has(before, keys) ||
      isOutgoingTermEnd(printed, input.claimFrom)
    ) {
      left.push(holder);
    } else {
      stay++;
    }
  }
  const expiredOnly = (
    ambiguous?: true,
  ): {
    readonly compared: readonly BOfficeholder[];
    readonly write: ReadonlySet<Winner>;
    readonly ambiguous?: true;
  } | null => {
    const expiredAgain = again.filter((holder) => {
      const printed = holder.term_ended_on ?? holder.term_end;
      return isOutgoingTermEnd(printed, input.claimFrom);
    });
    if (expiredAgain.length === 0) {
      return ambiguous === true ? { compared: [], write: new Set(), ambiguous: true } : null;
    }
    const expiredWrite = new Set(
      winners.filter((w) => {
        const wKeys = new Set(winnerReadings(w));
        return expiredAgain.some((h) => has(wKeys, input.readingsOf(h)));
      }),
    );
    return {
      compared: expiredAgain,
      write: expiredWrite,
      ...(ambiguous === true ? { ambiguous: true as const } : {}),
    };
  };
  // If every winner of this election is already on the list, never remove other members; only
  // refresh re-elected members whose printed term has ended.
  if (matched.size === winners.length) return expiredOnly();
  // When stage 9b already held back outgoing members and marked the board for open-seat fill,
  // yield so open-seats preserves the list-row proof while term-end facts refresh re-elected rows.
  if (input.deferOpenSeats && left.length === 0) return null;
  const fits = stay + winners.length <= input.seats;
  // Too many names: never guess who left; report as an unresolved partial-board exception while
  // still refreshing any re-elected member whose printed term ended.
  if (!fits) return expiredOnly(true);
  return { compared: [...left, ...again], write: new Set(winners) };
}

/** Election cycle year of `result`, attributing a January runoff to the prior autumn general. */
function cycleYearOf(result: BResult, generals: readonly BResult[]): number {
  const resultYear = Number(result.election_date.slice(0, 4));
  if (result.kind !== 'general_runoff') return resultYear;
  const runoffDay = dayNumber(result.election_date);
  for (const candidate of generals) {
    if (candidate.kind !== 'general' || candidate.election_date >= result.election_date) continue;
    const generalYear = Number(candidate.election_date.slice(0, 4));
    if (
      generalYear < resultYear &&
      runoffDay - dayNumber(candidate.election_date) <= RUNOFF_WINDOW_DAYS
    ) {
      return generalYear;
    }
  }
  return resultYear;
}

function safeEvaluateTermStart(
  rule: TermStartRule,
  electionYear: number,
  electionDate: string,
): ReturnType<typeof evaluateTermStart> | null {
  try {
    return evaluateTermStart(rule, electionYear, { electionDate });
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function safeTermEnd(
  rule: TermStartRule,
  electionYear: number,
  electionDate: string,
  rawStart: string,
  termYears: number,
  nextRegularElectionDate?: string | null,
): string {
  let end: string;
  if (Number.isInteger(termYears)) {
    try {
      const nextElectionDate =
        electionDate === novemberElectionDay(electionYear)
          ? novemberElectionDay(electionYear + termYears)
          : addYears(electionDate, termYears);
      end = termEndFor(rule, electionYear + termYears, { electionDate: nextElectionDate });
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      end = addYears(rawStart, termYears);
    }
  } else {
    end = addYears(rawStart, termYears);
  }
  // When a statutory transition schedules the next regular election for the same seat earlier than
  // start + termYears (e.g., even-year municipal transitions), cap the term at that successor start.
  if (
    nextRegularElectionDate !== undefined &&
    nextRegularElectionDate !== null &&
    nextRegularElectionDate > electionDate
  ) {
    const nextYear = Number(nextRegularElectionDate.slice(0, 4));
    const nextStart = safeEvaluateTermStart(rule, nextYear, nextRegularElectionDate);
    if (nextStart?.kind === 'exact' && nextStart.date > rawStart && nextStart.date < end) {
      return nextStart.date;
    }
  }
  return end;
}

/** True when an explicitly printed ballot-title end date has elapsed on `today`. */
function isPrintedEndExpired(endDate: string, today: string): boolean {
  if (endDate.endsWith('-12-31') || endDate.endsWith('-03-31')) {
    return today > endDate;
  }
  return today >= endDate;
}

/** Resolves the published `since` date for a seated `SeatClaim`. */
function publishedSinceOf(claim: Extract<SeatClaim, { readonly state: 'seated' }>): string | null {
  if (claim.publishedSince !== undefined) return claim.publishedSince;
  return claim.basis === 'cited_term_start' ? claim.from : null;
}

/** Resolves the published `term_end` date for a seated `SeatClaim`. */
function publishedTermEndOf(
  claim: Extract<SeatClaim, { readonly state: 'seated' }>,
): string | null {
  if (claim.publishedTermEnd !== undefined) return claim.publishedTermEnd;
  return claim.basis === 'cited_term_start' ? claim.to : null;
}

/**
 * Evaluates a certified result carrying explicit ballot-title term metadata (`contestTerm`):
 * applies explicit printed term years, start date, end date, end year, or short-term remainder
 * bounds without ever fabricating dates or awarding a full regular term to an undated short term.
 */
function seatClaimWithContestTerm(
  result: BResult,
  generals: readonly BResult[],
  rule: TermStartRule | null,
  termYears: number | null,
  today: string,
  contestTerm: ContestTermOverride,
  nextRegularElectionDate?: string | null,
): SeatClaim {
  const electionYear = cycleYearOf(result, generals);
  const printedStart =
    contestTerm.start !== null && contestTerm.start >= result.election_date
      ? contestTerm.start
      : null;
  const printedEnd = contestTerm.end;
  const printedEndYear =
    contestTerm.end_year ?? (printedEnd !== null ? Number(printedEnd.slice(0, 4)) : null);

  if (printedEnd !== null && isPrintedEndExpired(printedEnd, today)) {
    return { state: 'expired' };
  }

  const evaluated =
    rule === null ? null : safeEvaluateTermStart(rule, electionYear, result.election_date);
  const ruleRawStart =
    evaluated === null ? null : evaluated.kind === 'exact' ? evaluated.date : evaluated.latest;
  const ruleApplies =
    evaluated !== null &&
    ruleRawStart !== null &&
    (ruleRawStart >= result.election_date ||
      (result.kind === 'general_runoff' &&
        dayNumber(result.election_date) - dayNumber(ruleRawStart) <= RUNOFF_WINDOW_DAYS));

  if (contestTerm.kind === 'full') {
    const effectiveYears = contestTerm.years ?? termYears;
    if (printedStart !== null) {
      if (today < printedStart) {
        return { state: 'elect', takesOfficeOn: printedStart, basis: 'cited_term_start' };
      }
      let to: string;
      if (printedEnd !== null) {
        if (printedEnd <= printedStart) return { state: 'term_unknown' };
        to = printedEnd;
      } else if (effectiveYears !== null) {
        to = addYears(printedStart, effectiveYears);
        if (
          rule !== null &&
          nextRegularElectionDate !== undefined &&
          nextRegularElectionDate !== null &&
          nextRegularElectionDate > result.election_date
        ) {
          const nextYear = Number(nextRegularElectionDate.slice(0, 4));
          const nextStart = safeEvaluateTermStart(rule, nextYear, nextRegularElectionDate);
          if (nextStart?.kind === 'exact' && nextStart.date > printedStart && nextStart.date < to) {
            to = nextStart.date;
          }
        }
        if (today >= to) return { state: 'expired' };
      } else {
        return { state: 'term_unknown' };
      }
      return {
        state: 'seated',
        from: printedStart,
        to,
        basis: 'cited_term_start',
        publishedSince: printedStart,
        publishedTermEnd: to,
      };
    }

    if (rule !== null && evaluated !== null && ruleRawStart !== null && ruleApplies) {
      const from = ruleRawStart < result.election_date ? result.election_date : ruleRawStart;
      if (evaluated.kind !== 'exact') {
        const win = { earliest: evaluated.earliest, latest: evaluated.latest };
        if (today < from) {
          return { state: 'elect', takesOfficeOn: null, basis: 'window_start', window: win };
        }
        if (printedEnd !== null) {
          return {
            state: 'seated',
            from,
            to: printedEnd,
            basis: 'window_start',
            startWindow: win,
            publishedSince: null,
            publishedTermEnd: printedEnd,
          };
        }
        if (effectiveYears === null) return { state: 'term_unknown' };
        const to = safeTermEnd(
          rule,
          electionYear,
          result.election_date,
          ruleRawStart,
          effectiveYears,
          nextRegularElectionDate,
        );
        if (today >= to) return { state: 'expired' };
        return {
          state: 'seated',
          from,
          to,
          basis: 'window_start',
          startWindow: win,
          publishedSince: null,
          publishedTermEnd: null,
        };
      }
      if (today < from) {
        return { state: 'elect', takesOfficeOn: from, basis: 'cited_term_start' };
      }
      if (printedEnd !== null) {
        return {
          state: 'seated',
          from,
          to: printedEnd,
          basis: 'cited_term_start',
          publishedSince: from,
          publishedTermEnd: printedEnd,
        };
      }
      if (effectiveYears === null) return { state: 'term_unknown' };
      const to = safeTermEnd(
        rule,
        electionYear,
        result.election_date,
        ruleRawStart,
        effectiveYears,
        nextRegularElectionDate,
      );
      if (today >= to) return { state: 'expired' };
      return {
        state: 'seated',
        from,
        to,
        basis: 'cited_term_start',
        publishedSince: from,
        publishedTermEnd: to,
      };
    }

    const safeStart = addDays(result.election_date, UNKNOWN_START_HOLD_DAYS);
    if (today < safeStart) {
      return { state: 'elect', takesOfficeOn: null, basis: 'unknown_start' };
    }
    if (printedEnd !== null) {
      return {
        state: 'seated',
        from: safeStart,
        to: printedEnd,
        basis: 'unknown_start',
        publishedSince: null,
        publishedTermEnd: printedEnd,
      };
    }
    if (effectiveYears === null) return { state: 'term_unknown' };
    const endYear = Number.isInteger(effectiveYears)
      ? electionYear + effectiveYears
      : Number(addYears(result.election_date, effectiveYears).slice(0, 4));
    const safeEnd = `${String(endYear + 1)}-01-01`;
    if (today >= safeEnd) return { state: 'expired' };
    return {
      state: 'seated',
      from: safeStart,
      to: safeEnd,
      basis: 'unknown_start',
      publishedSince: null,
      publishedTermEnd: null,
    };
  }

  // Short / unexpired / remainder term.
  let from: string;
  let basis: SeatClaimBasis;
  let startWindow: { readonly earliest: string; readonly latest: string } | undefined;
  let publishedSince: string | null = null;
  let electTakesOfficeOn: string | null = null;

  if (printedStart !== null) {
    from = printedStart;
    basis = 'cited_term_start';
    publishedSince = printedStart;
    electTakesOfficeOn = printedStart;
  } else if (rule !== null && evaluated !== null && ruleRawStart !== null && ruleApplies) {
    from = ruleRawStart < result.election_date ? result.election_date : ruleRawStart;
    basis = evaluated.kind === 'exact' ? 'cited_term_start' : 'window_start';
    if (evaluated.kind !== 'exact') {
      startWindow = { earliest: evaluated.earliest, latest: evaluated.latest };
    }
  } else {
    from = addDays(result.election_date, UNKNOWN_START_HOLD_DAYS);
    basis = 'unknown_start';
  }

  let to: string;
  let publishedTermEnd: string | null = null;

  if (printedEnd !== null) {
    to = printedEnd;
    publishedTermEnd = printedEnd;
  } else if (contestTerm.years !== null) {
    if (printedStart !== null) {
      to = addYears(printedStart, contestTerm.years);
      publishedTermEnd = to;
    } else if (rule !== null && evaluated !== null && ruleRawStart !== null && ruleApplies) {
      to = safeTermEnd(
        rule,
        electionYear,
        result.election_date,
        ruleRawStart,
        contestTerm.years,
        nextRegularElectionDate,
      );
      publishedTermEnd = evaluated.kind === 'exact' ? to : null;
    } else {
      const endYear = Number.isInteger(contestTerm.years)
        ? electionYear + contestTerm.years
        : Number(addYears(result.election_date, contestTerm.years).slice(0, 4));
      to = `${String(endYear + 1)}-01-01`;
    }
    if (today >= to) return { state: 'expired' };
  } else if (printedEndYear !== null) {
    const endEval =
      rule === null
        ? null
        : safeEvaluateTermStart(rule, printedEndYear, `${String(printedEndYear)}-11-01`);
    if (endEval !== null) {
      to = endEval.kind === 'exact' ? endEval.date : endEval.latest;
      publishedTermEnd = endEval.kind === 'exact' ? to : null;
    } else {
      to = `${String(printedEndYear + 1)}-01-01`;
    }
    if (today >= to) return { state: 'expired' };
  } else {
    // Undated short/unexpired term: never award a full regular term end. End at the next
    // regular term start even when that day is also the first day of the claim.
    let nextBound: string | null = null;
    if (
      rule !== null &&
      nextRegularElectionDate !== undefined &&
      nextRegularElectionDate !== null &&
      nextRegularElectionDate > result.election_date
    ) {
      const nextYear = Number(nextRegularElectionDate.slice(0, 4));
      const nextEval = safeEvaluateTermStart(rule, nextYear, nextRegularElectionDate);
      if (nextEval !== null) {
        const candidateEnd = nextEval.kind === 'exact' ? nextEval.date : nextEval.latest;
        if (candidateEnd >= from || candidateEnd > result.election_date) {
          nextBound = candidateEnd;
        }
      }
    }
    if (nextBound !== null) {
      to = nextBound;
    } else {
      const shortCapYears = termYears !== null && termYears > 2 ? Math.min(termYears - 1, 2) : 1;
      to = `${String(electionYear + shortCapYears + 1)}-01-01`;
    }
    if (today >= to || from >= to) return { state: 'expired' };
  }

  if (today < from) {
    return {
      state: 'elect',
      takesOfficeOn: electTakesOfficeOn,
      basis,
      ...(startWindow === undefined ? {} : { window: startWindow }),
    };
  }

  return {
    state: 'seated',
    from,
    to,
    basis,
    ...(startWindow === undefined ? {} : { startWindow }),
    publishedSince,
    publishedTermEnd,
  };
}

/** Uniform-schedule variable-term state senates whose election years do not vary by district group. */
const UNIFORM_VARIABLE_SENATE_SCHEDULES: Readonly<
  Record<
    string,
    {
      readonly schedule: string;
      readonly trackSet: string;
      readonly staggerFirst: number;
    }
  >
> = {
  MN: { schedule: 'mn_senate', trackSet: 'mn_partisan', staggerFirst: 2020 },
  NJ: { schedule: 'nj_senate', trackSet: 'nj_partisan', staggerFirst: 2023 },
};

/**
 * Resolves the next regular election date strictly after `afterDate` from the state's rules module
 * for variable-term state-senate seats (`term_years === null`, e.g. MN, IL, NJ, DE, HI) when the
 * materialized election list does not yet extend far enough into the future.
 */
function nextRegularElectionDateFromRules(
  office: BOffice,
  officeState: string,
  officeRef: OfficeRefRow | undefined,
  afterDate: string,
): string | null {
  if (office.term_years !== null || office.office_type_id !== 'state-senate') {
    return null;
  }
  const rules = rulesFor(officeState);
  if (rules === null) return null;
  let ref = officeRef;
  if (ref === undefined) {
    const uniform = UNIFORM_VARIABLE_SENATE_SCHEDULES[officeState];
    if (uniform === undefined) return null;
    ref = {
      slug: office.slug,
      identity: office.slug,
      origin: 's02-known',
      template_key: null,
      office_type_id: office.office_type_id,
      jurisdiction_key: office.jurisdiction_key,
      jurisdiction_kind: 'state',
      district_key: office.district_key,
      county_geoid: null,
      party: null,
      party_selection: null,
      partisan: office.partisan,
      schedule: uniform.schedule,
      track_set: uniform.trackSet,
      stagger: [{ group: 'A', seats: office.seats, every: 2, first: uniform.staggerFirst }],
      stagger_group: 'A',
      seats: office.seats,
      body_size: office.body_size,
      term_years: null,
      pay_annual_cents: office.pay_annual_cents,
      pay_range: null,
      template_seats: null,
      population: null,
    };
  }
  if (ref.schedule === null || ref.track_set === null) return null;
  return nextRegularContestAfter(ref, officeState, rules, afterDate)?.date ?? null;
}

function termEndFromNextRegular(
  rule: TermStartRule | null,
  rawStart: string,
  electionDate: string,
  nextRegularElectionDate?: string | null,
): string | null {
  if (
    nextRegularElectionDate === undefined ||
    nextRegularElectionDate === null ||
    nextRegularElectionDate <= electionDate
  ) {
    return null;
  }
  const nextYear = Number(nextRegularElectionDate.slice(0, 4));
  if (rule !== null) {
    const nextStart = safeEvaluateTermStart(rule, nextYear, nextRegularElectionDate);
    if (nextStart !== null) {
      const nextDate = nextStart.kind === 'exact' ? nextStart.date : nextStart.latest;
      if (nextDate > rawStart) return nextDate;
    }
    return null;
  }
  const standIn = `${String(nextYear + 1)}-01-01`;
  return standIn > rawStart ? standIn : null;
}
/**
 * Whether a certified general winner is currently seated, still pending accession (`elect`),
 * expired, or unable to be bounded because `termYears` is null and no successor regular election
 * date is scheduled. Window start rules never publish an exact start date; they hold back the
 * winner until the window closes with `basis: 'window_start'`.
 */
export function seatClaim(
  result: BResult,
  generals: readonly BResult[],
  rule: TermStartRule | null,
  termYears: number | null,
  today: string,
  opts?: {
    readonly nextRegularElectionDate?: string | null;
    readonly contestTerm?: ContestTermOverride | null;
    /**
     * Date (`YYYY-MM-DD`) on which an official page or meeting minutes confirmed that a certified
     * winner took office during a statutory start window. Must fall within `[earliest, today]`.
     */
    readonly confirmedSeatedOn?: string | null;
  },
): SeatClaim {
  // A judge who won a certified retention vote already sits in the office and remains seated
  // through the new statutory term end immediately after election day.
  const retainedIncumbent = isCertifiedRetained(result);
  // New York Even-Year Election Law (L. 2023, ch. 741) and Dutchess two-year ward guard:
  // never seat expired 2023 two-year city/town winners, 2025 two-year terms ending Dec 31, 2026,
  // or 2023/2025 ward winners of Hyde Park, Poughkeepsie town, and Wappinger (take from 2026).
  if (result.office_key.startsWith('ny-')) {
    const nyGuard = evaluateNyEvenYearGuard({
      electionDate: result.election_date,
      officeTitleOrSlug: result.office_key,
      termYears: opts?.contestTerm?.years ?? termYears,
      unexpired: opts?.contestTerm?.kind === 'short',
      printedTermEnd: opts?.contestTerm?.end ?? null,
      today,
    });
    if (nyGuard.expired) {
      return { state: 'expired' };
    }
  }
  if (opts?.contestTerm !== undefined && opts.contestTerm !== null) {
    return seatClaimWithContestTerm(
      result,
      generals,
      rule,
      termYears,
      today,
      opts.contestTerm,
      opts.nextRegularElectionDate,
    );
  }
  if (rule !== null) {
    const electionYear = cycleYearOf(result, generals);
    const evaluated = safeEvaluateTermStart(rule, electionYear, result.election_date);
    if (evaluated !== null) {
      const rawStart = evaluated.kind === 'exact' ? evaluated.date : evaluated.latest;
      // A regular general's statutory term start never precedes election day; a runoff held
      // shortly after the statutory start still cannot seat its winner before the runoff itself.
      const applies =
        rawStart >= result.election_date ||
        (result.kind === 'general_runoff' &&
          dayNumber(result.election_date) - dayNumber(rawStart) <= RUNOFF_WINDOW_DAYS);
      if (applies) {
        const from = rawStart < result.election_date ? result.election_date : rawStart;
        const seatedNow = retainedIncumbent ? today >= result.election_date : today >= from;
        if (evaluated.kind !== 'exact') {
          const win = { earliest: evaluated.earliest, latest: evaluated.latest };
          const confirmedDate = opts?.confirmedSeatedOn ?? null;
          const confirmedInWindow =
            confirmedDate !== null &&
            confirmedDate >= evaluated.earliest &&
            confirmedDate <= today &&
            today >= evaluated.earliest;
          if (!seatedNow && !confirmedInWindow) {
            return { state: 'elect', takesOfficeOn: null, basis: 'window_start', window: win };
          }
          const effectiveFrom = confirmedInWindow && !seatedNow ? confirmedDate : from;
          const to =
            termYears !== null
              ? safeTermEnd(
                  rule,
                  electionYear,
                  result.election_date,
                  rawStart,
                  termYears,
                  opts?.nextRegularElectionDate,
                )
              : termEndFromNextRegular(
                  rule,
                  rawStart,
                  result.election_date,
                  opts?.nextRegularElectionDate,
                );
          if (to === null) {
            return { state: 'term_unknown' };
          }
          if (today >= to) {
            return { state: 'expired' };
          }
          return {
            state: 'seated',
            from: effectiveFrom,
            to,
            basis: 'window_start',
            startWindow: win,
          };
        }
        if (!seatedNow) {
          return { state: 'elect', takesOfficeOn: from, basis: 'cited_term_start' };
        }
        const to =
          termYears !== null
            ? safeTermEnd(
                rule,
                electionYear,
                result.election_date,
                rawStart,
                termYears,
                opts?.nextRegularElectionDate,
              )
            : termEndFromNextRegular(
                rule,
                rawStart,
                result.election_date,
                opts?.nextRegularElectionDate,
              );
        if (to === null) {
          return { state: 'term_unknown' };
        }
        if (today >= to) {
          return { state: 'expired' };
        }
        return { state: 'seated', from, to, basis: 'cited_term_start' };
      }
    }
  }
  const safeStart = retainedIncumbent
    ? result.election_date
    : addDays(result.election_date, UNKNOWN_START_HOLD_DAYS);
  if (today < safeStart) {
    return { state: 'elect', takesOfficeOn: null, basis: 'unknown_start' };
  }
  if (termYears === null) {
    const fallbackEnd = termEndFromNextRegular(
      null,
      safeStart,
      result.election_date,
      opts?.nextRegularElectionDate,
    );
    if (fallbackEnd === null) {
      return { state: 'term_unknown' };
    }
    if (today >= fallbackEnd) {
      return { state: 'expired' };
    }
    return { state: 'seated', from: safeStart, to: fallbackEnd, basis: 'unknown_start' };
  }
  // With no cited start rule on file, compute the stand-in exclusive end of 1 January of the
  // year after the term runs out. Marked `stand_in` so it is never published as a cited date.
  let endYear = Number.isInteger(termYears)
    ? cycleYearOf(result, generals) + termYears
    : Number(addYears(result.election_date, termYears).slice(0, 4));
  if (
    opts?.nextRegularElectionDate !== undefined &&
    opts.nextRegularElectionDate !== null &&
    opts.nextRegularElectionDate > result.election_date
  ) {
    const nextYear = Number(opts.nextRegularElectionDate.slice(0, 4));
    if (Number.isInteger(nextYear) && nextYear < endYear) {
      endYear = nextYear;
    }
  }
  const safeEnd = `${String(endYear + 1)}-01-01`;
  if (today >= safeEnd) {
    return { state: 'expired' };
  }
  return { state: 'seated', from: safeStart, to: safeEnd, basis: 'unknown_start' };
}

/**
 * Earliest date from which the 60-day no-winner turnover hold counts down for an expired cohort.
 * Autumn-election terms that begin in October, November, or December count from at least January 1
 * of the year after the successor election so missing autumn results hold through March 2 instead
 * of blanking in January or February.
 */
function noWinnerHoldAnchor(
  result: BResult,
  generals: readonly BResult[],
  termYears: number | null,
  expiredEnd: string,
  nextRegularElectionDate?: string | null,
): string {
  if (termYears === null) return expiredEnd;
  const electionMonth = Number(result.election_date.slice(5, 7));
  if (electionMonth < 10) return expiredEnd;
  const defaultEndYear = Number.isInteger(termYears)
    ? cycleYearOf(result, generals) + termYears
    : Number(addYears(result.election_date, termYears).slice(0, 4));
  const nextYear =
    nextRegularElectionDate !== undefined &&
    nextRegularElectionDate !== null &&
    nextRegularElectionDate > result.election_date
      ? Number(nextRegularElectionDate.slice(0, 4))
      : null;
  const voteYear = nextYear !== null && nextYear < defaultEndYear ? nextYear : defaultEndYear;
  const jan1AfterVote = `${String(voteYear + 1)}-01-01`;
  return expiredEnd > jan1AfterVote ? expiredEnd : jan1AfterVote;
}

/** Computes the end date and basis for a result whose claim has expired. */
function expiredClaimEnd(
  result: BResult,
  generals: readonly BResult[],
  rule: TermStartRule | null,
  termYears: number | null,
  nextRegularElectionDate?: string | null,
): { readonly end: string; readonly basis: 'cited' | 'stand_in' } | null {
  if (rule !== null) {
    const electionYear = cycleYearOf(result, generals);
    const evaluated = safeEvaluateTermStart(rule, electionYear, result.election_date);
    if (evaluated !== null) {
      const rawStart = evaluated.kind === 'exact' ? evaluated.date : evaluated.latest;
      const applies =
        rawStart >= result.election_date ||
        (result.kind === 'general_runoff' &&
          dayNumber(result.election_date) - dayNumber(rawStart) <= RUNOFF_WINDOW_DAYS);
      if (applies) {
        const end =
          termYears !== null
            ? safeTermEnd(
                rule,
                electionYear,
                result.election_date,
                rawStart,
                termYears,
                nextRegularElectionDate,
              )
            : termEndFromNextRegular(rule, rawStart, result.election_date, nextRegularElectionDate);
        if (end !== null) {
          return {
            end,
            basis: evaluated.kind === 'exact' ? 'cited' : 'stand_in',
          };
        }
      }
    }
  }
  if (termYears === null) {
    const fallbackEnd = termEndFromNextRegular(
      null,
      addDays(result.election_date, UNKNOWN_START_HOLD_DAYS),
      result.election_date,
      nextRegularElectionDate,
    );
    return fallbackEnd === null ? null : { end: fallbackEnd, basis: 'stand_in' };
  }
  let endYear = Number.isInteger(termYears)
    ? cycleYearOf(result, generals) + termYears
    : Number(addYears(result.election_date, termYears).slice(0, 4));
  if (
    nextRegularElectionDate !== undefined &&
    nextRegularElectionDate !== null &&
    nextRegularElectionDate > result.election_date
  ) {
    const nextYear = Number(nextRegularElectionDate.slice(0, 4));
    if (Number.isInteger(nextYear) && nextYear < endYear) {
      endYear = nextYear;
    }
  }
  return { end: `${String(endYear + 1)}-01-01`, basis: 'stand_in' };
}

/** The winner's line as the result row writes it: `<name> <votes>`. */
export function winnerQuote(winner: Winner): string {
  return `${winner.name} ${String(winner.votes)}`;
}

/** Proof quote for a result winner, preserving Yes/No totals on retention results. */
function resultWinnerQuote(result: BResult, winner: Winner): string {
  if (result.kind === 'retention' && result.yes_votes !== null && result.no_votes !== null) {
    return `${winner.name} YES ${String(result.yes_votes)} NO ${String(result.no_votes)}`;
  }
  return winnerQuote(winner);
}

/** The name part of a winner's person source key (frozen, D-1016); null when it names nobody. */
function winnerKey(winner: Winner): string | null {
  const parts = parseName(winner.name, 'auto');
  return sourceKeyName(parts.first, parts.last);
}

/** The name keys a winner's name can be read as (a two-part surname with or without its hyphen). */
export function winnerReadings(winner: Winner): readonly string[] {
  return nameKeyReadings(parseName(winner.name, 'auto'));
}

function normalizeSuffix(raw: string | null): NameParts['suffix'] {
  if (raw === null) return null;
  return parseName(`X ${raw}`, 'auto').suffix;
}

function personParts(person: BPerson | undefined): NameParts | null {
  if (person === undefined) return null;
  const parsed = parseName(person.name, 'auto');
  if (person.first_name === null && person.last_name === null) {
    return parsed;
  }
  return {
    first: person.first_name,
    middle: person.middle_name ?? parsed.middle,
    last: person.last_name,
    suffix: normalizeSuffix(person.suffix) ?? parsed.suffix,
    nickname: parsed.nickname,
  };
}

export function personReadings(person: BPerson | undefined): readonly string[] {
  const parts = personParts(person);
  return parts === null ? [] : nameKeyReadings(parts);
}

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

/** The term of an office for the winners of `cycleYear`, where a charter or a seat sets its own. */
function termYearsOfResult(office: BOffice, officeState: string, cycleYear: number): number | null {
  const mnTermYears = mnCityTermYearsForOffice(
    {
      state: officeState,
      slug: office.slug,
      districtKey: office.district_key,
      officeTypeId: office.office_type_id,
    },
    mnCharterTermYears(
      {
        state: officeState,
        jurisdictionKey: office.jurisdiction_key,
        districtKey: office.district_key,
        officeTypeId: office.office_type_id,
        title: office.title,
        slug: office.slug,
      },
      cycleYear,
      office.term_years,
    ),
  );
  const alTermYears = alSeatTermYearsForOffice(
    {
      state: officeState,
      officeTypeId: office.office_type_id,
      title: office.title,
      slug: office.slug,
    },
    mnTermYears,
  );
  return nhCountyCommissionerTermYearsForOffice(
    {
      state: officeState,
      officeTypeId: office.office_type_id,
      slug: office.slug,
      title: office.title,
    },
    cycleYear,
    alTermYears,
  );
}

/**
 * The first day of a term no rule states, to tell a list of the old term from one of the new:
 * 1 January after a vote of autumn, and else the end of the wait for an unknown first day.
 */
function estimatedFirstDay(electionDate: string): string {
  return Number(electionDate.slice(5, 7)) >= 10
    ? `${String(Number(electionDate.slice(0, 4)) + 1)}-01-01`
    : addDays(electionDate, UNKNOWN_START_HOLD_DAYS);
}

/** Days a regular election can fall later in its year than the one a term before it. */
const ELECTION_DAY_SHIFT_DAYS = 7;

/**
 * Offices the law fills by majority, or lets the place, with a runoff that can be missing from the
 * dated votes: an Idaho city may require it by ordinance (Idaho Code §§ 50-612, 50-707B), and
 * Mississippi's school boards need it (Miss. Code Ann. §§ 37-5-9, 37-7-227).
 */
const RUNOFF_BY_LAW: Readonly<Record<string, ReadonlySet<string>>> = {
  ID: new Set(['mayor', 'city-council']),
  MS: new Set(['school-board']),
};

/** Whether a vote is for the rest of a term. */
const fillsRestOfTerm = (row: Pick<BResult, 'kind' | 'source_key'>): boolean =>
  row.kind === 'special' || (GENERAL_KINDS.has(row.kind) && UNEXPIRED_KEY.test(row.source_key));

/** A vote that can have filled a seat again, with no certified winner of it on file. */
export type MissingVote = {
  /** The day of the vote; of a missing runoff the day of the first round. */
  readonly day: string;
  /** Who can have won it by the results on file; null when there are none, so anybody can. */
  readonly among: readonly string[] | null;
};

/**
 * Who stood in the runoff against the leader of a vote for one seat: the second, when the leader
 * has no majority and a runoff of the office is dated, on file or possible by law. Else nobody.
 */
function runoffRivals(
  vote: BResult,
  office: Pick<BOffice, 'office_type_id' | 'seats'>,
  state: string,
  rows: readonly Pick<BElection, 'kind'>[],
): readonly string[] {
  if (vote.kind !== 'general' && vote.kind !== 'special') return [];
  // Arkansas cities elect with 40 percent too.
  if (
    state === 'AR' &&
    AR_MUNICIPAL_RUNOFF_OFFICE_TYPES.has(office.office_type_id) &&
    !requiresArkansasLocalRunoff(vote, office, state)
  ) {
    return [];
  }
  const possible =
    RUNOFF_BY_LAW[state]?.has(office.office_type_id) === true ||
    rows.some((row) => row.kind === 'general_runoff');
  const [leader, ...others] = resultWinners(vote);
  if (!possible || leader === undefined || others.length > 0) return [];
  // The stated total can count blank ballots.
  const candidates = vote.candidates ?? [];
  const cast = candidates.reduce((sum, { votes }) => sum + votes, 0);
  if (cast === 0 || leader.votes * 2 > cast) return [];
  const rivals = candidates.filter((candidate) => candidate !== leader);
  const most = Math.max(...rivals.map(({ votes }) => votes));
  return rivals.filter(({ votes }) => votes === most).map(({ name }) => name);
}

/**
 * The votes that can have filled the one seat of an office again by `today` after `vote`, without a
 * certified winner in office: the runoff of a first round, the later days of the seat that have
 * passed, and the day by which its next regular vote must have been held by the length of the term.
 * Of a vote with a result on file only the marked winners can have won, or with a missing runoff
 * the first two. On a board the winners of the last vote sit, whatever other seats were voted on.
 */
function missingVotes(
  vote: BResult,
  firstDay: string,
  input: {
    readonly office: BOffice;
    readonly state: string;
    readonly results: readonly BResult[];
    /** The results that elect for a full term, newest first (`certifiedElectingDesc`). */
    readonly electing: readonly BResult[];
    /** The dated votes of the office. */
    readonly elections: readonly BElection[];
    readonly today: string;
  },
): readonly MissingVote[] {
  const { office, state, results, electing, elections, today } = input;
  if (office.seats !== 1) return [];
  const rows = [...elections, ...results];
  const rivals = runoffRivals(vote, office, state, rows);

  const votedOn = vote.election_date;
  const decided = (result: BResult): boolean =>
    result === vote ||
    (resultWinners(result).length > 0 && runoffRivals(result, office, state, rows).length === 0);
  const regular = electing.filter(decided);
  // The winner of a special vote can sit at once, though the first day is not known: until it counts
  // as begun, the vote counts as missing and only its winner can have won it.
  const specials = results.filter(
    (result) =>
      result.certified &&
      result.party === null &&
      fillsRestOfTerm(result) &&
      decided(result) &&
      addDays(result.election_date, UNKNOWN_START_HOLD_DAYS) <= today,
  );
  /** Whether a result is of the vote held on `day`, of the same or another round. */
  const isOfVote = (day: BElection | BResult, result: BResult): boolean => {
    const gap = Math.abs(dayNumber(day.election_date) - dayNumber(result.election_date));
    if (fillsRestOfTerm(day)) return gap === 0;
    if (fillsRestOfTerm(result)) return day.kind === 'general_runoff' && gap <= RUNOFF_WINDOW_DAYS;
    return (
      gap <= RUNOFF_WINDOW_DAYS ||
      (result.kind === 'primary' &&
        day.election_date.slice(0, 4) === result.election_date.slice(0, 4))
    );
  };
  const hasWinner = (day: BElection | BResult): boolean =>
    (fillsRestOfTerm(day) && day.election_date < firstDay) ||
    [...regular, ...specials].some((result) => isOfVote(day, result));
  // A primary fills the seat only where it can elect outright and no general of its year follows.
  // A retention vote seats nobody else.
  const fillsSeat = (row: BElection | BResult): boolean =>
    row.party === null &&
    (GENERAL_KINDS.has(row.kind) ||
      row.kind === 'special' ||
      ('elects_outright' in row &&
        row.elects_outright === true &&
        row.kind === 'primary' &&
        !rows.some(
          (other) =>
            GENERAL_KINDS.has(other.kind) &&
            other.election_date.slice(0, 4) === row.election_date.slice(0, 4),
        )));
  const canHaveWon = (day: BElection | BResult): readonly string[] | null => {
    const onFile = results.filter(
      (result) =>
        result.election_date > votedOn &&
        result.party === null &&
        (day.kind === 'primary' ? result.kind === 'primary' : fillsSeat(result)) &&
        isOfVote(day, result),
    );
    if (onFile.length === 0) return null;
    return onFile.flatMap((result) => [
      ...resultWinners(result).map(({ name }) => name),
      ...(result.certified ? runoffRivals(result, office, state, rows) : []),
    ]);
  };
  const missing: MissingVote[] = rows
    .filter(
      (row) =>
        row.election_date > votedOn &&
        row.election_date <= today &&
        fillsSeat(row) &&
        !hasWinner(row),
    )
    .map((row) => ({ day: row.election_date, among: canHaveWon(row) }));
  if (rivals.length > 0) missing.push({ day: votedOn, among: rivals });

  // Who won the rest of a term leaves with the term the last regular vote began.
  const full = electing.find((result) => result.election_date <= votedOn) ?? vote;
  const years = termYearsOfResult(office, state, cycleYearOf(full, electing));
  const termsLater = (terms: number, shift: number): string =>
    addDays(addYears(full.election_date, terms * (years ?? 0)), shift);
  if (
    years !== null &&
    termsLater(1, ELECTION_DAY_SHIFT_DAYS) <= today &&
    // The next regular vote is on file, certified or not.
    ![...regular, ...results.filter((row) => fillsSeat(row) && !fillsRestOfTerm(row))].some(
      (result) => result.election_date > votedOn,
    ) &&
    !rows.some(
      (row) =>
        row.kind === 'retention' ||
        // The next vote is dated less than two terms later: the term was made longer.
        (row.kind === 'general' &&
          row.election_date > today &&
          row.election_date < termsLater(2, -ELECTION_DAY_SHIFT_DAYS)),
    )
  ) {
    missing.push({ day: termsLater(1, ELECTION_DAY_SHIFT_DAYS), among: null });
  }
  return missing;
}

/** A certified vote whose winners are in office by `today`. */
export type StartedVote = {
  readonly result: BResult;
  readonly winners: readonly Winner[];
  readonly others: readonly Winner[];
  /** The first day of the new term when a cited rule states it; null when it is not known. */
  readonly startsOn: string | null;
  /** `startsOn`, the last day of a cited window, or an estimate (`estimatedFirstDay`). */
  readonly firstDay: string;
  /** Whether a rule states the first day, or the last day it can be. */
  readonly cited: boolean;
  /** `running`: the term lasts today. `over`: it has ended, or its length is not known. */
  readonly term: 'running' | 'over';
  /** A vote for the rest of a term: its first day is never known. */
  readonly special: boolean;
  /** The later votes for the seat with no winner on file (`missingVotes`). */
  readonly missing: readonly MissingVote[];
};

/**
 * The certified votes of an office whose winners have taken their seats by `today`, newest first,
 * by the rules that seat a winner (`certifiedElectingDesc`, `seatClaim`). A vote for the rest of a
 * term counts from UNKNOWN_START_HOLD_DAYS after its day.
 */
export function startedVotes(input: {
  readonly office: BOffice;
  readonly state: string;
  readonly results: readonly BResult[];
  readonly electionsByKey: ReadonlyMap<string, BElection>;
  /** The dated votes of the office, for `missing`. */
  readonly elections?: readonly BElection[];
  readonly rule: TermStartRule | null;
  readonly today: string;
  readonly contestTerms?: ReadonlyMap<string, ContestTermOverride>;
}): readonly StartedVote[] {
  const { office, state, results, rule, today } = input;
  const { electing, gaUnopposedPrimaryKeys } = certifiedElectingDesc(
    results,
    office,
    state,
    input.electionsByKey,
    input.contestTerms,
  );
  const scheduledRegularDates =
    office.seats === 1
      ? (input.elections ?? [])
          .filter((election) => election.kind === 'general' || election.elects_outright === true)
          .map((election) => election.election_date)
          .sort()
      : [];
  const votes: StartedVote[] = [];
  const seenKeys = new Set<string>();
  const add = (
    result: BResult,
    rest: Pick<StartedVote, 'startsOn' | 'firstDay' | 'cited' | 'term' | 'special'>,
  ): void => {
    const winners = resultWinners(result);
    if (winners.length === 0) return;
    seenKeys.add(result.source_key);
    const won = new Set(winners);
    const others = (result.candidates ?? []).filter((candidate) => !won.has(candidate));
    const missing = missingVotes(result, rest.firstDay, {
      ...input,
      electing,
      elections: input.elections ?? [],
    });
    votes.push({ result, winners, others, ...rest, missing });
  };
  for (const result of electing) {
    const runoff =
      result.kind === 'general' &&
      electing.some((newer) => {
        const gap = dayNumber(newer.election_date) - dayNumber(result.election_date);
        return newer.kind === 'general_runoff' && gap > 0 && gap <= RUNOFF_WINDOW_DAYS;
      });
    if (runoff) continue;
    const cycleYear = cycleYearOf(result, electing);
    const contestTerm = input.contestTerms?.get(result.source_key) ?? null;
    const years = contestTerm?.years ?? termYearsOfResult(office, state, cycleYear);
    const nextRegularElectionDate =
      office.seats === 1
        ? (scheduledRegularDates.find((d) => d > result.election_date) ?? null)
        : null;
    const claim = seatClaim(result, electing, rule, years, today, {
      nextRegularElectionDate,
      contestTerm,
    });
    if (claim.state === 'elect') continue;
    const waitsForNovember =
      rule === null &&
      gaUnopposedPrimaryKeys.has(result.source_key) &&
      today < `${String(cycleYear + 1)}-01-01`;
    if (waitsForNovember) continue;
    add(result, {
      startsOn: claim.state === 'seated' && claim.basis === 'cited_term_start' ? claim.from : null,
      firstDay:
        claim.state === 'seated' && claim.basis !== 'unknown_start'
          ? claim.from
          : estimatedFirstDay(result.election_date),
      cited: claim.state === 'seated' && claim.basis !== 'unknown_start',
      term: claim.state === 'seated' ? 'running' : 'over',
      special: contestTerm?.kind === 'short' || fillsRestOfTerm(result),
    });
  }
  for (const result of results) {
    if (seenKeys.has(result.source_key)) continue;
    if (!result.certified || result.party !== null) continue;
    // A primary for the rest of a term fills no seat.
    const firstDay = addDays(result.election_date, UNKNOWN_START_HOLD_DAYS);
    if (!fillsRestOfTerm(result) || today < firstDay) continue;
    add(result, { startsOn: null, firstDay, cited: false, term: 'running', special: true });
  }
  return votes.sort((a, b) => compareGeneralDesc(a.result, b.result));
}

/** A past election whose statutory term-start day has passed without any certified winner on file. */
export type ExpiredUnresolvedElection = {
  readonly electionDate: string;
  readonly termEndedOn: string;
  readonly sourceUrl: string | null;
  readonly electionKey: string | null;
  readonly reason: 'no_result' | 'uncertified_result' | 'no_certified_winner';
};

/**
 * Detects whether an office held a regular election whose statutory first day has passed on or
 * before `today` while no certified winner for that election is on file (missing results,
 * uncertified results, or a certified tie/recount with zero winners). Returns the most recent
 * such expired unresolved election, or null when a certified winner exists or no handover passed.
 */
export function findExpiredUnresolvedElection(input: {
  readonly office: BOffice;
  readonly state: string;
  readonly elections: readonly BElection[];
  readonly results: readonly BResult[];
  readonly rule: TermStartRule | null;
  readonly today: string;
}): ExpiredUnresolvedElection | null {
  const { office, elections, results, rule, today } = input;
  if (rule === null) return null;

  type CandidateElection = {
    readonly date: string;
    readonly sourceUrl: string | null;
    readonly electionKey: string | null;
  };
  const candidates = new Map<string, CandidateElection>();
  for (const el of elections) {
    if (el.office_key !== office.slug) continue;
    if (el.kind !== 'general' && el.elects_outright !== true) continue;
    if (el.election_date > today) continue;
    if (!candidates.has(el.election_date)) {
      candidates.set(el.election_date, {
        date: el.election_date,
        sourceUrl: null,
        electionKey: el.source_key,
      });
    }
  }
  for (const r of results) {
    if (r.office_key !== office.slug) continue;
    if (r.party !== null || !GENERAL_KINDS.has(r.kind)) continue;
    if (r.election_date > today) continue;
    if (UNEXPIRED_KEY.test(r.source_key)) continue;
    if (!candidates.has(r.election_date)) {
      candidates.set(r.election_date, {
        date: r.election_date,
        sourceUrl: r.source_url,
        electionKey: r.source_key,
      });
    }
  }
  if (candidates.size === 0) return null;

  const sorted = [...candidates.values()].sort((a, b) => byteOrder(b.date, a.date));
  for (const cand of sorted) {
    const year = Number(cand.date.slice(0, 4));
    const evaluated = safeEvaluateTermStart(rule, year, cand.date);
    if (evaluated === null) continue;
    const termStartDay = evaluated.kind === 'exact' ? evaluated.date : evaluated.latest;
    if (termStartDay < cand.date || termStartDay > today) continue;

    // Check if any certified general/runoff result for this cycle has at least one winner.
    const cycleResults = results.filter((r) => {
      if (r.office_key !== office.slug || r.party !== null || !GENERAL_KINDS.has(r.kind)) {
        return false;
      }
      if (UNEXPIRED_KEY.test(r.source_key)) return false;
      if (r.election_date === cand.date) return true;
      if (r.kind === 'general_runoff' && r.election_date > cand.date) {
        const gap = dayNumber(r.election_date) - dayNumber(cand.date);
        return gap > 0 && gap <= RUNOFF_WINDOW_DAYS;
      }
      return false;
    });
    const hasCertifiedWinner = cycleResults.some((r) => r.certified && resultWinners(r).length > 0);
    if (hasCertifiedWinner) return null;

    const hasUncertified = cycleResults.some((r) => !r.certified);
    const hasZeroWinnerCertified = cycleResults.some(
      (r) => r.certified && resultWinners(r).length === 0,
    );
    const sourceUrl =
      cycleResults.find((r) => r.source_url !== null)?.source_url ?? cand.sourceUrl ?? null;
    return {
      electionDate: cand.date,
      termEndedOn: termStartDay,
      sourceUrl,
      electionKey: cand.electionKey,
      reason: hasZeroWinnerCertified
        ? 'no_certified_winner'
        : hasUncertified
          ? 'uncertified_result'
          : 'no_result',
    };
  }
  return null;
}

/** A started vote as `movedSeats` reads it. */
export function seatWinOf(vote: StartedVote): SeatWin {
  return {
    officeKey: vote.result.office_key,
    electionDate: vote.result.election_date,
    resultKey: vote.result.source_key,
    firstDay: vote.firstDay,
    cited: vote.cited,
    running: vote.term === 'running',
    winners: vote.winners.map((winner) => nameParts(winner.name)),
  };
}

function winnerPerson(
  slug: string,
  key: string,
  winner: Winner,
  dataset: string,
  partyProof?: FieldMetaRow,
): BPerson {
  const sourceKey = `result:${slug}:${key}`;
  const name = collapse(winner.name);
  const parts = parseName(name, 'auto');
  return BPersonSchema.parse({
    source_key: sourceKey,
    slug: personSlug(name, sourceKey),
    name,
    first_name: parts.first,
    middle_name: parts.middle,
    last_name: parts.last,
    suffix: parts.suffix,
    party: winner.party,
    ...(winner.party !== null && partyProof !== undefined
      ? { field_meta: { party: partyProof } }
      : {}),
    photo: null,
    website: null,
    roster_only: false,
    origin: { created_by: 'bundle', key: sourceKey, datasets: [dataset] },
  });
}

function aliasesOf(person: BPerson): BPersonAlias[] {
  const values = [
    person.name,
    person.first_name !== null && person.last_name !== null
      ? `${person.first_name} ${person.last_name}`
      : null,
  ];
  const out = new Map<string, BPersonAlias>();
  for (const value of values) {
    if (value === null || value.trim() === '') continue;
    const alias = collapse(value);
    const sourceKey = `${person.source_key}|${alias}`;
    out.set(
      sourceKey,
      BPersonAliasSchema.parse({ source_key: sourceKey, person_key: person.source_key, alias }),
    );
  }
  return [...out.values()];
}

/**
 * The holder's conflict value: its person key when accepted by ConflictRowSchema, else its `since`
 * date, else its `term_end`, else the date its person proof was checked (never a person's name).
 */
function chosenValue(holder: BOfficeholder): string | null {
  const probe = (value: string | null | undefined) =>
    value != null && ConflictRowSchema.shape.chosen.shape.value.safeParse(value).success
      ? value
      : null;
  return (
    probe(holder.person_key) ??
    probe(holder.since) ??
    probe(holder.term_end) ??
    probe(holder.field_meta['person']?.checked_at.slice(0, 10))
  );
}

/**
 * Derived holders, their people and aliases, and the conflicts with sourced holders
 * (PIPE-derived step 1).
 * Offices are visited in byte order of their slugs.
 */
export function deriveHolders(input: HoldersInput): HoldersOutput {
  const counts: Counts = {};
  const byOffice = new Map<string, BResult[]>();
  const certifiedOfficeDates = new Set<string>();
  for (const result of input.results) {
    const list = byOffice.get(result.office_key) ?? [];
    list.push(result);
    byOffice.set(result.office_key, list);
    if (
      (result.certified && result.party === null && GENERAL_KINDS.has(result.kind)) ||
      isCertifiedRetainedJudgeResult(result)
    ) {
      certifiedOfficeDates.add(`${result.office_key}|${result.election_date}`);
    }
  }

  // Wire unopposed & cancelled-election winners (Paths A, B, C) into derivation with strict
  // term-start enforcement and certified-ballot precedence.
  const unopposedProvenance = new Map<string, UnopposedResultProvenance>();
  const combinedUnopposed: UnopposedOfficeWinner[] = [...(input.unopposedWinners ?? [])];
  if (input.unopposedEvidence !== undefined && input.unopposedEvidence.length > 0) {
    const collected = collectUnopposedEvidence(input.unopposedEvidence);
    if (collected.vacancies.length > 0) {
      bump(counts, 'unopposed_vacancies', collected.vacancies.length);
    }
    const { matched, unmatched } = matchUnopposedWinnersToOffices({
      winners: collected.winners,
      offices: input.offices,
      ...(input.jurisdictionNames !== undefined
        ? { jurisdictionNames: input.jurisdictionNames }
        : {}),
    });
    if (unmatched.length > 0) {
      bump(counts, 'unopposed_unmatched', unmatched.length);
    }
    combinedUnopposed.push(...matched);
  }
  if (combinedUnopposed.length > 0) {
    const converted = unopposedWinnersToResults({
      entries: combinedUnopposed,
      checkedAt: input.resultsCheckedAt,
    });
    if (converted.skippedMissingDate > 0) {
      bump(counts, 'unopposed_missing_election_date', converted.skippedMissingDate);
    }
    if (converted.skippedInvalid > 0) {
      bump(counts, 'unopposed_invalid', converted.skippedInvalid);
    }
    for (const result of converted.results) {
      // Certified ballot results always take precedence over off-ballot unopposed declarations.
      if (certifiedOfficeDates.has(`${result.office_key}|${result.election_date}`)) {
        bump(counts, 'unopposed_superseded_by_ballot');
        continue;
      }
      const list = byOffice.get(result.office_key) ?? [];
      list.push(result);
      byOffice.set(result.office_key, list);
      const prov = converted.provenanceByResultKey.get(result.source_key);
      if (prov !== undefined) {
        unopposedProvenance.set(result.source_key, prov);
      }
      bump(counts, 'unopposed_results');
    }
  }
  const current = new Map<string, BOfficeholder[]>();
  const allHoldersByOffice = new Map<string, BOfficeholder[]>();
  for (const holder of input.holders) {
    const allList = allHoldersByOffice.get(holder.office_key) ?? [];
    allList.push(holder);
    allHoldersByOffice.set(holder.office_key, allList);
    if (!isCurrentHolder(holder, input.today)) continue;
    const list = current.get(holder.office_key) ?? [];
    list.push(holder);
    current.set(holder.office_key, list);
  }
  const people = new Map<string, BPerson>();
  const aliases = new Map<string, BPersonAlias>();
  const officeholders = new Map<string, BOfficeholder>();
  const elects = new Map<string, ElectRow>();
  const resultStarts = new Map<string, ResultStartRow>();
  const partyFactsByPerson = new Map<string, DerivedFact | null>();
  const termEndFactsByHolder = new Map<string, DerivedFact | null>();
  const termEndedFactsByHolder = new Map<string, DerivedFact>();
  const unresolvedPartialBoards: UnresolvedPartialBoardException[] = [];
  const expiredUnknownHolderOffices: ExpiredUnknownHolderEntry[] = [];
  const partyFusionLines = new Map<string, readonly string[]>();
  const partyDisagreements: PartyDisagreementRecord[] = [];
  const conflicts: ConflictRow[] = [];
  const replacedSourcedKeys = new Set<string>();

  const idaho = input.idaho
    ? idahoWinners({
        ...input,
        elections: input.idaho.elections,
        blocked: new Set([
          ...input.idaho.blocked,
          ...input.holders
            .filter((h) => h.until === null || h.until >= '2026-05-27')
            .map((h) => h.office_key),
        ]),
      })
    : null;
  const electionsByKey = new Map<string, BElection>(
    (input.elections ?? []).map((election) => [election.source_key, election]),
  );
  const recordPartyFact = (
    personKey: string,
    party: string,
    proof: FieldMetaRow,
    fusionLines: readonly string[] | null,
    countKey: string,
  ): void => {
    const prior = partyFactsByPerson.get(personKey);
    if (prior === null) return;
    if (prior !== undefined) {
      if (prior.value !== party) {
        partyFactsByPerson.set(personKey, null);
        partyFusionLines.delete(personKey);
      }
      return;
    }
    partyFactsByPerson.set(personKey, {
      table: 'people',
      key: personKey,
      field: 'party',
      value: party,
      evidence: proofEvidence(party, proof),
      origin: 's10-derive',
      meta: proof,
    });
    if (fusionLines !== null && fusionLines.length >= 2) {
      partyFusionLines.set(personKey, fusionLines);
    }
    bump(counts, countKey);
  };

  type BallotLineCandidate = {
    readonly candidate: Winner;
    readonly party: string;
    readonly exactWinner: boolean;
  };

  const holderIsAppointedWithoutVote = (holder: BOfficeholder): boolean => {
    const personMeta = holder.field_meta['person'];
    if (personMeta === undefined) return false;
    const quote = personMeta.quote ?? '';
    return /\b(?:appointed|appointment)\b/iu.test(quote) && !/\belected\b/iu.test(quote);
  };

  const voteTermHasBegun = (
    officeSlug: string,
    voteDate: string,
    resultKey: string | null,
    holderTermEnd: string | null,
  ): boolean => {
    if (voteDate > input.today) return false;
    if (resultKey !== null) {
      const contestTerm = input.contestTerms?.get(resultKey);
      if (
        contestTerm !== undefined &&
        contestTerm.start !== null &&
        contestTerm.start >= voteDate &&
        contestTerm.start > input.today
      ) {
        return false;
      }
    }
    const rule = input.termStarts?.get(officeSlug) ?? null;
    if (rule !== null) {
      const electionYear = Number(voteDate.slice(0, 4));
      const evaluated = safeEvaluateTermStart(rule, electionYear, voteDate);
      if (evaluated !== null) {
        const start = evaluated.kind === 'exact' ? evaluated.date : evaluated.earliest;
        if (start >= voteDate && start > input.today) {
          return false;
        }
      }
    }
    if (
      holderTermEnd !== null &&
      holderTermEnd > input.today &&
      voteDate < holderTermEnd &&
      dayNumber(holderTermEnd) - dayNumber(voteDate) <= 120
    ) {
      return false;
    }
    return true;
  };

  const voteBeganHolderTerm = (
    officeSlug: string,
    voteDate: string,
    termStart: string | null,
    regularDates: readonly string[],
    opts: { readonly resultKey?: string | null; readonly holderTermEnd?: string | null } = {},
  ): boolean => {
    if (voteDate > input.today) return false;
    if (
      !voteTermHasBegun(officeSlug, voteDate, opts.resultKey ?? null, opts.holderTermEnd ?? null)
    ) {
      return false;
    }
    if (termStart === null) return true;
    // `holder.since` records continuous service start (often 1+ terms ago for a re-elected
    // incumbent). Allow a certified re-election (`voteDate > termStart`) once its term has begun
    // on `input.today`, while still rejecting pre-handover next-term votes above.
    if (voteDate > termStart) return true;
    for (const regDate of regularDates) {
      if (regDate > voteDate && regDate <= termStart) {
        return false;
      }
    }
    return true;
  };

  const fillSourcedHolderParties = (
    office: BOffice,
    sourced: readonly BOfficeholder[],
    results: readonly BResult[],
  ): void => {
    // Rule 4: Office must be explicitly partisan (`true`). Refuse `false` and `null`.
    if (sourced.length === 0 || !officeAllowsBallotParty(office.partisan)) return;
    const lookbackYears =
      office.term_years ??
      OFFICE_TYPE_PARTY_LOOKBACK_YEARS[office.office_type_id] ??
      DEFAULT_PARTY_LOOKBACK_YEARS;
    // Rule 3: Only certified results (general/special winners, or primary of sole nominee whose
    // certified general contest was won). Add a 120-day handover buffer to lookbackYears because
    // a November election's N-year term starts ~60 days later in January and runs through January
    // of election_year + N + 1 (DN-17 Case 17).
    const partyResults = results
      .filter(
        (r) =>
          r.certified &&
          PARTY_RESULT_KINDS.has(r.kind) &&
          r.election_date <= input.today &&
          addDays(addYears(r.election_date, lookbackYears), 120) > input.today,
      )
      .sort(comparePartyResultsDesc);
    if (partyResults.length === 0) return;

    const regularDates =
      office.seats === 1 ? (regularElectionDatesByOffice.get(office.slug) ?? []) : [];
    const certifiedGeneralWinYears = new Map<string, Set<string>>();
    for (const r of partyResults) {
      if (r.kind !== 'general' && r.kind !== 'general_runoff' && r.kind !== 'special') continue;
      const year = r.election_date.slice(0, 4);
      for (const candidate of r.candidates ?? []) {
        if (!candidate.winner) continue;
        const cParts = parseName(candidate.name, 'auto');
        for (const rk of nameKeyReadings(cParts)) {
          const key = `${rk}|${cParts.suffix ?? ''}`;
          const years = certifiedGeneralWinYears.get(key) ?? new Set<string>();
          years.add(year);
          certifiedGeneralWinYears.set(key, years);
        }
      }
    }

    const allSourcedParts: NameParts[] = [];
    for (const h of sourced) {
      const p = personParts(input.people.get(h.person_key));
      if (p !== null) allSourcedParts.push(p);
    }

    for (const holder of sourced) {
      const person = input.people.get(holder.person_key);
      if (person === undefined) continue;
      // Rule 8: Appointed holder without a vote for this seat gets no ballot line.
      if (holderIsAppointedWithoutVote(holder)) continue;
      const targetParts = personParts(person);
      const readings = targetParts === null ? [] : nameKeyReadings(targetParts);
      if (targetParts === null || readings.length === 0) continue;

      type MatchedContestLines = {
        readonly result: BResult;
        readonly lines: readonly string[];
        readonly firstMatch: BallotLineCandidate;
        readonly isCertifiedWinner: boolean;
        readonly checkedAt: string;
      };
      const eligibleContests: MatchedContestLines[] = [];

      for (const result of partyResults) {
        // Rule 2: Vote day must be the vote that began this term (or a seated re-election).
        if (
          !voteBeganHolderTerm(office.slug, result.election_date, holder.since, regularDates, {
            resultKey: result.source_key,
            holderTermEnd: holder.term_end,
          })
        ) {
          continue;
        }
        const resCheckedAt = result.checked_at ?? input.resultsCheckedAt;
        const isPrimary = result.kind === 'primary' || result.kind === 'primary_runoff';
        const year = result.election_date.slice(0, 4);
        const candidatesWithParty: UniquePersonCandidate<BallotLineCandidate>[] = [];
        for (const candidate of result.candidates ?? []) {
          // Rule 3: Take ONLY winners (never losers).
          if (!candidate.winner) continue;
          const party = candidate.party ?? (isPrimary ? result.party : null);
          if (party === null) continue;
          const cParts = parseName(candidate.name, 'auto');
          if (isPrimary) {
            // A primary line counts ONLY when the same person won a certified general/special
            // election for this exact office in the same cycle.
            const wonGeneral = nameKeyReadings(cParts).some((rk) =>
              certifiedGeneralWinYears.get(`${rk}|${cParts.suffix ?? ''}`)?.has(year),
            );
            if (!wonGeneral) continue;
          }
          const exactWinner =
            result.certified && !isPrimary && result.party === null && candidate.winner;
          candidatesWithParty.push({
            item: { candidate, party, exactWinner },
            parts: cParts,
          });
        }
        if (candidatesWithParty.length === 0) continue;

        // Rule 5 / Case 11: Strict suffix equality (refuse one-sided father/son suffixes).
        let matched = candidatesWithParty
          .filter((entry) => {
            if (targetParts.suffix !== entry.parts.suffix) return false;
            const wReadings = nameKeyReadings(entry.parts);
            return wReadings.length > 0 && wReadings.some((k) => readings.includes(k));
          })
          .map((entry) => entry.item);

        if (matched.length === 0) {
          matched = [
            ...matchUniquePartyPerson(
              targetParts,
              allSourcedParts,
              candidatesWithParty.filter((entry) => targetParts.suffix === entry.parts.suffix),
            ),
          ];
        }
        if (matched.length === 0) continue;

        const orderedLines: string[] = [];
        for (const item of matched) {
          if (!orderedLines.includes(item.party)) orderedLines.push(item.party);
        }
        const firstMatch = matched[0];
        if (firstMatch === undefined || orderedLines.length === 0) continue;
        if (orderedLines.length >= 2) {
          const distinctNames = new Set(
            matched.map((m) => winnerReadings(m.candidate)[0] ?? collapse(m.candidate.name)),
          );
          if (distinctNames.size !== 1) continue;
        }
        eligibleContests.push({
          result,
          lines: orderedLines,
          firstMatch,
          isCertifiedWinner: matched.every((m) => m.exactWinner),
          checkedAt: resCheckedAt,
        });
      }

      if (eligibleContests.length === 0) continue;

      // Focus on the newest eligible election date that began this term.
      const newestDate = eligibleContests[0]?.result.election_date;
      const onNewestDate = eligibleContests.filter((c) => c.result.election_date === newestDate);

      // Rule 10: Check disagreement across distinct sources on the same vote day.
      const bySource = new Map<string, string[]>();
      for (const contest of onNewestDate) {
        const srcKey = contest.result.source_url ?? contest.result.source_key;
        const list = bySource.get(srcKey) ?? [];
        for (const line of contest.lines) {
          if (!list.includes(line)) list.push(line);
        }
        bySource.set(srcKey, list);
      }
      const sourceSignatures = new Set(
        [...bySource.values()].map((lines) => [...lines].sort().join('|')),
      );
      if (sourceSignatures.size > 1) {
        partyFactsByPerson.set(person.source_key, null);
        partyFusionLines.delete(person.source_key);
        partyDisagreements.push({
          personKey: person.source_key,
          officeKey: office.slug,
          parties: [...new Set([...bySource.values()].flat())].sort(),
          sources: [...bySource.keys()].sort(),
        });
        bump(counts, 'party_disagreement_withheld');
        continue;
      }

      const combinedLines: string[] = [];
      for (const contest of onNewestDate) {
        for (const line of contest.lines) {
          if (!combinedLines.includes(line)) combinedLines.push(line);
        }
      }
      const primaryContest = onNewestDate[0];
      if (primaryContest === undefined || combinedLines.length === 0) continue;

      // Rule 10: If the sourced holder already carries a party that disagrees with the certified
      // winning ballot line for this term, log the disagreement and show NEITHER.
      if (person.party !== null) {
        const majorLines = combinedLines.filter((line) => MAJOR_PARTIES.has(line));
        const agrees =
          majorLines.length < 2 &&
          (combinedLines.includes(person.party) || combinedLines[0] === person.party);
        if (!agrees) {
          partyFactsByPerson.set(person.source_key, null);
          partyFusionLines.delete(person.source_key);
          const sources = [
            ...(person.field_meta?.['party']?.source_url
              ? [person.field_meta['party'].source_url]
              : []),
            ...bySource.keys(),
          ].sort();
          partyDisagreements.push({
            personKey: person.source_key,
            officeKey: office.slug,
            parties: [...new Set([person.party, ...combinedLines])].sort(),
            sources: [...new Set(sources)],
          });
          bump(counts, 'party_disagreement_withheld');
        }
        continue;
      }

      const year = primaryContest.result.election_date.slice(0, 4);
      const majorLines = combinedLines.filter((line) => MAJOR_PARTIES.has(line));

      // Rule 6 / Case 4: Cross-filed winner on BOTH major parties -> keep both lines, NO single person party.
      if (majorLines.length >= 2) {
        partyFusionLines.set(person.source_key, combinedLines);
        bump(counts, 'derived_holder_party_cross_filed');
        continue;
      }

      const resolvedParty = majorLines[0] ?? combinedLines[0] ?? primaryContest.firstMatch.party;
      const fusionLines = combinedLines.length >= 2 ? combinedLines : null;
      const quote =
        fusionLines !== null
          ? `${collapse(primaryContest.firstMatch.candidate.name)} (ran as ${fusionLines.join(' / ')}, ${year})`
          : primaryContest.isCertifiedWinner
            ? winnerQuote(primaryContest.firstMatch.candidate)
            : `${collapse(primaryContest.firstMatch.candidate.name)} (ran as ${resolvedParty}, ${year})`;

      recordPartyFact(
        person.source_key,
        resolvedParty,
        {
          source_url: primaryContest.result.source_url,
          quote,
          confidence: 'low',
          checked_at: primaryContest.checkedAt,
          derived: { rule: 'result_winner', inputs: [primaryContest.result.source_key] },
        },
        fusionLines,
        'derived_holder_party_filled',
      );
    }
  };

  const fallbackByOffice = new Map<string, FallbackHolderCandidate[]>();
  for (const candidate of input.fallbackHolders ?? []) {
    const list = fallbackByOffice.get(candidate.officeKey) ?? [];
    list.push(candidate);
    fallbackByOffice.set(candidate.officeKey, list);
  }
  const seatFallbackHolders = (
    office: BOffice,
    seatedNameReadings: ReadonlySet<string>,
    seatedCount: number,
    isPartialFill: boolean,
  ): void => {
    const candidates = fallbackByOffice.get(office.slug);
    if (candidates === undefined || candidates.length === 0) return;
    const openSeats = office.seats - seatedCount;
    if (openSeats <= 0) return;
    if (office.seats === 1) {
      if (input.vacantOffices?.has(office.slug) === true) return;
      const emptySeat = input.emptySeatByOffice?.get(office.slug);
      if (
        emptySeat !== undefined &&
        (emptySeat.vacant_until === null || emptySeat.vacant_until > input.today)
      ) {
        return;
      }
    }
    if (input.fullRosterOffices?.has(office.slug) === true) return;
    const unique: {
      readonly candidate: FallbackHolderCandidate;
      readonly key: string;
      readonly name: string;
    }[] = [];
    const seenKeys = new Set<string>();
    for (const candidate of candidates) {
      const name = collapse(candidate.name);
      const parts = parseName(name, 'auto');
      const key = sourceKeyName(parts.first, parts.last);
      if (key === null || looksPersonal(candidate.name) || looksPersonal(name)) {
        bump(counts, 'fallback_holdover_unnamed');
        continue;
      }
      const readings = nameKeyReadings(parts);
      if (readings.some((reading) => seatedNameReadings.has(reading))) continue;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      unique.push({ candidate, key, name });
    }
    if (unique.length === 0) return;
    // When more prior members remain than open seats (e.g., 3 prior names for 2 empty seats under
    // IC 3-13-10-6.5), hold all fallback candidates rather than guessing which ones hold over.
    if (unique.length > openSeats) {
      bump(
        counts,
        isPartialFill ? 'fallback_holdover_ambiguous' : 'fallback_holdover_over_seats',
        unique.length,
      );
      return;
    }
    for (const { candidate, key, name } of unique) {
      const sourceKey = `fallback:${office.slug}:${key}`;
      const parts = parseName(name, 'auto');
      const person = BPersonSchema.parse({
        source_key: sourceKey,
        slug: personSlug(name, sourceKey),
        name,
        first_name: parts.first,
        middle_name: parts.middle,
        last_name: parts.last,
        suffix: parts.suffix,
        party: null,
        photo: null,
        website: null,
        roster_only: false,
        origin: { created_by: 'bundle', key: sourceKey, datasets: [candidate.dataset] },
      });
      const personAliases = aliasesOf(person);
      if (personAliases.some((alias) => looksPersonal(alias.alias))) {
        bump(counts, 'fallback_holdover_unnamed');
        continue;
      }
      const holderKey = `${office.slug}|${person.source_key}|`;
      if (officeholders.has(holderKey)) continue;
      const proof: FieldMetaRow = {
        source_url: candidate.sourceUrl,
        quote: candidate.quote,
        confidence: candidate.confidence ?? 'low',
        checked_at: candidate.checkedAt,
        ...(candidate.ruleCitation !== undefined ? { rule_citation: candidate.ruleCitation } : {}),
      };
      people.set(person.source_key, person);
      for (const alias of personAliases) aliases.set(alias.source_key, alias);
      officeholders.set(
        holderKey,
        BOfficeholderSchema.parse({
          source_key: holderKey,
          office_key: office.slug,
          person_key: person.source_key,
          seat_label: null,
          since: null,
          until: null,
          term_end: null,
          seat_up_next: null,
          term_limited: null,
          not_running: null,
          cash_on_hand_cents: null,
          cash_as_of: null,
          cash_source_url: null,
          field_meta: { person: proof },
        }),
      );
      bump(counts, 'fallback_holdover_seated');
    }
  };
  const regularElectionDatesByOffice = new Map<string, string[]>();
  const electionsByOffice = new Map<string, BElection[]>();
  const officeRefBySlug = new Map<string, OfficeRefRow>(
    (input.officeRefs ?? []).map((ref) => [ref.slug, ref]),
  );
  for (const election of input.elections ?? []) {
    const byOff = electionsByOffice.get(election.office_key) ?? [];
    byOff.push(election);
    electionsByOffice.set(election.office_key, byOff);
    if (election.kind !== 'general' && election.elects_outright !== true) continue;
    const list = regularElectionDatesByOffice.get(election.office_key) ?? [];
    list.push(election.election_date);
    regularElectionDatesByOffice.set(election.office_key, list);
  }
  for (const dates of regularElectionDatesByOffice.values()) {
    dates.sort();
  }
  const officeBySlug = new Map<string, BOffice>(input.offices.map((o) => [o.slug, o]));
  // Only states whose official local results export covers every local office statewide allow an
  // absent contest in a loaded certified year to prove no successor won under statutory holdover.
  // County-by-county / municipal-by-municipal states require per-office proof (zero-winner result,
  // partial-winner result, or explicit nobody-ran paper).
  const STATEWIDE_LOCAL_RESULTS_HOLDOVER_STATES: ReadonlySet<string> = new Set(['IN']);
  const certifiedHoldoverYearsByState = new Map<string, Set<number>>();
  const recordCertifiedHoldoverYear = (stateCode: string, electionDate: string): void => {
    if (electionDate > input.today) return;
    const year = Number(electionDate.slice(0, 4));
    if (!Number.isInteger(year)) return;
    const set = certifiedHoldoverYearsByState.get(stateCode) ?? new Set<number>();
    set.add(year);
    certifiedHoldoverYearsByState.set(stateCode, set);
  };
  const explicitState = input.state?.toUpperCase();
  for (const date of input.certifiedElectionDates ?? []) {
    if (explicitState !== undefined) {
      recordCertifiedHoldoverYear(explicitState, date);
    } else {
      for (const o of input.offices) {
        recordCertifiedHoldoverYear(o.slug.slice(0, 2).toUpperCase(), date);
      }
    }
  }
  for (const result of input.results) {
    if (!result.certified || result.party !== null || !GENERAL_KINDS.has(result.kind)) continue;
    if (result.election_date > input.today) continue;
    const o = officeBySlug.get(result.office_key);
    const st = (explicitState ?? result.office_key.slice(0, 2)).toUpperCase();
    // Only count local/county statutory-holdover offices as proof that the state's local results
    // file was loaded (never let a federal/statewide feed imply local results are loaded).
    if (
      o !== undefined &&
      statutoryHoldoverPolicy(st, o.office_type_id).mode === 'hold_until_successor'
    ) {
      recordCertifiedHoldoverYear(st, result.election_date);
    }
  }
  // A winner who took another seat of the same body since has left this one.
  const movedTo = movedSeats(input.offices, (officeKey) => {
    const office = officeBySlug.get(officeKey);
    const results = byOffice.get(officeKey);
    if (office === undefined || results === undefined) return [];
    return startedVotes({
      office,
      state: (input.state ?? officeKey.slice(0, 2)).toUpperCase(),
      results,
      electionsByKey,
      rule: input.termStarts?.get(officeKey) ?? null,
      today: input.today,
      ...(input.contestTerms !== undefined ? { contestTerms: input.contestTerms } : {}),
    }).map(seatWinOf);
  });
  const offices = [...input.offices].sort((a, b) => byteOrder(a.slug, b.slug));

  type StackedWinner = {
    readonly winner: Winner;
    readonly result: BResult;
    readonly claim: Extract<SeatClaim, { readonly state: 'seated' }> | null;
    readonly heldTermEndedOn: string | null;
    readonly heldStatutoryCitation: string | null;
    readonly vacancyTermEnd: string | null;
    readonly isVacancy: boolean;
  };
  type SourcedAssessment = {
    readonly holder: BOfficeholder;
    readonly holderPerson: BPerson | undefined;
    readonly hParts: ReturnType<typeof parseName> | null;
    readonly comparison: ReturnType<typeof comparePageHolderToResult>;
    readonly replaceable: boolean;
  };
  type OfficePlan = {
    readonly office: BOffice;
    readonly precinct: ReturnType<typeof idahoWinners> extends ReadonlyMap<string, infer V>
      ? V | undefined
      : never;
    readonly sourced: readonly BOfficeholder[];
    readonly gaUnopposedPrimaryKeys: ReadonlySet<string>;
    readonly stackedWinners: readonly StackedWinner[];
    readonly newestCohortWinners: readonly StackedWinner[];
    readonly general: BResult;
    readonly checkedAt: string;
    readonly newestClaim: Extract<SeatClaim, { readonly state: 'seated' }> | null;
    readonly replacingSourced: boolean;
    readonly isPartialStaggeredReplacement: boolean;
    readonly replaceableSourced: readonly SourcedAssessment[];
    readonly part: ReturnType<typeof partOfBoard>;
    readonly replacingPartialBoard: boolean;
    readonly partialBoardOutgoing: readonly SourcedAssessment[];
    readonly replacingPartialLosers: boolean;
    readonly loserHolders: readonly SourcedAssessment[];
    readonly unmatchedLastWinnerEntries: readonly StackedWinner[];
    readonly sourcedAssessments: readonly SourcedAssessment[];
    readonly lastContestWinners: readonly Winner[];
    readonly blockedEmpty: boolean;
    readonly recordIncomingResultStart: (
      derivedEmittedForOffice: readonly BOfficeholder[],
      options?: { readonly emitElects?: boolean },
    ) => void;
  };
  const officePlans: OfficePlan[] = [];
  const winClaims: SeatedWinClaim[] = [];
  const movedOutDerivedIncumbents: IncumbentSeat[] = [];
  const priorWinReadingsByOffice = new Map<string, Set<string>>();

  for (const office of offices) {
    const results = byOffice.get(office.slug) ?? [];
    for (const r of results) {
      if (!r.certified || r.election_date > input.today) continue;
      for (const candidate of r.candidates ?? []) {
        if (!candidate.winner) continue;
        const set = priorWinReadingsByOffice.get(office.slug) ?? new Set<string>();
        for (const reading of winnerReadings(candidate)) set.add(reading);
        priorWinReadingsByOffice.set(office.slug, set);
      }
    }
    const officeState = (input.state ?? office.slug.slice(0, 2)).toUpperCase();
    const precinct = idaho?.get(office.slug);
    const idParty = input.idaho && office.office_type_id === 'party-precinct-committee';
    if (idParty && !precinct) {
      if (results.length) bump(counts, 'id_precinct_unverified');
      continue;
    }
    if (precinct && idahoRegister(precinct.district)) {
      bump(counts, 'id_precinct_roster_scope');
      continue;
    }
    const sourced = current.get(office.slug) ?? [];
    // Copy a ballot line's party (with its source) to any sourced holder of the same office
    // whose party is empty (fill only, never overwrite), including CT boards and offices whose
    // active-cycle results are uncertified, specials, primaries, or non-winning runs.
    fillSourcedHolderParties(office, sourced, results);
    // Connecticut minority-representation law (Conn. Gen. Stat. §§ 9-167a, 9-188) caps one
    // party's seats on multi-member boards, so raw top-N vote tallies cannot determine winners.
    if (!precinct && officeState === 'CT' && office.seats > 1) {
      if (results.length > 0) bump(counts, 'ct_minority_rep_skipped');
      continue;
    }
    // Normalizes a seat label for seat-scoped short-term comparison on multi-seat boards.
    const normalizeResultSeat = (raw: string | null | undefined): string | null => {
      if (raw === null || raw === undefined) return null;
      const cleaned = raw
        .trim()
        .toLowerCase()
        .replace(/^seat:/u, '')
        .replace(/[_-]+/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim();
      return cleaned === '' ? null : cleaned;
    };
    const rawSeatLabelOfResult = (res: BResult): string | null => {
      const fromTerm = input.contestTerms?.get(res.source_key)?.seat_label ?? null;
      if (fromTerm !== null && fromTerm.trim() !== '') return fromTerm.trim();
      const parts = res.source_key.split('|');
      const extra = parts[4]?.trim() ?? '';
      if (extra === '' || UNEXPIRED_KEY.test(extra)) return null;
      if (
        /^(?:seat|district|ward|place|position|pos|post|chair|slot|area|precinct)[:\- ]/iu.test(
          extra,
        )
      ) {
        return extra.replace(/^seat:/iu, '').trim();
      }
      return null;
    };
    // A certified special or unexpired-term election held strictly before the first day of a
    // regular term filled only the remainder of the prior term and says nothing about the new
    // term. On a multi-seat board, a seat-labeled short-term contest ends only the older holder
    // of that same seat label; an unlabeled special without a printed end date (or whose printed
    // end matches a prior cohort's term end) holds that prior cohort because we do not know which
    // sitting member left.
    const shortTermAffectsCohort = (
      cohortSeatLabel: string | null,
      cohortTermEnd: string | null,
      specialSeatLabel: string | null,
      specialTerm: ContestTermOverride | undefined,
    ): boolean => {
      if (specialSeatLabel !== null && cohortSeatLabel !== null) {
        return specialSeatLabel === cohortSeatLabel;
      }
      const printedEnd = specialTerm?.end ?? null;
      const printedEndYear =
        specialTerm?.end_year ?? (printedEnd !== null ? Number(printedEnd.slice(0, 4)) : null);
      if (printedEnd === null && printedEndYear === null) return true;
      if (cohortTermEnd === null) return true;
      if (printedEnd !== null && Math.abs(dayNumber(cohortTermEnd) - dayNumber(printedEnd)) <= 45) {
        return true;
      }
      if (printedEndYear !== null) {
        const cohortYear = Number(cohortTermEnd.slice(0, 4));
        const cohortMonth = Number(cohortTermEnd.slice(5, 7));
        if (cohortYear === printedEndYear) return true;
        if (cohortYear === printedEndYear + 1 && cohortMonth === 1) return true;
      }
      return false;
    };
    const hasSpecialOrUnexpiredForTerm = (
      electionDate: string,
      termStartDay: string | null = null,
      cohortTermEnd: string | null = null,
      cohortSeatLabel: string | null = null,
      seatId: string | null = null,
    ) =>
      results.some((result) => {
        const specialTerm = input.contestTerms?.get(result.source_key);
        const isSpecialOrShort =
          result.kind === 'special' ||
          UNEXPIRED_KEY.test(result.source_key) ||
          specialTerm?.kind === 'short';
        if (
          !result.certified ||
          !isSpecialOrShort ||
          result.election_date <= electionDate ||
          (termStartDay !== null && result.election_date < termStartDay) ||
          !seatApplies(seatId, seatIdentityOf(result.source_key))
        ) {
          return false;
        }
        if (office.seats > 1) {
          return shortTermAffectsCohort(
            cohortSeatLabel,
            cohortTermEnd,
            normalizeResultSeat(rawSeatLabelOfResult(result)),
            specialTerm,
          );
        }
        return true;
      });

    const officeElections = electionsByOffice.get(office.slug) ?? [];
    const allOfficeHolders = allHoldersByOffice.get(office.slug) ?? [];

    /**
     * Emits `term_ended_on` facts and `expiredUnknownHolderOffices` records when a regular
     * election was held, its statutory first day passed, and no certified winner is on file.
     * Never applies to a person who was re-elected, sits in a future running term, or appears
     * on a confirmed post-handover (January) list.
     */
    const recordExpiredUnknownHolders = (
      ruleForOffice: TermStartRule | null,
      priorElecting: readonly BResult[],
    ): void => {
      if (precinct || ruleForOffice === null) return;
      const unresolved = findExpiredUnresolvedElection({
        office,
        state: officeState,
        elections: officeElections,
        results,
        rule: ruleForOffice,
        today: input.today,
      });
      if (unresolved === null) return;

      const cycleTermYears = termYearsOfResult(
        office,
        officeState,
        Number(unresolved.electionDate.slice(0, 4)),
      );
      const inferredExpiring =
        office.seats > 1
          ? inferExpiringBoardSeats({
              sourced,
              claimFrom: unresolved.termEndedOn,
              electionDate: unresolved.electionDate,
              termYears: cycleTermYears,
              sameDay: [],
              prior: priorElecting,
              readingsOf: (h) => personReadings(input.people.get(h.person_key)),
              partsOf: (h) => personParts(input.people.get(h.person_key)),
            })
          : null;
      const baselineCutoff =
        input.baselinePeriod ??
        `${String(Number(input.today.slice(0, 4)) - 1).padStart(4, '0')}-12-31`;
      const baselineApplies = unresolved.termEndedOn > baselineCutoff;
      if (!baselineApplies) return;
      const baselineNames = input.baselineHolderNames?.get(office.slug);

      const markedKeys: string[] = [];
      for (const holder of sourced) {
        if (holder.until !== null) continue;
        if (holder.since !== null && holder.since >= unresolved.termEndedOn) continue;
        if (isFutureRunningTermEnd(holder.term_end, unresolved.termEndedOn)) continue;
        if (
          office.seats > 1 &&
          inferredExpiring !== null &&
          inferredExpiring.size > 0 &&
          !inferredExpiring.has(holder.source_key)
        ) {
          continue;
        }
        const ev =
          input.turnoverEvidence?.get(holder.source_key) ??
          input.turnoverEvidence?.get(office.slug);
        if (ev !== undefined) {
          const rawPrinted = ev.printedDate ?? null;
          const dynamicPrinted = isDynamicPrintedDate(rawPrinted, ev.readOn);
          const effective = effectiveEvidenceDate({
            ...ev,
            printedDate: dynamicPrinted ? null : rawPrinted,
          });
          // A confirmed post-handover (January) list protects a sitting/re-elected holder when
          // no certified winner contradicts them (unlike a dynamic page clock or unchanged page).
          if (
            effective.effectiveDate !== null &&
            effective.effectiveDate >= unresolved.termEndedOn &&
            !effective.textUnchangedFromBaseline
          ) {
            continue;
          }
          // If the person is genuinely new since the Dec 31 baseline, do not mark them ended.
          const readings = personReadings(input.people.get(holder.person_key));
          if (
            baselineNames !== undefined &&
            readings.length > 0 &&
            !readings.some((k) => baselineNames.has(k))
          ) {
            continue;
          }
        }
        markedKeys.push(holder.source_key);
        if ((holder.term_ended_on ?? null) !== null) continue;
        const sourceUrl = unresolved.sourceUrl ?? holder.field_meta['person']?.source_url ?? null;
        if (sourceUrl === null) continue;
        const proof: FieldMetaRow = {
          source_url: sourceUrl,
          quote: `Term ended ${unresolved.termEndedOn}; new holder not yet confirmed from certified results`,
          confidence: 'low',
          checked_at: input.resultsCheckedAt,
          derived: {
            rule: 'result_cycle',
            inputs: [unresolved.electionKey ?? holder.source_key],
          },
        };
        if (!termEndedFactsByHolder.has(holder.source_key)) {
          termEndedFactsByHolder.set(holder.source_key, {
            table: 'officeholders',
            key: holder.source_key,
            field: 'term_ended_on',
            value: unresolved.termEndedOn,
            evidence: proofEvidence(unresolved.termEndedOn, proof),
            origin: 's10-derive',
            meta: proof,
          });
          bump(counts, 'derived_term_ended_unknown_holder');
        }
      }

      if (markedKeys.length > 0 || sourced.length === 0) {
        expiredUnknownHolderOffices.push({
          officeKey: office.slug,
          officeTitle: office.title,
          electionDate: unresolved.electionDate,
          termEndedOn: unresolved.termEndedOn,
          status: 'term_ended_new_holder_unknown',
          holderKeys: markedKeys,
        });
      }
    };

    /**
     * Evaluates the office's newest certified general or general-runoff result (party null)
     * for incoming-winner `takes_office_on` / `takes_office_basis` and post-handover `elects`.
     * Enforces all three null-guards: (a) no-majority / thin-margin / runoff-possible contests,
     * (b) short / unexpired / special-to-fill-vacancy terms, and (c) departed or replaced winners.
     */
    const recordIncomingResultStart = (
      ruleForOffice: TermStartRule | null,
      derivedEmittedForOffice: readonly BOfficeholder[],
      options?: { readonly emitElects?: boolean },
    ): void => {
      if (precinct) return;
      const regularGenerals = results
        .filter(
          (r) =>
            r.certified &&
            r.party === null &&
            GENERAL_KINDS.has(r.kind) &&
            !UNEXPIRED_KEY.test(r.source_key) &&
            input.contestTerms?.get(r.source_key)?.kind !== 'short',
        )
        .sort(compareGeneralDesc);
      const latest = regularGenerals[0];
      if (latest === undefined) return;
      if (input.today < latest.election_date) return;

      const winners = (latest.candidates ?? []).filter((c) => c.winner);
      if (winners.length === 0 || winners.length > office.seats) return;

      // Resolve statutory start day and basis (honoring explicit printed FTC start dates when present).
      let takesOfficeOn: string | null = null;
      let basis: SeatClaimBasis = 'unknown_start';
      const latestContestTerm = input.contestTerms?.get(latest.source_key);
      if (
        latestContestTerm !== undefined &&
        latestContestTerm.kind === 'full' &&
        latestContestTerm.start !== null &&
        latestContestTerm.start >= latest.election_date
      ) {
        takesOfficeOn = latestContestTerm.start;
        basis = 'cited_term_start';
      } else if (ruleForOffice !== null) {
        const electionYear = cycleYearOf(latest, regularGenerals);
        const evaluated = safeEvaluateTermStart(ruleForOffice, electionYear, latest.election_date);
        if (evaluated !== null) {
          const rawStart = evaluated.kind === 'exact' ? evaluated.date : evaluated.latest;
          const applies =
            rawStart >= latest.election_date ||
            (latest.kind === 'general_runoff' &&
              dayNumber(latest.election_date) - dayNumber(rawStart) <= RUNOFF_WINDOW_DAYS);
          if (applies) {
            if (evaluated.kind === 'exact') {
              takesOfficeOn = rawStart < latest.election_date ? latest.election_date : rawStart;
              basis = 'cited_term_start';
            } else {
              takesOfficeOn = null;
              basis = 'window_start';
            }
          }
        }
      }
      if (takesOfficeOn !== null && takesOfficeOn < latest.election_date) return;

      // Keep writing for up to INCOMING_WINNER_DAYS (100 days) after first day (or election day).
      const countedFrom = takesOfficeOn ?? latest.election_date;
      if (dayNumber(input.today) > dayNumber(countedFrom) + INCOMING_WINNER_DAYS) return;

      // Null-guard (b): intervening certified special or unexpired-term contest on or after the
      // new term's start (or with unknown start). A special strictly before `takesOfficeOn` filled
      // only the remainder of the prior term.
      const specialDates = results
        .filter(
          (r) =>
            r.certified &&
            r.election_date > latest.election_date &&
            (r.kind === 'special' || UNEXPIRED_KEY.test(r.source_key)),
        )
        .map((r) => r.election_date)
        .sort();
      const latestSpecial = specialDates.at(-1) ?? null;
      if (latestSpecial !== null && (takesOfficeOn === null || latestSpecial >= takesOfficeOn)) {
        return;
      }

      // Null-guard (a): runoff already counted (uncertified or later), runoff due without a clear
      // majority, Arkansas local runoff, or majority-required general without a clear majority.
      const hasGeneralBetween = (day: string): boolean =>
        results.some(
          (g) =>
            g.kind === 'general' && g.election_date > latest.election_date && g.election_date < day,
        ) ||
        officeElections.some(
          (g) =>
            g.kind === 'general' && g.election_date > latest.election_date && g.election_date < day,
        );
      if (latest.kind === 'general') {
        const runoffCounted = results.some(
          (s) =>
            s.kind === 'general_runoff' &&
            s.election_date > latest.election_date &&
            !hasGeneralBetween(s.election_date),
        );
        if (runoffCounted) return;
        if (requiresArkansasLocalRunoff(latest, office, officeState)) return;
        const runoffDue = officeElections.some(
          (e) =>
            e.kind === 'general_runoff' &&
            e.election_date > latest.election_date &&
            !hasGeneralBetween(e.election_date),
        );
        if (
          requiresGeneralMajority(officeState, office, latest, runoffDue) &&
          !hasClearMajorityForIncoming(latest, office.seats)
        ) {
          return;
        }
      }

      // Null-guard (c): winner took office and departed, office is explicitly stated vacant
      // (unless a dated prior-term vacancy predates the incoming winner's cited start date),
      // absent from a complete current roster after handover, or replaced by another holder.
      if (office.seats === 1) {
        const incomingEmptySeat = input.emptySeatByOffice?.get(office.slug);
        const incomingListedVacant =
          incomingEmptySeat !== undefined || input.vacantOffices?.has(office.slug) === true;
        if (incomingListedVacant) {
          const incomingDepartedParts =
            incomingEmptySeat?.person_name !== null && incomingEmptySeat?.person_name !== undefined
              ? parseName(incomingEmptySeat.person_name, 'auto')
              : null;
          const incomingWinnerIsDeparted =
            incomingDepartedParts !== null &&
            winners.some((winner) =>
              samePersonByKnownNickname(parseName(winner.name, 'auto'), incomingDepartedParts),
            );
          const incomingVacancyReportDay =
            incomingEmptySeat?.effective_on ?? incomingEmptySeat?.checked_on ?? null;
          const incomingVacancyPredatesNewTerm =
            incomingEmptySeat !== undefined &&
            basis === 'cited_term_start' &&
            takesOfficeOn !== null &&
            !incomingWinnerIsDeparted &&
            ((incomingVacancyReportDay !== null &&
              incomingVacancyReportDay < takesOfficeOn &&
              (incomingEmptySeat.vacant_until === null ||
                incomingEmptySeat.vacant_until <= takesOfficeOn)) ||
              (incomingEmptySeat.vacant_until !== null &&
                incomingEmptySeat.vacant_until <= takesOfficeOn));
          if (!incomingVacancyPredatesNewTerm) return;
        }
      }
      if (
        input.fullRosterOffices?.has(office.slug) === true &&
        takesOfficeOn !== null &&
        input.today >= takesOfficeOn &&
        sourced.length === 0
      ) {
        return;
      }
      const winnerReadingSets = winners.map((w) => new Set(winnerReadings(w)));
      const matchesAnyWinner = (holder: BOfficeholder): boolean => {
        const hReadings = personReadings(input.people.get(holder.person_key));
        return (
          hReadings.length > 0 && winnerReadingSets.some((set) => hReadings.some((k) => set.has(k)))
        );
      };
      const departedWinners = new Set<number>();
      for (const holder of allOfficeHolders) {
        if (holder.until !== null && holder.until >= latest.election_date) {
          const hReadings = personReadings(input.people.get(holder.person_key));
          if (hReadings.length > 0) {
            winnerReadingSets.forEach((set, idx) => {
              if (hReadings.some((k) => set.has(k))) departedWinners.add(idx);
            });
          }
          if (
            office.seats === 1 &&
            holder.since !== null &&
            holder.since >= (takesOfficeOn ?? latest.election_date)
          ) {
            return;
          }
        }
      }
      if (departedWinners.size === winners.length) return;
      if (office.seats === 1) {
        const replacementStartFloor = takesOfficeOn ?? latest.election_date;
        const replacedByOther = sourced.some(
          (holder) =>
            holder.since !== null &&
            (takesOfficeOn !== null
              ? holder.since >= replacementStartFloor
              : holder.since > latest.election_date) &&
            !matchesAnyWinner(holder),
        );
        if (replacedByOther) return;
      }

      resultStarts.set(
        latest.source_key,
        ResultStartRowSchema.parse({
          result_key: latest.source_key,
          takes_office_on: takesOfficeOn,
          takes_office_basis: basis,
        }),
      );

      if (options?.emitElects === false) return;

      // Before a known handover date, every winner of the upcoming cohort belongs in `elects`
      // (including re-elected incumbents still serving their prior term). On or after handover
      // (or when no exact start date is known), keep `elects` visible up to 100 days until the
      // winner appears as a current holder (sourced or newly derived).
      const beforeKnownHandover = takesOfficeOn !== null && input.today < takesOfficeOn;
      const currentHolderReadings = new Set<string>();
      if (!beforeKnownHandover) {
        for (const holder of sourced) {
          for (const k of personReadings(input.people.get(holder.person_key))) {
            currentHolderReadings.add(k);
          }
        }
        for (const holder of derivedEmittedForOffice) {
          for (const k of personReadings(people.get(holder.person_key))) {
            currentHolderReadings.add(k);
          }
        }
      }
      const latestCheckedAt = latest.checked_at ?? input.resultsCheckedAt;
      winners.forEach((winner, idx) => {
        if (departedWinners.has(idx)) return;
        const key = winnerKey(winner);
        const name = collapse(winner.name);
        if (key === null || looksPersonal(winner.name) || looksPersonal(name)) return;
        const wReadings = winnerReadings(winner);
        if (wReadings.some((k) => currentHolderReadings.has(k))) return;
        const personKey = `result:${office.slug}:${key}`;
        const electKey = `${office.slug}|${personKey}|${latest.source_key}`;
        if (elects.has(electKey)) return;
        elects.set(
          electKey,
          ElectRowSchema.parse({
            office_key: office.slug,
            person_key: personKey,
            name,
            result_key: latest.source_key,
            election_date: latest.election_date,
            takes_office_on: takesOfficeOn,
            basis,
            source_url: latest.source_url,
            checked_at: latestCheckedAt,
          }),
        );
        bump(counts, 'derived_elected');
        if (basis === 'unknown_start') {
          bump(counts, 'derived_elected_unknown_start');
        }
      });
    };

    type SeatedCohort = {
      readonly result: BResult;
      readonly claim: Extract<SeatClaim, { readonly state: 'seated' }> | null;
      readonly heldTermEndedOn?: string | null;
      readonly heldStatutoryCitation?: string | null;
      readonly vacancyTermEnd?: string | null;
      readonly isVacancy?: boolean;
    };
    const seatedCohorts: SeatedCohort[] = [];
    const rule = input.termStarts?.get(office.slug) ?? null;
    const holdoverPolicy = statutoryHoldoverPolicy(officeState, office.office_type_id);
    // A list that fills the office and does not name an older winner shows that he left it early.
    const endedNames: NameParts[] = [];
    for (const written of input.endedNames?.get(office.slug) ?? []) {
      const parts = listedNameParts(written);
      if (!namedBefore(parts, [parts], endedNames)) endedNames.push(parts);
    }
    const stillListed = (winner: Winner, result: BResult): boolean =>
      endedNames.length === 0 ||
      endedNames.length + sourced.length < office.seats ||
      namedBefore(
        nameParts(winner.name),
        resultWinners(result).map((other) => nameParts(other.name)),
        endedNames,
      );
    let electingResults: readonly BResult[] = [];
    let gaUnopposedPrimaryKeys: ReadonlySet<string> = new Set();

    if (precinct) {
      // Idaho precinct committeemen enforce their own statutory term and review window.
      if (office.term_years === null) {
        const winners = (precinct.result.candidates ?? []).filter((c) => c.winner);
        if (sourced.length === 0 && winners.length > 0) {
          bump(counts, 'term_unknown', winners.length);
        }
        continue;
      }
      if (addYears(precinct.result.election_date, office.term_years) <= input.today) continue;
      if (!hasSpecialOrUnexpiredForTerm(precinct.result.election_date)) {
        seatedCohorts.push({ result: precinct.result, claim: null });
      }
    } else {
      const electingBundle = certifiedElectingDesc(
        results,
        office,
        officeState,
        electionsByKey,
        input.contestTerms,
      );
      const { electing } = electingBundle;
      gaUnopposedPrimaryKeys = electingBundle.gaUnopposedPrimaryKeys;
      electingResults = electing;
      if (electing.length === 0) {
        recordExpiredUnknownHolders(rule, []);
        if (sourced.length === 0) {
          seatFallbackHolders(office, new Set(), 0, false);
        }
        continue;
      }
      type PendingEntry = {
        readonly result: BResult;
        readonly takesOfficeOn: string | null;
        readonly termStartDay: string | null;
        readonly basis: SeatClaimBasis;
      };
      const pendingEntries: PendingEntry[] = [];
      let pendingDate: string | null = null;
      const termUnknownResults: BResult[] = [];
      let termUnknownDate: string | null = null;
      const seenSeatedSeatIds = new Set<string>();
      const heldCandidates: {
        readonly result: BResult;
        readonly endedOn: string;
        readonly basis: 'cited' | 'stand_in';
        readonly statutoryCitation: string | null;
      }[] = [];

      const uncertifiedContestedYears = new Set<number>();
      for (const r of results) {
        if (
          !r.certified &&
          r.party === null &&
          GENERAL_KINDS.has(r.kind) &&
          r.election_date <= input.today &&
          (r.candidates?.length ?? 0) > 0
        ) {
          uncertifiedContestedYears.add(Number(r.election_date.slice(0, 4)));
        }
      }
      const noWinnerCertifiedYears = new Set<number>();
      const unmarkedLeaderYears = new Set<number>();
      const partialWinnerCertifiedYears = new Set<number>();

      const scheduledRegularDates =
        office.seats === 1 ? (regularElectionDatesByOffice.get(office.slug) ?? []) : [];
      const officeRef = officeRefBySlug.get(office.slug);

      for (const candidateResult of electing) {
        const candidateSeatId = seatIdentityOf(candidateResult.source_key);
        const candidateCycleYear = cycleYearOf(candidateResult, electing);
        const scheduledNextDate =
          office.seats === 1
            ? (scheduledRegularDates.find((d) => d > candidateResult.election_date) ??
              nextRegularElectionDateFromRules(
                office,
                officeState,
                officeRef,
                candidateResult.election_date,
              ))
            : null;
        const alNextDate =
          officeState === 'AL'
            ? alSeatNextRegularElectionDate(
                {
                  state: officeState,
                  officeTypeId: office.office_type_id,
                  title: office.title,
                  slug: office.slug,
                  districtKey: office.district_key,
                },
                candidateCycleYear,
                UNEXPIRED_KEY.test(candidateResult.source_key),
              )
            : null;
        const nextRegularElectionDate =
          scheduledNextDate !== null && alNextDate !== null
            ? scheduledNextDate < alNextDate
              ? scheduledNextDate
              : alNextDate
            : (alNextDate ?? scheduledNextDate);
        const contestTerm = input.contestTerms?.get(candidateResult.source_key) ?? null;
        const regularTermYears = termYearsOfResult(office, officeState, candidateCycleYear);
        const effectiveTermYears = contestTerm?.years ?? regularTermYears;
        const isGaUnopposedPrimary = gaUnopposedPrimaryKeys.has(candidateResult.source_key);

        // For an organizational-meeting window rule, accept the certified winner as soon as an
        // official page or meeting minutes name the person within [earliest, today], without
        // shifting the first day to the start of the window while the old council still sits.
        let confirmedSeatedOn: string | null = null;
        if (rule !== null && contestTerm === null) {
          const windowEval = safeEvaluateTermStart(
            rule,
            candidateCycleYear,
            candidateResult.election_date,
          );
          if (
            windowEval !== null &&
            windowEval.kind !== 'exact' &&
            input.today >= windowEval.earliest &&
            input.today < windowEval.latest
          ) {
            const cWinners = resultWinners(candidateResult);
            const cWinnerParts = cWinners.map((w) => parseName(w.name, 'auto'));
            const cWinnerReadings = new Set(cWinners.flatMap((w) => winnerReadings(w)));
            const confirmations = input.windowConfirmations?.get(office.slug) ?? [];
            for (const conf of confirmations) {
              if (conf.confirmedOn < windowEval.earliest || conf.confirmedOn > input.today)
                continue;
              const confParts = parseName(conf.name, 'auto');
              const matches =
                nameKeyReadings(confParts).some((k) => cWinnerReadings.has(k)) ||
                cWinnerParts.some((wp) => samePersonByKnownNickname(confParts, wp));
              if (matches && (confirmedSeatedOn === null || conf.confirmedOn < confirmedSeatedOn)) {
                confirmedSeatedOn = conf.confirmedOn;
              }
            }
            if (confirmedSeatedOn === null && sourced.length > 0 && cWinners.length > 0) {
              const baselineNamesForWin = input.baselineHolderNames?.get(office.slug);
              for (const holder of sourced) {
                const hPerson = input.people.get(holder.person_key);
                const hParts = personParts(hPerson);
                const hReadings = personReadings(hPerson);
                if (hParts === null || hReadings.length === 0) continue;
                const matchesWinner =
                  hReadings.some((k) => cWinnerReadings.has(k)) ||
                  cWinnerParts.some((wp) => samePersonByKnownNickname(hParts, wp));
                if (!matchesWinner) continue;
                const wasInBaseline =
                  baselineNamesForWin !== undefined &&
                  hReadings.some((k) => baselineNamesForWin.has(k));
                const ev =
                  input.turnoverEvidence?.get(holder.source_key) ??
                  input.turnoverEvidence?.get(office.slug);
                const candidateDay =
                  ev?.textChangedOn ??
                  (ev?.printedDate !== undefined &&
                  ev.printedDate !== null &&
                  !isDynamicPrintedDate(ev.printedDate, ev.readOn)
                    ? ev.printedDate
                    : null) ??
                  (!wasInBaseline
                    ? (holder.field_meta['person']?.checked_at.slice(0, 10) ?? null)
                    : null);
                if (
                  candidateDay !== null &&
                  candidateDay >= windowEval.earliest &&
                  candidateDay <= input.today &&
                  (confirmedSeatedOn === null || candidateDay < confirmedSeatedOn)
                ) {
                  confirmedSeatedOn = candidateDay;
                }
              }
            }
          }
        }

        let claim = seatClaim(candidateResult, electing, rule, effectiveTermYears, input.today, {
          nextRegularElectionDate,
          contestTerm,
          confirmedSeatedOn,
        });
        // Without a cited start rule, a Georgia May primary winner never seats before January 1 of
        // the year after the election, leaving the November general window open for independents.
        if (isGaUnopposedPrimary && rule === null && claim.state === 'seated') {
          const nextJan1 = `${String(cycleYearOf(candidateResult, electing) + 1)}-01-01`;
          if (input.today < nextJan1) {
            claim = { state: 'elect', takesOfficeOn: null, basis: 'unknown_start' };
          }
        }
        if (claim.state === 'elect') {
          const hasWinners = resultWinners(candidateResult).length > 0;
          if (hasWinners) {
            if (pendingDate === null || candidateResult.election_date === pendingDate) {
              pendingDate = candidateResult.election_date;
              pendingEntries.push({
                result: candidateResult,
                takesOfficeOn: claim.takesOfficeOn,
                termStartDay: claim.takesOfficeOn ?? claim.window?.earliest ?? null,
                basis: claim.basis,
              });
            }
          }
          continue;
        }
        if (claim.state === 'seated') {
          if (candidateSeatId !== null && seenSeatedSeatIds.has(candidateSeatId)) {
            continue;
          }
          const termStartDay =
            claim.basis === 'cited_term_start'
              ? claim.from
              : claim.basis === 'window_start'
                ? (claim.startWindow?.earliest ?? null)
                : null;
          const cohortSeatLabel = normalizeResultSeat(rawSeatLabelOfResult(candidateResult));
          // A certified special or unexpired-term election on or after term start supersedes the
          // prior regular cohort on single-seat offices and holds affected prior cohorts on
          // multi-seat boards when the special affects that seat or cohort (or does not identify
          // which member left).
          if (
            hasSpecialOrUnexpiredForTerm(
              candidateResult.election_date,
              termStartDay,
              claim.to,
              cohortSeatLabel,
              candidateSeatId,
            )
          ) {
            if (office.seats === 1) break;
            continue;
          }
          const candidateWinners = resultWinners(candidateResult);
          if (candidateWinners.length === 0) {
            const cycleYear = cycleYearOf(candidateResult, electing);
            if (candidateResult.kind === 'retention') {
              // A certified No majority or tie explicitly vacates the seat at term end;
              // never seat or hold over a non-retained judge.
              unmarkedLeaderYears.add(cycleYear);
              if (office.seats === 1) break;
              continue;
            }
            if (classifyZeroWinnerResult(candidateResult) === 'no_winner') {
              noWinnerCertifiedYears.add(cycleYear);
            } else {
              unmarkedLeaderYears.add(cycleYear);
            }
            continue;
          }
          // Skip a preliminary general superseded by a same-cycle general runoff for the same seat.
          const supersededByRunoff =
            candidateResult.kind === 'general' &&
            seatedCohorts.some((newer) => {
              if (newer.result.kind !== 'general_runoff') return false;
              if (!seatApplies(candidateSeatId, seatIdentityOf(newer.result.source_key))) {
                return false;
              }
              const gap =
                dayNumber(newer.result.election_date) - dayNumber(candidateResult.election_date);
              return gap > 0 && gap <= RUNOFF_WINDOW_DAYS;
            });
          if (supersededByRunoff) continue;
          if (candidateSeatId !== null) seenSeatedSeatIds.add(candidateSeatId);
          if (candidateWinners.length < office.seats) {
            partialWinnerCertifiedYears.add(cycleYearOf(candidateResult, electing));
          }
          if (candidateSeatId !== null) {
            seenSeatedSeatIds.add(candidateSeatId);
          }
          seatedCohorts.push({ result: candidateResult, claim });
          if (office.seats === 1) break;
          continue;
        }
        if (claim.state === 'expired') {
          if (candidateSeatId !== null && seenSeatedSeatIds.has(candidateSeatId)) {
            continue;
          }
          const cohortSeatLabel = normalizeResultSeat(rawSeatLabelOfResult(candidateResult));
          const expiredPreview =
            contestTerm?.end !== null && contestTerm?.end !== undefined
              ? contestTerm.end
              : (expiredClaimEnd(
                  candidateResult,
                  electing,
                  rule,
                  effectiveTermYears,
                  nextRegularElectionDate,
                )?.end ?? null);
          if (
            hasSpecialOrUnexpiredForTerm(
              candidateResult.election_date,
              null,
              expiredPreview,
              cohortSeatLabel,
              candidateSeatId,
            )
          ) {
            if (office.seats === 1) break;
            continue;
          }
          const supersededByRunoff =
            candidateResult.kind === 'general' &&
            (seatedCohorts.some((newer) => {
              if (newer.result.kind !== 'general_runoff') return false;
              if (!seatApplies(candidateSeatId, seatIdentityOf(newer.result.source_key))) {
                return false;
              }
              const gap =
                dayNumber(newer.result.election_date) - dayNumber(candidateResult.election_date);
              return gap > 0 && gap <= RUNOFF_WINDOW_DAYS;
            }) ||
              heldCandidates.some((newer) => {
                if (newer.result.kind !== 'general_runoff') return false;
                if (!seatApplies(candidateSeatId, seatIdentityOf(newer.result.source_key))) {
                  return false;
                }
                const gap =
                  dayNumber(newer.result.election_date) - dayNumber(candidateResult.election_date);
                return gap > 0 && gap <= RUNOFF_WINDOW_DAYS;
              }));
          if (supersededByRunoff) continue;
          if (contestTerm?.kind === 'short') {
            continue;
          }
          const expired =
            contestTerm?.end !== null && contestTerm?.end !== undefined
              ? { end: contestTerm.end, basis: 'cited' as const }
              : expiredClaimEnd(
                  candidateResult,
                  electing,
                  rule,
                  effectiveTermYears,
                  nextRegularElectionDate,
                );
          if (expired !== null && input.today >= expired.end) {
            const elapsed = dayNumber(input.today) - dayNumber(expired.end);
            const hasPending = pendingEntries.length > 0;
            const waitingForPending =
              pendingEntries.some(
                (entry) => entry.takesOfficeOn === null || input.today < entry.takesOfficeOn,
              ) && elapsed <= UNKNOWN_START_HOLD_DAYS;
            const holdAnchor = noWinnerHoldAnchor(
              candidateResult,
              electing,
              effectiveTermYears,
              expired.end,
              nextRegularElectionDate,
            );
            const noWinnerElapsed = dayNumber(input.today) - dayNumber(holdAnchor);

            let statutoryHoldoverCitation: string | null = null;
            if (
              !hasPending &&
              holdoverPolicy.mode === 'hold_until_successor' &&
              effectiveTermYears !== null &&
              effectiveTermYears > 0 &&
              Number.isInteger(effectiveTermYears)
            ) {
              const baseCycleYear = cycleYearOf(candidateResult, electing);
              const stepYears = effectiveTermYears;
              const firstSuccessorYear =
                nextRegularElectionDate !== null
                  ? Number(nextRegularElectionDate.slice(0, 4))
                  : baseCycleYear + stepYears;
              const stateCertifiedYears = certifiedHoldoverYearsByState.get(officeState);
              const todayYear = Number(input.today.slice(0, 4));
              let allElapsedCyclesConfirmedNoReplacement = true;
              let checkedCycles = 0;
              for (let y = firstSuccessorYear; y <= todayYear + 1; y += stepYears) {
                const probeDate =
                  y === firstSuccessorYear && nextRegularElectionDate !== null
                    ? nextRegularElectionDate
                    : `${String(y)}-11-01`;
                const cycleStart = rule !== null ? safeEvaluateTermStart(rule, y, probeDate) : null;
                const cycleStartDate =
                  cycleStart !== null
                    ? cycleStart.kind === 'exact'
                      ? cycleStart.date
                      : cycleStart.latest
                    : `${String(y + 1)}-01-01`;
                if (cycleStartDate > input.today) break;
                checkedCycles += 1;
                if (uncertifiedContestedYears.has(y) || unmarkedLeaderYears.has(y)) {
                  allElapsedCyclesConfirmedNoReplacement = false;
                  break;
                }
                const hasConfirmedNoReplacement =
                  noWinnerCertifiedYears.has(y) ||
                  partialWinnerCertifiedYears.has(y) ||
                  input.noCandidateProofByOffice?.has(office.slug) === true ||
                  (STATEWIDE_LOCAL_RESULTS_HOLDOVER_STATES.has(officeState) &&
                    stateCertifiedYears?.has(y) === true);
                if (!hasConfirmedNoReplacement) {
                  allElapsedCyclesConfirmedNoReplacement = false;
                  break;
                }
              }
              if (checkedCycles > 0 && allElapsedCyclesConfirmedNoReplacement) {
                statutoryHoldoverCitation = holdoverPolicy.citation;
              }
            }

            const withinNoWinnerHold =
              !hasPending &&
              holdoverPolicy.mode !== 'no_holdover' &&
              unmarkedLeaderYears.size === 0 &&
              noWinnerElapsed <= DERIVED_TURNOVER_HOLD_DAYS;
            if (
              input.replacedOffices?.has(office.slug) !== true &&
              (waitingForPending || statutoryHoldoverCitation !== null || withinNoWinnerHold)
            ) {
              heldCandidates.push({
                result: candidateResult,
                endedOn: expired.end,
                basis: expired.basis,
                statutoryCitation: statutoryHoldoverCitation,
              });
            }
          }
          continue;
        }
        if (seatedCohorts.length === 0) {
          if (termUnknownDate === null || candidateResult.election_date === termUnknownDate) {
            termUnknownDate = candidateResult.election_date;
            termUnknownResults.push(candidateResult);
            continue;
          }
        }
        break;
      }

      if (heldCandidates.length > 0) {
        const currentKeys = new Set<string>();
        let currentCount = 0;
        for (const cohort of seatedCohorts) {
          for (const winner of resultWinners(cohort.result)) {
            const key = winnerKey(winner);
            if (key !== null) {
              if (currentKeys.has(key)) continue;
              currentKeys.add(key);
            }
            currentCount += 1;
          }
        }
        if (currentCount < office.seats) {
          for (const held of heldCandidates) {
            const addedKeys = new Set<string>();
            let addedCount = 0;
            for (const winner of resultWinners(held.result)) {
              if (!stillListed(winner, held.result)) continue;
              const key = winnerKey(winner);
              if (key !== null) {
                if (currentKeys.has(key) || addedKeys.has(key)) continue;
                addedKeys.add(key);
              }
              addedCount += 1;
            }
            if (addedCount === 0 || currentCount + addedCount > office.seats) continue;
            for (const k of addedKeys) currentKeys.add(k);
            currentCount += addedCount;
            seatedCohorts.push({
              result: held.result,
              claim: null,
              heldTermEndedOn: held.basis === 'cited' ? held.endedOn : null,
              heldStatutoryCitation: held.statutoryCitation,
            });
            bump(counts, 'derived_held_turnover', addedCount);
            if (held.statutoryCitation !== null) {
              bump(counts, 'derived_statutory_holdover', addedCount);
            }
            if (currentCount >= office.seats) break;
          }
        }
      }

      const activePending = pendingEntries.filter(
        (entry) =>
          !hasSpecialOrUnexpiredForTerm(
            entry.result.election_date,
            entry.termStartDay,
            null,
            normalizeResultSeat(rawSeatLabelOfResult(entry.result)),
            seatIdentityOf(entry.result.source_key),
          ),
      );
      if (activePending.length > 0) {
        const latestRegularKey =
          results
            .filter(
              (r) =>
                r.certified &&
                r.party === null &&
                GENERAL_KINDS.has(r.kind) &&
                !UNEXPIRED_KEY.test(r.source_key) &&
                input.contestTerms?.get(r.source_key)?.kind !== 'short',
            )
            .sort(compareGeneralDesc)[0]?.source_key ?? null;
        const pendingItems: { readonly winner: Winner; readonly entry: PendingEntry }[] = [];
        const seenPendingKeys = new Set<string>();
        for (const entry of activePending) {
          for (const winner of resultWinners(entry.result)) {
            const key = winnerKey(winner);
            if (key !== null) {
              if (seenPendingKeys.has(key)) continue;
              seenPendingKeys.add(key);
            }
            pendingItems.push({ winner, entry });
          }
        }
        if (pendingItems.length <= office.seats) {
          for (const { winner, entry } of pendingItems) {
            const key = winnerKey(winner);
            const name = collapse(winner.name);
            if (key === null || looksPersonal(winner.name) || looksPersonal(name)) continue;
            const pendingCheckedAt = entry.result.checked_at ?? input.resultsCheckedAt;
            const pendingStartDate = entry.takesOfficeOn ?? entry.result.takes_office_on;
            const personKey = `result:${office.slug}:${key}`;
            // Regular general / general_runoff incoming elects are emitted by
            // `recordIncomingResultStart` after enforcing majority, short-term, and departed guards.
            const handledByIncomingStart =
              entry.result.source_key === latestRegularKey && GENERAL_KINDS.has(entry.result.kind);
            if (!handledByIncomingStart) {
              const electKey = `${office.slug}|${personKey}|${entry.result.source_key}`;
              if (!elects.has(electKey)) {
                elects.set(
                  electKey,
                  ElectRowSchema.parse({
                    office_key: office.slug,
                    person_key: personKey,
                    name,
                    result_key: entry.result.source_key,
                    election_date: entry.result.election_date,
                    takes_office_on: entry.takesOfficeOn,
                    basis: entry.basis,
                    source_url: entry.result.source_url,
                    checked_at: pendingCheckedAt,
                  }),
                );
                bump(counts, 'derived_elected');
                if (entry.basis === 'unknown_start') {
                  bump(counts, 'derived_elected_unknown_start');
                }
              }
            }
            if (pendingStartDate !== null) {
              const parts = parseName(name, 'auto');
              winClaims.push({
                officeKey: office.slug,
                personKey,
                name,
                parts,
                readings: nameKeyReadings(parts),
                party: winner.party,
                electionDate: entry.result.election_date,
                startDate: pendingStartDate,
                startBasis:
                  entry.takesOfficeOn !== null ? 'cited_term_start' : 'result_takes_office_on',
                status: 'pending',
                resultKey: entry.result.source_key,
                sourceUrl: entry.result.source_url,
                quote: winnerQuote(winner),
                checkedAt: pendingCheckedAt,
              });
            }
          }
        }
      }

      if (heldCandidates.length > 0 && sourced.length > 0) {
        recordExpiredUnknownHolders(rule, electing);
      }
      if (heldCandidates.length > 0 && sourced.length === 0) {
        const latestHeld = heldCandidates[0];
        if (latestHeld !== undefined) {
          const alreadyListed = expiredUnknownHolderOffices.some(
            (entry) => entry.officeKey === office.slug,
          );
          if (!alreadyListed) {
            expiredUnknownHolderOffices.push({
              officeKey: office.slug,
              officeTitle: office.title,
              electionDate: latestHeld.result.election_date,
              termEndedOn: latestHeld.endedOn,
              status: 'term_ended_new_holder_unknown',
              holderKeys: [],
            });
          }
        }
      }

      if (seatedCohorts.length === 0) {
        recordExpiredUnknownHolders(rule, electing);
        recordIncomingResultStart(rule, []);
        if (termUnknownResults.length > 0 && sourced.length === 0) {
          let unknownCount = 0;
          for (const unknownResult of termUnknownResults) {
            if (
              hasSpecialOrUnexpiredForTerm(
                unknownResult.election_date,
                null,
                null,
                normalizeResultSeat(rawSeatLabelOfResult(unknownResult)),
                seatIdentityOf(unknownResult.source_key),
              )
            ) {
              continue;
            }
            unknownCount += resultWinners(unknownResult).length;
          }
          if (unknownCount > 0) {
            bump(counts, 'term_unknown', unknownCount);
          }
        }
        if (sourced.length === 0 && !hasSpecialOrUnexpiredForTerm(input.today)) {
          seatFallbackHolders(office, new Set(), 0, false);
        }
        continue;
      }
    }

    // Deduplicate repeat winners across stacked cohorts, keeping the newest term.
    const stackedWinners: StackedWinner[] = [];
    const seenWinnerKeys = new Set<string>();
    for (const cohort of seatedCohorts) {
      const cohortWinners = resultWinners(cohort.result);
      for (const winner of cohortWinners) {
        if (cohort.heldTermEndedOn !== undefined && !stillListed(winner, cohort.result)) {
          bump(counts, 'derived_not_on_list');
          continue;
        }
        const key = winnerKey(winner);
        if (movedTo(office.slug, cohort.result.election_date, nameParts(winner.name)) !== null) {
          bump(counts, 'derived_moved_seat');
          const movedName = collapse(winner.name);
          if (
            sourced.length === 0 &&
            key !== null &&
            !looksPersonal(winner.name) &&
            !looksPersonal(movedName)
          ) {
            const movedParts = parseName(movedName, 'auto');
            const movedPersonKey = `result:${office.slug}:${key}`;
            movedOutDerivedIncumbents.push({
              source: 'derived',
              holderKey: `${office.slug}|${movedPersonKey}|`,
              officeKey: office.slug,
              personKey: movedPersonKey,
              derivedWinnerKey: key,
              name: movedName,
              parts: movedParts,
              readings: nameKeyReadings(movedParts),
              party: winner.party,
              since: cohort.claim?.basis === 'cited_term_start' ? cohort.claim.from : null,
              electionDate: cohort.result.election_date,
              checkedAt: cohort.result.checked_at ?? input.resultsCheckedAt,
              inBaseline: false,
              hasPriorOfficeElectionWin: true,
              resultKey: cohort.result.source_key,
              sourceUrl: cohort.result.source_url,
            });
          }
          continue;
        }
        if (key !== null) {
          if (seenWinnerKeys.has(key)) continue;
          seenWinnerKeys.add(key);
        }
        stackedWinners.push({
          winner,
          result: cohort.result,
          claim: cohort.claim,
          heldTermEndedOn: cohort.heldTermEndedOn ?? null,
          heldStatutoryCitation: cohort.heldStatutoryCitation ?? null,
          vacancyTermEnd: cohort.vacancyTermEnd ?? null,
          isVacancy: cohort.isVacancy === true,
        });
      }
    }
    if (stackedWinners.length === 0) {
      recordIncomingResultStart(rule, []);
      continue;
    }

    const newestCohort = seatedCohorts.find((c) => !c.isVacancy) ?? seatedCohorts[0];
    if (newestCohort === undefined) {
      recordIncomingResultStart(rule, []);
      continue;
    }
    const general = newestCohort.result;
    const newestDateCohorts = seatedCohorts.filter(
      (cohort) =>
        cohort.result.election_date === general.election_date && cohort.isVacancy !== true,
    );
    const newestDateSourceKeys = new Set(
      (newestDateCohorts.length > 0 ? newestDateCohorts : [newestCohort]).map(
        (cohort) => cohort.result.source_key,
      ),
    );
    // More running winners than seats: someone of an older vote has left, and nothing says who. The
    // winners of the last vote stay, and nobody of an older one is named.
    const lastWinners = stackedWinners.filter(
      (entry) => entry.result.election_date === general.election_date,
    );
    if (
      stackedWinners.length > office.seats &&
      lastWinners.length > 0 &&
      lastWinners.length <= office.seats
    ) {
      bump(counts, 'derived_older_winners_held', stackedWinners.length - lastWinners.length);
      stackedWinners.splice(0, stackedWinners.length, ...lastWinners);
    }
    const checkedAt = general.checked_at ?? input.resultsCheckedAt;

    // Winners of the newest cohort alone: when replacing stale sourced holders on a staggered
    // multi-seat board, only replace the seats of this vote and never resurrect older cohorts.
    const newestCohortWinners: StackedWinner[] = [];
    const seenNewestKeys = new Set<string>();
    for (const winner of resultWinners(newestCohort.result)) {
      const key = winnerKey(winner);
      if (key !== null) {
        if (seenNewestKeys.has(key)) continue;
        seenNewestKeys.add(key);
      }
      newestCohortWinners.push({
        winner,
        result: newestCohort.result,
        claim: newestCohort.claim,
        heldTermEndedOn: newestCohort.heldTermEndedOn ?? null,
        heldStatutoryCitation: newestCohort.heldStatutoryCitation ?? null,
        vacancyTermEnd: newestCohort.vacancyTermEnd ?? null,
        isVacancy: newestCohort.isVacancy ?? false,
      });
    }

    const newestClaim = newestCohort.claim;
    const replacementWindow =
      newestClaim !== null &&
      newestClaim.basis === 'window_start' &&
      newestClaim.startWindow !== undefined &&
      input.today >= newestClaim.from
        ? newestClaim.startWindow
        : null;
    const evidenceCheckDate =
      replacementWindow !== null ? replacementWindow.earliest : newestClaim?.from;
    const winnerNameReadings = new Set(
      stackedWinners.flatMap((entry) => winnerReadings(entry.winner)),
    );
    const newestWinnerNameReadings = new Set(
      newestCohortWinners.flatMap((entry) => winnerReadings(entry.winner)),
    );
    const baselineCutoff =
      input.baselinePeriod ??
      `${String(Number(input.today.slice(0, 4)) - 1).padStart(4, '0')}-12-31`;
    const useBaselineForTerm = newestClaim !== null && newestClaim.from > baselineCutoff;
    const lastContestWinnerItems: { readonly winner: Winner; readonly result: BResult }[] = [];
    const seenLastContestWinnerKeys = new Set<string>();
    const lastContestLosers: Winner[] = [];
    for (const cohort of newestDateCohorts.length > 0 ? newestDateCohorts : [newestCohort]) {
      for (const candidate of cohort.result.candidates ?? []) {
        if (candidate.winner) {
          const key = winnerKey(candidate);
          if (key !== null) {
            if (seenLastContestWinnerKeys.has(key)) continue;
            seenLastContestWinnerKeys.add(key);
          }
          lastContestWinnerItems.push({ winner: candidate, result: cohort.result });
        } else {
          lastContestLosers.push(candidate);
        }
      }
    }
    const lastContestWinners = lastContestWinnerItems.map((item) => item.winner);
    const otherActiveWinners = stackedWinners
      .filter((entry) => !newestDateSourceKeys.has(entry.result.source_key))
      .map((entry) => entry.winner);
    const loserNameReadings = new Set(
      lastContestLosers.flatMap((candidate) => winnerReadings(candidate)),
    );
    const winnerPartsList: NameParts[] = stackedWinners.map((entry) =>
      parseName(entry.winner.name, 'auto'),
    );
    const baselineNames = useBaselineForTerm
      ? [...(input.baselineHolderNames?.get(office.slug) ?? [])]
      : [];
    const priorHolderNameReadings = new Set<string>(baselineNames);
    const priorHolderPartsList: NameParts[] = baselineNames.map((name) => parseName(name, 'auto'));
    const priorCycleWinnersParts: NameParts[] = [];
    for (const priorResult of electingResults) {
      if (priorResult.election_date < general.election_date) {
        for (const candidate of resultWinners(priorResult)) {
          const parts = parseName(candidate.name, 'auto');
          priorHolderPartsList.push(parts);
          if (
            office.term_years !== null &&
            Number.isInteger(office.term_years) &&
            Number(general.election_date.slice(0, 4)) -
              Number(priorResult.election_date.slice(0, 4)) ===
              office.term_years
          ) {
            priorCycleWinnersParts.push(parts);
          }
          for (const reading of winnerReadings(candidate)) {
            priorHolderNameReadings.add(reading);
          }
        }
      }
    }
    const sameDay = [...new Set(stackedWinners.map((e) => e.result))].filter(
      (r) => r.election_date === general.election_date,
    );
    for (const candidate of lastContestLosers) {
      priorHolderPartsList.push(parseName(candidate.name, 'auto'));
      for (const reading of winnerReadings(candidate)) {
        priorHolderNameReadings.add(reading);
      }
    }
    const seatCountKnown = !office.placeholder && office.seat_count_known !== false;
    const hasCitedStart =
      rule !== null &&
      newestClaim !== null &&
      ((newestClaim.basis === 'cited_term_start' && publishedSinceOf(newestClaim) !== null) ||
        replacementWindow !== null);
    const assessHolder = (
      holder: BOfficeholder,
      isPriorCycleWinner = false,
      newestOnly = false,
    ) => {
      const holderPerson = input.people.get(holder.person_key);
      const hParts = personParts(holderPerson);
      const comparison = comparePageHolderToResult({
        holderPerson,
        lastContestWinners,
        lastContestLosers,
        otherActiveWinners,
      });
      const turnoverEvidence =
        input.turnoverEvidence?.get(holder.source_key) ?? input.turnoverEvidence?.get(office.slug);
      const replaceable =
        !precinct &&
        seatCountKnown &&
        newestClaim !== null &&
        canReplaceSourcedHolder({
          holder,
          officeSeats: office.seats,
          seatCountKnown,
          claimFrom: newestClaim.from,
          ...(evidenceCheckDate === undefined ? {} : { evidenceCheckDate }),
          electionDate: general.election_date,
          winnerCount: newestOnly ? newestCohortWinners.length : stackedWinners.length,
          today: input.today,
          hasCitedTermStart: hasCitedStart,
          holderNameReadings: personReadings(holderPerson),
          winnerNameReadings: newestOnly ? newestWinnerNameReadings : winnerNameReadings,
          priorHolderNameReadings,
          loserNameReadings,
          holderMatchesWinner: comparison.outcome === 'confirmed',
          holderLostLastVote: comparison.outcome === 'stale_loser',
          holderParts: hParts,
          winnerParts: winnerPartsList,
          priorHolderParts: priorHolderPartsList,
          isPriorCycleWinner,
          baselineCutoff,
          ...(turnoverEvidence === undefined ? {} : { turnoverEvidence }),
        });
      return { holder, holderPerson, hParts, comparison, replaceable };
    };
    const sourcedAssessments = sourced.map((holder) => assessHolder(holder, false));
    const allSourcedReplaceable =
      sourced.length > 0 && sourcedAssessments.every((entry) => entry.replaceable);
    // On a staggered multi-seat board, winners of the earlier cycle's vote identify exactly which
    // sitting members are leaving when their count matches the new cycle's winners.
    const partialBoardOutgoing =
      !allSourcedReplaceable &&
      sourced.length > 0 &&
      office.seats > 1 &&
      !precinct &&
      hasCitedStart &&
      priorCycleWinnersParts.length > 0
        ? sourcedAssessments.filter((assessed) => {
            const { hParts } = assessed;
            if (hParts === null) return false;
            return (
              priorCycleWinnersParts.some((prior) => samePersonByKnownNickname(hParts, prior)) &&
              assessHolder(assessed.holder, true).replaceable
            );
          })
        : [];
    const replacingPartialBoard =
      partialBoardOutgoing.length > 0 && partialBoardOutgoing.length === lastContestWinners.length;
    const baseReplacingSourced = allSourcedReplaceable || replacingPartialBoard;

    const loserHolders = sourcedAssessments.filter(
      (entry) => entry.comparison.outcome === 'stale_loser' && entry.replaceable,
    );
    const unmatchedLastWinnerEntries = stackedWinners.filter((entry) => {
      if (!newestDateSourceKeys.has(entry.result.source_key)) return false;
      const wParts = parseName(entry.winner.name, 'auto');
      return !sourcedAssessments.some(
        (assessed) =>
          candidateMatchesPerson(assessed.hParts, wParts) !== null ||
          (assessed.hParts !== null && samePersonByKnownNickname(assessed.hParts, wParts)),
      );
    });
    // A board that elects a part of its seats: only the seats of this election change hands.
    const sameDayWinners = stackedWinners
      .filter((e) => sameDay.includes(e.result))
      .map((e) => e.winner);
    const rawPart =
      !baseReplacingSourced &&
      sourced.length > 0 &&
      office.seats > 1 &&
      !precinct &&
      seatCountKnown &&
      newestClaim !== null &&
      newestClaim.basis === 'cited_term_start' &&
      input.today >= newestClaim.from
        ? partOfBoard({
            sourced,
            seats: office.seats,
            claimFrom: newestClaim.from,
            today: input.today,
            termYears: termYearsOfResult(
              office,
              officeState,
              cycleYearOf(general, electingResults),
            ),
            general,
            sameDay,
            winners: sameDayWinners,
            older: stackedWinners
              .filter((e) => !sameDay.includes(e.result) && e.claim !== null)
              .map((e) => e.winner),
            prior: electingResults,
            december: useBaselineForTerm ? input.baselineHolderNames?.get(office.slug) : undefined,
            readingsOf: (holder) => personReadings(input.people.get(holder.person_key)),
            partsOf: (holder) => personParts(input.people.get(holder.person_key)),
            evidenceOf: (holder) =>
              input.turnoverEvidence?.get(holder.source_key) ??
              input.turnoverEvidence?.get(office.slug),
            deferOpenSeats: input.laterVoteOffices?.has(office.slug) === true,
          })
        : null;
    if (rawPart?.ambiguous === true) {
      bump(counts, 'partial_board_ambiguous');
      unresolvedPartialBoards.push({
        officeKey: office.slug,
        officeTitle: office.title,
        seats: office.seats,
        winnerCount: sameDayWinners.length,
        sittingCount: sourced.length,
        reason: 'ambiguous_outgoing_members',
      });
    }
    const part = rawPart !== null && rawPart.write.size > 0 ? rawPart : null;

    const replaceableSourced =
      !baseReplacingSourced &&
      part === null &&
      input.laterVoteOffices?.has(office.slug) !== true &&
      office.seats > 1 &&
      sourced.length > 0
        ? sourced
            .map((holder) => assessHolder(holder, false, true))
            .filter((entry) => entry.replaceable)
        : [];
    const isPartialStaggeredReplacement =
      !baseReplacingSourced &&
      part === null &&
      input.laterVoteOffices?.has(office.slug) !== true &&
      office.seats > 1 &&
      replaceableSourced.length > 0 &&
      replaceableSourced.length < sourced.length &&
      newestCohortWinners.length >= replaceableSourced.length &&
      sourced.length - replaceableSourced.length + newestCohortWinners.length <= office.seats;
    const replacingSourced = baseReplacingSourced || isPartialStaggeredReplacement;

    const replacingPartialLosers =
      !replacingSourced &&
      part === null &&
      sourced.length > 0 &&
      office.seats > 1 &&
      loserHolders.length > 0 &&
      unmatchedLastWinnerEntries.length > 0 &&
      unmatchedLastWinnerEntries.length <= loserHolders.length;

    const emptySeat = office.seats === 1 ? input.emptySeatByOffice?.get(office.slug) : undefined;
    const isListedVacant =
      office.seats === 1 &&
      (emptySeat !== undefined || input.vacantOffices?.has(office.slug) === true);
    const departedParts =
      emptySeat?.person_name !== null && emptySeat?.person_name !== undefined
        ? parseName(emptySeat.person_name, 'auto')
        : null;
    const winnerIsDeparted =
      departedParts !== null &&
      stackedWinners.some((entry) =>
        samePersonByKnownNickname(parseName(entry.winner.name, 'auto'), departedParts),
      );
    const vacancyReportDay = emptySeat?.effective_on ?? emptySeat?.checked_on ?? null;
    const vacantUntilPassed =
      emptySeat !== undefined &&
      newestClaim !== null &&
      emptySeat.vacant_until !== null &&
      emptySeat.vacant_until <= input.today &&
      emptySeat.vacant_until <= newestClaim.from;
    const vacancyPredatesNewTerm =
      emptySeat !== undefined &&
      newestClaim !== null &&
      newestClaim.basis === 'cited_term_start' &&
      input.today >= newestClaim.from &&
      !winnerIsDeparted &&
      ((vacancyReportDay !== null &&
        vacancyReportDay < newestClaim.from &&
        (emptySeat.vacant_until === null || emptySeat.vacant_until <= newestClaim.from)) ||
        vacantUntilPassed);
    const isStatedVacant = isListedVacant && !vacancyPredatesNewTerm;
    const inFullRoster = input.fullRosterOffices?.has(office.slug) === true;
    const absentFromFullRoster =
      inFullRoster &&
      newestClaim !== null &&
      dayNumber(input.today) - dayNumber(newestClaim.from) > SEAT_EMPTY_TERM_AGE_DAYS;
    const blockedEmpty = sourced.length === 0 && (isStatedVacant || absentFromFullRoster);

    officePlans.push({
      office,
      precinct,
      sourced,
      gaUnopposedPrimaryKeys,
      stackedWinners,
      newestCohortWinners,
      general,
      checkedAt,
      newestClaim,
      replacingSourced,
      isPartialStaggeredReplacement,
      replaceableSourced,
      part,
      replacingPartialBoard,
      partialBoardOutgoing,
      replacingPartialLosers,
      loserHolders,
      unmatchedLastWinnerEntries,
      sourcedAssessments,
      lastContestWinners,
      blockedEmpty,
      recordIncomingResultStart: (derivedEmittedForOffice, options) => {
        recordIncomingResultStart(rule, derivedEmittedForOffice, options);
      },
    });

    // Collect certified seated winners with a statutory/cited start date as Office B win claims.
    const willEmitDerived = sourced.length === 0 || replacingSourced;
    if (willEmitDerived && !blockedEmpty && stackedWinners.length <= office.seats) {
      for (const entry of stackedWinners) {
        if (entry.heldTermEndedOn !== null) continue;
        let startBasis: 'cited_term_start' | 'window_start' | 'result_takes_office_on' | null =
          null;
        let startDate: string | null = null;
        if (entry.claim?.basis === 'cited_term_start') {
          startBasis = 'cited_term_start';
          startDate = entry.claim.from;
        } else if (entry.claim?.basis === 'window_start') {
          startBasis = 'window_start';
          startDate = entry.claim.from;
        } else if (
          entry.result.takes_office_on !== null &&
          entry.result.takes_office_on <= input.today
        ) {
          startBasis = 'result_takes_office_on';
          startDate = entry.result.takes_office_on;
        }
        if (startBasis === null || startDate === null) continue;
        const key = winnerKey(entry.winner);
        const name = collapse(entry.winner.name);
        if (key === null || looksPersonal(entry.winner.name) || looksPersonal(name)) continue;
        const parts = parseName(name, 'auto');
        winClaims.push({
          officeKey: office.slug,
          personKey: `result:${office.slug}:${key}`,
          name,
          parts,
          readings: nameKeyReadings(parts),
          party: entry.winner.party,
          electionDate: entry.result.election_date,
          startDate,
          startBasis,
          status: input.today >= startDate ? 'seated' : 'pending',
          resultKey: entry.result.source_key,
          sourceUrl: entry.result.source_url,
          quote: winnerQuote(entry.winner),
          checkedAt: entry.result.checked_at ?? input.resultsCheckedAt,
        });
      }
    } else if (!willEmitDerived && sourced.length > 0) {
      // Sourced holder already occupies Office B: when they match a certified seated winner with a
      // statutory/cited start date, register them as seated in Office B with their canonical key.
      for (const holder of sourced) {
        const person = input.people.get(holder.person_key);
        const parts = personParts(person);
        const readings = parts === null ? [] : nameKeyReadings(parts);
        if (person === undefined || parts === null || readings.length === 0) continue;
        const matched = stackedWinners.find((entry) => {
          if (entry.heldTermEndedOn !== null) return false;
          const wReadings = winnerReadings(entry.winner);
          return wReadings.length > 0 && wReadings.some((k) => readings.includes(k));
        });
        if (matched === undefined) continue;
        let startBasis:
          'cited_term_start' | 'window_start' | 'result_takes_office_on' | 'sourced_since' | null =
          null;
        let startDate: string | null = null;
        if (matched.claim?.basis === 'cited_term_start') {
          startBasis = 'cited_term_start';
          startDate = matched.claim.from;
        } else if (matched.claim?.basis === 'window_start') {
          startBasis = 'window_start';
          startDate = matched.claim.from;
        } else if (
          matched.result.takes_office_on !== null &&
          matched.result.takes_office_on <= input.today
        ) {
          startBasis = 'result_takes_office_on';
          startDate = matched.result.takes_office_on;
        } else if (
          holder.since !== null &&
          holder.since >= matched.result.election_date &&
          holder.since <= input.today
        ) {
          startBasis = 'sourced_since';
          startDate = holder.since;
        }
        if (startBasis === null || startDate === null) continue;
        winClaims.push({
          officeKey: office.slug,
          personKey: holder.person_key,
          holderKey: holder.source_key,
          name: person.name,
          parts,
          readings,
          party: person.party ?? matched.winner.party,
          electionDate: matched.result.election_date,
          startDate,
          startBasis: startBasis === 'sourced_since' ? 'cited_term_start' : startBasis,
          status: input.today >= startDate ? 'seated' : 'pending',
          resultKey: matched.result.source_key,
          sourceUrl: matched.result.source_url ?? holder.field_meta['person']?.source_url ?? null,
          quote: winnerQuote(matched.winner),
          checkedAt:
            matched.result.checked_at ??
            holder.field_meta['person']?.checked_at ??
            input.resultsCheckedAt,
        });
      }
    }
  }

  // Phase 2: detect verified current incumbents (sourced or derived) who have won and taken
  // office in a different incompatible office, opening Office A strictly on/after Office B's start.
  const replacedSourcedOffices = new Set(
    officePlans.filter((plan) => plan.replacingSourced).map((plan) => plan.office.slug),
  );
  const certifiedClaimKeys = new Set(
    winClaims.map((claim) => `${claim.officeKey}|${claim.personKey}`),
  );
  const incumbentSeats: IncumbentSeat[] = [...movedOutDerivedIncumbents];

  for (const office of offices) {
    if (replacedSourcedOffices.has(office.slug)) continue;
    const sourced = current.get(office.slug) ?? [];
    const baselineNames = input.baselineHolderNames?.get(office.slug);
    const priorWins = priorWinReadingsByOffice.get(office.slug);
    for (const holder of sourced) {
      const person = input.people.get(holder.person_key);
      const parts = personParts(person);
      const readings = parts === null ? [] : nameKeyReadings(parts);
      if (person === undefined || parts === null || readings.length === 0) continue;
      const inBaseline =
        baselineNames !== undefined && readings.some((reading) => baselineNames.has(reading));
      const hasPriorOfficeElectionWin =
        priorWins !== undefined && readings.some((reading) => priorWins.has(reading));
      incumbentSeats.push({
        source: 'sourced',
        holderKey: holder.source_key,
        officeKey: office.slug,
        personKey: holder.person_key,
        name: person.name,
        parts,
        readings,
        party: person.party,
        since: holder.since,
        electionDate: null,
        checkedAt: holder.field_meta['person']?.checked_at ?? null,
        inBaseline,
        hasPriorOfficeElectionWin,
        resultKey: null,
        sourceUrl: holder.field_meta['person']?.source_url ?? null,
      });
      if (
        holder.since !== null &&
        holder.since <= input.today &&
        !certifiedClaimKeys.has(`${office.slug}|${holder.person_key}`)
      ) {
        winClaims.push({
          officeKey: office.slug,
          personKey: holder.person_key,
          holderKey: holder.source_key,
          name: person.name,
          parts,
          readings,
          party: person.party,
          electionDate: holder.since,
          startDate: holder.since,
          startBasis: 'sourced_since',
          status: 'seated',
          resultKey: null,
          sourceUrl:
            holder.field_meta['person']?.source_url ??
            holder.field_meta['since']?.source_url ??
            null,
          quote: holder.field_meta['person']?.quote ?? person.name,
          checkedAt:
            holder.field_meta['person']?.checked_at ??
            holder.field_meta['since']?.checked_at ??
            input.resultsCheckedAt,
        });
      }
    }
  }

  for (const plan of officePlans) {
    const willEmitDerived = plan.sourced.length === 0 || plan.replacingSourced;
    if (!willEmitDerived || plan.blockedEmpty) continue;
    for (const entry of plan.stackedWinners) {
      const key = winnerKey(entry.winner);
      const name = collapse(entry.winner.name);
      if (key === null || looksPersonal(entry.winner.name) || looksPersonal(name)) continue;
      const parts = parseName(name, 'auto');
      const personKey = `result:${plan.office.slug}:${key}`;
      incumbentSeats.push({
        source: 'derived',
        holderKey: `${plan.office.slug}|${personKey}|`,
        officeKey: plan.office.slug,
        personKey,
        derivedWinnerKey: key,
        name,
        parts,
        readings: nameKeyReadings(parts),
        party: entry.winner.party,
        since: entry.claim?.basis === 'cited_term_start' ? entry.claim.from : null,
        electionDate: entry.result.election_date,
        checkedAt: entry.result.checked_at ?? input.resultsCheckedAt,
        inBaseline: false,
        hasPriorOfficeElectionWin: true,
        resultKey: entry.result.source_key,
        sourceUrl: entry.result.source_url,
      });
    }
  }

  const promotedBaselineCutoff =
    input.baselinePeriod ?? `${String(Number(input.today.slice(0, 4)) - 1).padStart(4, '0')}-12-31`;
  const promoted = detectPromotedVacancies({
    today: input.today,
    ...(input.state !== undefined ? { state: input.state } : {}),
    baselinePeriod: promotedBaselineCutoff,
    offices,
    ...(input.officeGeo !== undefined ? { officeGeo: input.officeGeo } : {}),
    incumbents: incumbentSeats,
    wins: winClaims,
  });
  for (const [name, value] of Object.entries(promoted.counts)) {
    bump(counts, name, value);
  }

  // Phase 3: emit derived holders (with vacated promoted incumbents removed before seat-cap
  // checks), term_end fills, and holder conflicts in deterministic office byte order.
  for (const plan of officePlans) {
    const {
      office,
      precinct,
      sourced,
      gaUnopposedPrimaryKeys,
      stackedWinners,
      newestCohortWinners,
      general,
      checkedAt,
      replacingSourced,
      isPartialStaggeredReplacement,
      replaceableSourced,
      part,
      replacingPartialBoard,
      partialBoardOutgoing,
      replacingPartialLosers,
      loserHolders,
      unmatchedLastWinnerEntries,
      sourcedAssessments,
      lastContestWinners,
      blockedEmpty,
      recordIncomingResultStart: recordOfficeIncomingStart,
    } = plan;

    const emitWinners = (entriesToEmit: readonly StackedWinner[]): BOfficeholder[] => {
      const emittedHolders: BOfficeholder[] = [];
      for (const entry of entriesToEmit) {
        const {
          winner,
          result: sourceResult,
          claim,
          heldTermEndedOn,
          heldStatutoryCitation,
          vacancyTermEnd,
        } = entry;
        const key = winnerKey(winner);
        if (key === null || looksPersonal(winner.name)) {
          bump(counts, 'winner_unnamed');
          continue;
        }
        const entryCheckedAt = sourceResult.checked_at ?? input.resultsCheckedAt;
        const unopposedMeta = unopposedProvenance.get(sourceResult.source_key);
        const isGaUnopposedPrimary = gaUnopposedPrimaryKeys.has(sourceResult.source_key);
        const isRetention = sourceResult.kind === 'retention';
        const quote = resultWinnerQuote(sourceResult, winner);
        const proof: FieldMetaRow = {
          source_url: sourceResult.source_url,
          quote:
            unopposedMeta?.quote ??
            (isGaUnopposedPrimary ? `${quote} — ${GA_UNOPPOSED_PRIMARY_PROVENANCE}` : quote),
          confidence: 'low',
          checked_at: entryCheckedAt,
          ...(precinct
            ? {
                rule_citation:
                  'Idaho Code §§ 34-601, 34-624, 34-502. Elected at primary, subject to replacement. State precinct ID ' +
                  precinct.district.sourceId +
                  '.',
              }
            : isGaUnopposedPrimary
              ? {
                  rule_citation:
                    'O.C.G.A. § 21-2-501(a)(1); won the primary, no candidate of the other party (an independent or write-in candidate can still win in November)',
                }
              : unopposedMeta?.statutoryBasis != null
                ? { rule_citation: unopposedMeta.statutoryBasis }
                : heldStatutoryCitation !== null
                  ? { rule_citation: heldStatutoryCitation }
                  : {}),
          derived: { rule: 'result_winner', inputs: [sourceResult.source_key] },
        };
        // Hard Nonpartisan Guard: never attach a party label to a statutorily nonpartisan office.
        const effectiveWinner =
          office.partisan === false && winner.party !== null ? { ...winner, party: null } : winner;
        const person = winnerPerson(
          office.slug,
          key,
          effectiveWinner,
          unopposedMeta?.dataset ?? input.datasetOf(sourceResult),
          effectiveWinner.party !== null ? proof : undefined,
        );
        const personAliases = aliasesOf(person);
        if (personAliases.some((alias) => looksPersonal(alias.alias))) {
          bump(counts, 'winner_unnamed');
          continue;
        }
        const holderKey = `${office.slug}|${person.source_key}|`;
        if (officeholders.has(holderKey)) continue;
        const sinceValue = claim === null ? null : publishedSinceOf(claim);
        const termEndValue = claim === null ? null : publishedTermEndOf(claim);
        const includeTermEnded = heldTermEndedOn !== null && sourceResult.source_url !== null;
        const resolvedTermEnd = termEndValue ?? vacancyTermEnd;
        // The bundle replaces exactly the rows this stage compared with the result, by their key.
        const comparedHolders = part?.compared ?? sourced;
        const sinceProof: FieldMetaRow =
          (replacingSourced || part !== null) && comparedHolders.length < 10
            ? {
                ...proof,
                derived: {
                  rule: 'result_winner',
                  inputs: [
                    sourceResult.source_key,
                    ...comparedHolders.map((holder) => holder.source_key),
                  ],
                },
              }
            : proof;
        const effectiveSinceValue = isRetention ? null : sinceValue;
        const fieldMeta: Record<string, FieldMetaRow> = { person: proof };
        if (effectiveSinceValue !== null) fieldMeta['since'] = sinceProof;
        if (resolvedTermEnd !== null) fieldMeta['term_end'] = proof;
        if (includeTermEnded) {
          fieldMeta['term_ended_on'] = {
            source_url: sourceResult.source_url,
            quote,
            confidence: 'low',
            checked_at: entryCheckedAt,
            ...(heldStatutoryCitation !== null ? { rule_citation: heldStatutoryCitation } : {}),
            derived: { rule: 'result_winner', inputs: [sourceResult.source_key] },
          };
        }
        people.set(person.source_key, person);
        for (const alias of personAliases) aliases.set(alias.source_key, alias);
        const derivedSeatLabel =
          input.contestTerms?.get(sourceResult.source_key)?.seat_label ?? null;
        const holderRow = BOfficeholderSchema.parse({
          source_key: holderKey,
          office_key: office.slug,
          person_key: person.source_key,
          seat_label: derivedSeatLabel,
          since: effectiveSinceValue,
          until: null,
          term_end: resolvedTermEnd,
          ...(includeTermEnded ? { term_ended_on: heldTermEndedOn } : {}),
          seat_up_next: null,
          term_limited: null,
          not_running: null,
          cash_on_hand_cents: null,
          cash_as_of: null,
          cash_source_url: null,
          field_meta: fieldMeta,
        });
        officeholders.set(holderKey, holderRow);
        emittedHolders.push(holderRow);
        if (precinct) bump(counts, 'id_precinct_derived');
        if (unopposedMeta !== undefined) bump(counts, 'unopposed_derived_holders');
        bump(counts, 'derived_holders');
      }
      return emittedHolders;
    };

    const fillMatchedTermEnds = (holdersToCheck: readonly BOfficeholder[]): void => {
      for (const holder of holdersToCheck) {
        const person = input.people.get(holder.person_key);
        const holderParts = personParts(person);
        const readings = personReadings(person);
        if (readings.length === 0 && holderParts === null) continue;
        const matched = stackedWinners.filter(
          (
            entry,
          ): entry is StackedWinner & {
            readonly claim: Extract<SeatClaim, { readonly state: 'seated' }>;
          } => {
            if (entry.claim === null || entry.claim.basis !== 'cited_term_start') return false;
            const heldPastEnd =
              holder.term_ended_on !== undefined &&
              holder.term_ended_on !== null &&
              holder.term_ended_on <= input.today;
            if (
              holder.term_end !== null &&
              !(
                (entry.result.kind === 'retention' ||
                  heldPastEnd ||
                  holder.term_end <= entry.claim.from) &&
                holder.term_end < entry.claim.to
              )
            ) {
              return false;
            }
            const wReadings = winnerReadings(entry.winner);
            if (wReadings.length > 0 && wReadings.some((k) => readings.includes(k))) return true;
            if (holderParts === null) return false;
            const wParts = parseName(entry.winner.name, 'auto');
            return (
              candidateMatchesPerson(holderParts, wParts) !== null ||
              samePersonByKnownNickname(holderParts, wParts)
            );
          },
        );
        if (matched.length === 0) continue;
        const distinctEnds = new Set(matched.map((m) => m.claim.to));
        if (distinctEnds.size !== 1) continue;
        const chosenEntry = matched[0];
        if (chosenEntry === undefined) continue;
        const heldPastEnd =
          holder.term_ended_on !== undefined &&
          holder.term_ended_on !== null &&
          holder.term_ended_on <= input.today;
        const needsTermEnd =
          holder.term_end === null ||
          ((chosenEntry.result.kind === 'retention' ||
            heldPastEnd ||
            holder.term_end <= chosenEntry.claim.from) &&
            chosenEntry.claim.to > holder.term_end);
        if (!needsTermEnd) continue;
        const termEndProof: FieldMetaRow = {
          source_url: chosenEntry.result.source_url,
          quote: winnerQuote(chosenEntry.winner),
          confidence: 'low',
          checked_at: chosenEntry.result.checked_at ?? input.resultsCheckedAt,
          derived: { rule: 'result_winner', inputs: [chosenEntry.result.source_key] },
        };
        const prior = termEndFactsByHolder.get(holder.source_key);
        if (prior === null) continue;
        if (prior !== undefined) {
          if (prior.value !== chosenEntry.claim.to) {
            termEndFactsByHolder.set(holder.source_key, null);
          }
          continue;
        }
        termEndFactsByHolder.set(holder.source_key, {
          table: 'officeholders',
          key: holder.source_key,
          field: 'term_end',
          value: chosenEntry.claim.to,
          evidence: proofEvidence(chosenEntry.claim.to, termEndProof),
          origin: 's10-derive',
          meta: termEndProof,
        });
        bump(counts, 'derived_holder_term_end_filled');
      }
    };

    if (sourced.length === 0 || replacingSourced || part !== null) {
      if (sourced.length === 0 && blockedEmpty) {
        bump(counts, 'seat_empty');
        recordOfficeIncomingStart([]);
        continue;
      }
      // On a multi-seat board with labeled seat vacancies that name a departed person, omit only
      // that departed person's stale derived entry without dropping unrelated board seats.
      const boardVacancies =
        office.seats > 1 ? input.vacantSeatsByBoard?.get(office.slug) : undefined;
      const filterBoardVacancies = (entries: readonly StackedWinner[]): StackedWinner[] =>
        boardVacancies === undefined
          ? [...entries]
          : entries.filter((entry) => {
              const entryParts = parseName(entry.winner.name, 'auto');
              for (const directive of boardVacancies.values()) {
                if (directive.person_name === null) continue;
                const dParts = parseName(directive.person_name, 'auto');
                if (!samePersonByKnownNickname(entryParts, dParts)) continue;
                const directiveDay = directive.effective_on ?? directive.checked_on ?? null;
                const predates =
                  entry.claim !== null &&
                  entry.claim.basis === 'cited_term_start' &&
                  input.today >= entry.claim.from &&
                  ((directiveDay !== null && directiveDay < entry.claim.from) ||
                    (directive.vacant_until !== null &&
                      directive.vacant_until <= input.today &&
                      directive.vacant_until <= entry.claim.from));
                if (!predates) return false;
              }
              return true;
            });
      const filterPromoted = (entries: readonly StackedWinner[]): StackedWinner[] =>
        entries.filter((entry) => {
          const key = winnerKey(entry.winner);
          return key === null || !promoted.vacatedDerivedKeys.has(`${office.slug}|${key}`);
        });
      const activeWinners = filterPromoted(filterBoardVacancies(stackedWinners));
      if (activeWinners.length === 0) {
        recordOfficeIncomingStart([]);
        continue;
      }
      const activeNewestCohortWinners = filterPromoted(filterBoardVacancies(newestCohortWinners));
      // Count every declared winner before parsing any names. An unreadable
      // name cannot resolve an uncertain district or a contested seat count.
      const seatCapWinners = isPartialStaggeredReplacement
        ? activeNewestCohortWinners
        : activeWinners;
      if (part === null && seatCapWinners.length > office.seats) {
        bump(counts, 'derived_over_seats', seatCapWinners.length);
        recordOfficeIncomingStart([], { emitElects: false });
        continue;
      }
      const winnersToEmit =
        part !== null
          ? activeWinners.filter((entry) => part.write.has(entry.winner))
          : replacingPartialBoard
            ? activeWinners.filter((entry) => entry.result.election_date === general.election_date)
            : isPartialStaggeredReplacement
              ? activeNewestCohortWinners
              : activeWinners;
      const emittedHolders = emitWinners(winnersToEmit);
      const emitted = emittedHolders.length;
      let stayingSourced: readonly BOfficeholder[] = sourced.filter(
        (holder) => !promoted.vacatedSourcedKeys.has(holder.source_key),
      );
      if (part !== null && emitted > 0) {
        const replacedPartSet = new Set(part.compared.map((holder) => holder.source_key));
        for (const key of replacedPartSet) replacedSourcedKeys.add(key);
        if (part.compared.length > 0) {
          bump(counts, 'derived_replaced_sourced', part.compared.length);
        }
        stayingSourced = sourced.filter(
          (holder) =>
            !replacedPartSet.has(holder.source_key) &&
            !promoted.vacatedSourcedKeys.has(holder.source_key),
        );
        fillMatchedTermEnds(stayingSourced);
      } else if (replacingSourced && emitted > 0) {
        if (replacingPartialBoard) {
          const replacedPartialSet = new Set(
            partialBoardOutgoing.map((entry) => entry.holder.source_key),
          );
          for (const key of replacedPartialSet) replacedSourcedKeys.add(key);
          bump(counts, 'derived_replaced_sourced', partialBoardOutgoing.length);
          stayingSourced = sourced.filter(
            (holder) =>
              !replacedPartialSet.has(holder.source_key) &&
              !promoted.vacatedSourcedKeys.has(holder.source_key),
          );
          fillMatchedTermEnds(stayingSourced);
        } else if (isPartialStaggeredReplacement) {
          const replacedStaggeredSet = new Set(
            replaceableSourced.map((entry) => entry.holder.source_key),
          );
          for (const key of replacedStaggeredSet) replacedSourcedKeys.add(key);
          bump(counts, 'derived_replaced_sourced', replaceableSourced.length);
          stayingSourced = sourced.filter(
            (holder) =>
              !replacedStaggeredSet.has(holder.source_key) &&
              !promoted.vacatedSourcedKeys.has(holder.source_key),
          );
          fillMatchedTermEnds(stayingSourced);
        } else {
          for (const holder of sourced) replacedSourcedKeys.add(holder.source_key);
          bump(counts, 'derived_replaced_sourced', sourced.length);
          stayingSourced = [];
        }
      }
      // Count continuing sourced members who stay on the board alongside newly seated winners so
      // fallback holdovers never push a multi-seat board above `office.seats`.
      const occupiedSeats = stayingSourced.length + emitted;
      if (occupiedSeats < office.seats) {
        const occupiedNameReadings = new Set<string>();
        for (const entry of activeWinners) {
          for (const reading of winnerReadings(entry.winner)) {
            occupiedNameReadings.add(reading);
          }
        }
        for (const holder of stayingSourced) {
          for (const reading of personReadings(input.people.get(holder.person_key))) {
            occupiedNameReadings.add(reading);
          }
        }
        seatFallbackHolders(office, occupiedNameReadings, occupiedSeats, occupiedSeats > 0);
      }
      recordOfficeIncomingStart(emittedHolders);
      continue;
    }

    if (replacingPartialLosers) {
      const activeUnmatched = unmatchedLastWinnerEntries.filter((entry) => {
        const key = winnerKey(entry.winner);
        return key === null || !promoted.vacatedDerivedKeys.has(`${office.slug}|${key}`);
      });
      const emittedHolders = emitWinners(activeUnmatched);
      if (emittedHolders.length > 0) {
        const replacedLoserSet = new Set(loserHolders.map((entry) => entry.holder.source_key));
        for (const key of replacedLoserSet) replacedSourcedKeys.add(key);
        bump(counts, 'derived_replaced_sourced', loserHolders.length);
        fillMatchedTermEnds(
          sourced.filter(
            (holder) =>
              !replacedLoserSet.has(holder.source_key) &&
              !promoted.vacatedSourcedKeys.has(holder.source_key),
          ),
        );
        recordOfficeIncomingStart(emittedHolders);
        continue;
      }
    }
    recordOfficeIncomingStart([]);
    // Sourced holder stays when replacement criteria are not met: fill term_end for any exact
    // or short-name match against active-term certified winners with an exact cited term start
    // rule (never write since for a re-elected or retained holder), and extend term_end on
    // retention votes, then log a dispute if a winner differs.
    const remainingSourced = sourced.filter(
      (holder) => !promoted.vacatedSourcedKeys.has(holder.source_key),
    );
    fillMatchedTermEnds(remainingSourced);
    const older = remainingSourced
      .filter((holder) => holder.since === null || holder.since < general.election_date)
      .sort((a, b) => byteOrder(a.source_key, b.source_key));
    const disputedOlder = older.filter((holder) => {
      const assessed = sourcedAssessments.find(
        (entry) => entry.holder.source_key === holder.source_key,
      );
      return assessed?.comparison.outcome !== 'confirmed';
    });
    const chosen = disputedOlder[0] ?? older[0];
    if (chosen === undefined) continue;
    const remainingSourcedAssessments = sourcedAssessments.filter(
      (assessed) => !promoted.vacatedSourcedKeys.has(assessed.holder.source_key),
    );
    const others = lastContestWinners.filter((winner) => {
      const wParts = parseName(winner.name, 'auto');
      const readings = nameKeyReadings(wParts);
      if (readings.length === 0) return false;
      return !remainingSourcedAssessments.some(
        (assessed) =>
          candidateMatchesPerson(assessed.hParts, wParts) !== null ||
          (assessed.hParts !== null && samePersonByKnownNickname(assessed.hParts, wParts)),
      );
    });
    if (others.length === 0) continue;
    bump(counts, 'holder_conflict');
    const value = chosenValue(chosen);
    const meta = chosen.field_meta['person'];
    const row = {
      table: 'officeholders' as const,
      row_key: chosen.source_key,
      field: 'person',
      chosen: {
        value: value ?? '',
        source_url: meta?.source_url ?? null,
        checked_at: meta?.checked_at ?? checkedAt,
      },
      others: others.slice(0, 5).map((winner) => ({
        value: general.election_date,
        source_url: general.source_url,
        quote: winnerQuote(winner),
        checked_at: checkedAt,
      })),
    };
    const parsed = ConflictRowSchema.safeParse(row);
    if (value === null || !parsed.success) {
      bump(counts, 'holder_conflict_refused');
      continue;
    }
    conflicts.push(parsed.data);
  }

  const hasPartyTableInputs =
    (input.officialPartyRows !== undefined && input.officialPartyRows.length > 0) ||
    (input.candidateFilings !== undefined && input.candidateFilings.length > 0) ||
    (input.derivedPartyRows !== undefined && input.derivedPartyRows.length > 0) ||
    input.results.length > 0 ||
    input.people.size > 0;
  if (hasPartyTableInputs) {
    const inferredState = (
      input.state ??
      offices[0]?.slug.slice(0, 2) ??
      input.officialPartyRows?.[0]?.state ??
      'US'
    ).toUpperCase();
    const allCurrentSourced = [...current.values()].flat();
    const verifiedPeople = verifiedPeopleFromSourced({
      offices,
      holders: allCurrentSourced,
      people: input.people,
    });
    // Filter results passed to buildOfficialPartyTable to obey DN-17 Rule 3 (certified winners
    // only; primaries only for sole nominees who won the certified general for that same office).
    const generalWinKeysByOfficeYear = new Map<string, Set<string>>();
    for (const r of input.results) {
      if (!r.certified) continue;
      if (r.kind !== 'general' && r.kind !== 'general_runoff' && r.kind !== 'special') continue;
      const key = `${r.office_key}|${r.election_date.slice(0, 4)}`;
      const set = generalWinKeysByOfficeYear.get(key) ?? new Set<string>();
      for (const c of r.candidates ?? []) {
        if (!c.winner) continue;
        const p = parseName(c.name, 'auto');
        for (const rk of nameKeyReadings(p)) {
          set.add(`${rk}|${p.suffix ?? ''}`);
        }
      }
      generalWinKeysByOfficeYear.set(key, set);
    }
    const eligiblePartyResults: BResult[] = [];
    for (const r of input.results) {
      if (!r.certified || r.candidates === null) continue;
      const isPrimary = r.kind === 'primary' || r.kind === 'primary_runoff';
      const winSet = isPrimary
        ? generalWinKeysByOfficeYear.get(`${r.office_key}|${r.election_date.slice(0, 4)}`)
        : null;
      const keptCandidates = r.candidates.filter((c) => {
        if (!c.winner) return false;
        if (!isPrimary) return true;
        if (winSet === undefined || winSet === null) return false;
        const p = parseName(c.name, 'auto');
        return nameKeyReadings(p).some((rk) => winSet.has(`${rk}|${p.suffix ?? ''}`));
      });
      if (keptCandidates.length > 0) {
        eligiblePartyResults.push({ ...r, candidates: keptCandidates });
      }
    }

    const builtTable = buildOfficialPartyTable({
      state: inferredState,
      today: input.today,
      offices,
      results: eligiblePartyResults,
      resultsCheckedAt: input.resultsCheckedAt,
      ...(input.candidateFilings !== undefined ? { filings: input.candidateFilings } : {}),
      ...(input.officialPartyRows !== undefined
        ? { officialPartyRows: input.officialPartyRows }
        : {}),
      verifiedPeople,
      ...(input.jurisdictionInfo !== undefined ? { jurisdictionInfo: input.jurisdictionInfo } : {}),
    });
    const partyTable =
      input.derivedPartyRows !== undefined && input.derivedPartyRows.length > 0
        ? [...builtTable, ...input.derivedPartyRows]
        : builtTable;

    if (partyTable.length > 0) {
      const officeBySlugMap = new Map(offices.map((o) => [o.slug, o]));
      const targets: PartyResolutionTarget[] = [];
      for (const office of offices) {
        if (!officeAllowsBallotParty(office.partisan)) continue;
        const sourced = current.get(office.slug) ?? [];
        if (sourced.length === 0) continue;
        const officeState = (input.state ?? office.slug.slice(0, 2)).toUpperCase();
        const jInfo = input.jurisdictionInfo?.get(office.jurisdiction_key);
        for (const holder of sourced) {
          if (holderIsAppointedWithoutVote(holder)) continue;
          const person = input.people.get(holder.person_key);
          if (person === undefined) continue;
          const alreadyFilled = partyFactsByPerson.get(person.source_key);
          // Respect prior same-person conflict hold or cross-filed lines.
          if (alreadyFilled === null || partyFusionLines.has(person.source_key)) continue;
          const currentParty =
            person.party ?? (alreadyFilled !== undefined ? String(alreadyFilled.value) : null);
          targets.push({
            personKey: person.source_key,
            officeKey: office.slug,
            state: officeState,
            county: jInfo?.county ?? null,
            place: jInfo?.place ?? null,
            office: office.title,
            officeTypeId: office.office_type_id,
            seat: holder.seat_label,
            fullName: person.name,
            firstName: person.first_name,
            middleName: person.middle_name,
            lastName: person.last_name,
            suffix: normalizeSuffix(person.suffix),
            currentParty,
            officePartisan: office.partisan,
          });
        }
      }
      // Also resolve missing party for newly derived winners (e.g. primary-to-general carry or
      // candidate filing party when an unopposed/unlabeled general omits the party column).
      for (const derivedHolder of officeholders.values()) {
        const derivedPerson = people.get(derivedHolder.person_key);
        if (derivedPerson === undefined || derivedPerson.party !== null) continue;
        const office = officeBySlugMap.get(derivedHolder.office_key);
        if (office === undefined || !officeAllowsBallotParty(office.partisan)) continue;
        const officeState = (input.state ?? office.slug.slice(0, 2)).toUpperCase();
        const jInfo = input.jurisdictionInfo?.get(office.jurisdiction_key);
        targets.push({
          personKey: derivedPerson.source_key,
          officeKey: office.slug,
          state: officeState,
          county: jInfo?.county ?? null,
          place: jInfo?.place ?? null,
          office: office.title,
          officeTypeId: office.office_type_id,
          seat: derivedHolder.seat_label,
          fullName: derivedPerson.name,
          firstName: derivedPerson.first_name,
          middleName: derivedPerson.middle_name,
          lastName: derivedPerson.last_name,
          suffix: normalizeSuffix(derivedPerson.suffix),
          currentParty: null,
          officePartisan: office.partisan,
        });
      }

      const holderSinceByPersonOffice = new Map<string, string | null>();
      const holderTermEndByPersonOffice = new Map<string, string | null>();
      const targetSuffixByPersonOffice = new Map<string, Suffix | null>();
      for (const t of targets) {
        targetSuffixByPersonOffice.set(`${t.personKey}|${t.officeKey}`, t.suffix ?? null);
      }
      for (const office of offices) {
        for (const holder of current.get(office.slug) ?? []) {
          holderSinceByPersonOffice.set(`${holder.person_key}|${office.slug}`, holder.since);
          holderTermEndByPersonOffice.set(`${holder.person_key}|${office.slug}`, holder.term_end);
        }
      }
      for (const derivedHolder of officeholders.values()) {
        holderSinceByPersonOffice.set(
          `${derivedHolder.person_key}|${derivedHolder.office_key}`,
          derivedHolder.since,
        );
        holderTermEndByPersonOffice.set(
          `${derivedHolder.person_key}|${derivedHolder.office_key}`,
          derivedHolder.term_end,
        );
      }

      const resolved = resolvePartiesForTargets(targets, partyTable);
      const ballotLinePartySuffixByOffice = new Map<string | null, Set<string>>();
      if (resolved.fills.some((fill) => fill.provenance.tier === 'ballot_line')) {
        for (const row of partyTable) {
          if (row.tier !== 'ballot_line') continue;
          let bucket = ballotLinePartySuffixByOffice.get(row.office_key);
          if (bucket === undefined) {
            bucket = new Set<string>();
            ballotLinePartySuffixByOffice.set(row.office_key, bucket);
          }
          bucket.add(`${row.party}|${parseName(row.full_name, 'auto').suffix ?? ''}`);
        }
      }
      for (const fill of resolved.fills) {
        // Rule 7: Never propagate a ballot line from another office onto a different office.
        if (fill.crossSeatPropagated && fill.provenance.tier === 'ballot_line') {
          continue;
        }
        // Rule 5 / Case 11: Strict suffix equality on ballot_line matches (refuse one-sided suffix).
        if (fill.provenance.tier === 'ballot_line') {
          const targetSuffix =
            targetSuffixByPersonOffice.get(`${fill.personKey}|${fill.officeKey}`) ?? null;
          const partySuffixKey = `${fill.party}|${targetSuffix ?? ''}`;
          const hasExactSuffixRow =
            ballotLinePartySuffixByOffice.get(fill.officeKey)?.has(partySuffixKey) === true ||
            ballotLinePartySuffixByOffice.get(null)?.has(partySuffixKey) === true;
          if (!hasExactSuffixRow) continue;
        }
        // Rule 2: Verify ballot_line vote day began this holder's current term (or seated re-election).
        if (fill.provenance.tier === 'ballot_line' && fill.provenance.observed_on !== null) {
          const since =
            holderSinceByPersonOffice.get(`${fill.personKey}|${fill.officeKey}`) ?? null;
          const termEnd =
            holderTermEndByPersonOffice.get(`${fill.personKey}|${fill.officeKey}`) ?? null;
          const officeForFill = officeBySlugMap.get(fill.officeKey);
          const regularDates =
            officeForFill?.seats === 1
              ? (regularElectionDatesByOffice.get(fill.officeKey) ?? [])
              : [];
          if (
            !voteBeganHolderTerm(fill.officeKey, fill.provenance.observed_on, since, regularDates, {
              holderTermEnd: termEnd,
            })
          ) {
            continue;
          }
        }
        const derivedPerson = people.get(fill.personKey);
        if (derivedPerson !== undefined && derivedPerson.party === null) {
          people.set(fill.personKey, {
            ...derivedPerson,
            party: fill.party,
            field_meta: { ...derivedPerson.field_meta, party: fill.proof },
          });
          bump(counts, 'official_party_table_filled');
          bump(counts, `party_filled_${fill.provenance.tier}`);
        } else {
          recordPartyFact(
            fill.personKey,
            fill.party,
            fill.proof,
            null,
            'official_party_table_filled',
          );
          bump(counts, `party_filled_${fill.provenance.tier}`);
        }
        if (fill.crossSeatPropagated) {
          bump(counts, 'party_cross_seat_propagated');
        }
      }
      for (const conflict of resolved.conflicts) {
        partyFactsByPerson.set(conflict.personKey, null);
        partyFusionLines.delete(conflict.personKey);
        partyDisagreements.push({
          personKey: conflict.personKey,
          officeKey: conflict.officeKey,
          parties: conflict.conflictingParties,
          sources: [...new Set(conflict.rows.map((r) => r.source_url))].sort(),
        });
      }
      if (resolved.counts.conflict_held > 0) {
        bump(counts, 'party_conflict_held', resolved.counts.conflict_held);
      }
    }
  }

  // DN-27: Evaluate vote outcome and current holder status per elected office + report summary.
  const currentHoldersByOfficeForStatus = new Map<string, BOfficeholder[]>();
  for (const [officeSlug, sourcedList] of current) {
    const active = sourcedList.filter((h) => !replacedSourcedKeys.has(h.source_key));
    if (active.length > 0) currentHoldersByOfficeForStatus.set(officeSlug, [...active]);
  }
  for (const derived of officeholders.values()) {
    const list = currentHoldersByOfficeForStatus.get(derived.office_key) ?? [];
    list.push(derived);
    currentHoldersByOfficeForStatus.set(derived.office_key, list);
  }
  const vacancySources = new Map<string, ExplicitVacancyEvidence>(
    input.vacancySourcesByOffice ?? [],
  );
  for (const [officeSlug, directive] of input.emptySeatByOffice ?? []) {
    if (!vacancySources.has(officeSlug) && directive.source_url !== null) {
      vacancySources.set(officeSlug, {
        sourceUrl: directive.source_url,
        quote: `Explicitly stated vacant (${directive.source})`,
        since: directive.effective_on,
      });
    }
  }
  const seatStatus = evaluateElectedSeatsStatus({
    ...(input.state !== undefined ? { state: input.state } : {}),
    today: input.today,
    offices,
    resultsByOffice: byOffice,
    electionsByOffice,
    currentHoldersByOffice: currentHoldersByOfficeForStatus,
    ...(input.noCandidateProofByOffice !== undefined
      ? { noCandidateProofByOffice: input.noCandidateProofByOffice }
      : {}),
    ...(input.appointmentsByOffice !== undefined
      ? { appointmentsByOffice: input.appointmentsByOffice }
      : {}),
    ...(vacancySources.size > 0 ? { vacancySourcesByOffice: vacancySources } : {}),
  });

  return {
    people: [...people.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    aliases: [...aliases.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    officeholders: [...officeholders.values()].sort((a, b) =>
      byteOrder(a.source_key, b.source_key),
    ),
    elects: [...elects.values()].sort((a, b) =>
      byteOrder(
        `${a.office_key}|${a.person_key}|${a.result_key}`,
        `${b.office_key}|${b.person_key}|${b.result_key}`,
      ),
    ),
    resultStarts: [...resultStarts.values()].sort((a, b) => byteOrder(a.result_key, b.result_key)),
    partyFacts: [...partyFactsByPerson.values()]
      .filter((fact): fact is DerivedFact => fact !== null)
      .sort((a, b) => byteOrder(a.key, b.key)),
    termEndFacts: [...termEndFactsByHolder.values()]
      .filter((fact): fact is DerivedFact => fact !== null)
      .sort((a, b) => byteOrder(a.key, b.key)),
    termEndedFacts: [...termEndedFactsByHolder.values()].sort((a, b) => byteOrder(a.key, b.key)),
    untilFacts: promoted.untilFacts,
    promotedVacancies: promoted.promotedVacancies,
    promotedReview: promoted.reviewItems,
    unresolvedPartialBoards: [...unresolvedPartialBoards].sort((a, b) =>
      byteOrder(a.officeKey, b.officeKey),
    ),
    expiredUnknownHolderOffices: [...expiredUnknownHolderOffices].sort((a, b) =>
      byteOrder(a.officeKey, b.officeKey),
    ),
    partyFusionLines,
    partyDisagreements,
    seatOutcomes: seatStatus.seatOutcomes,
    seatStatusSummary: seatStatus.summary,
    conflicts,
    replacedSourcedKeys,
    counts,
  };
}

export type VanishedHolderVerification = {
  readonly officeKey: string;
  readonly personKey: string;
  readonly status: 'unconfirmed';
  readonly unconfirmedSince: string;
  readonly lastSeenOn: string;
};

export type VanishedQuestionResolutionReason = 'replacement_named' | 'stated_vacant' | 'term_ended';

export type ResolvedVanishedQuestion = {
  readonly officeKey: string;
  readonly personKey: string;
  readonly reason: VanishedQuestionResolutionReason;
};

/**
 * Applies vanished-name questions to sitting officeholders:
 * - Never drops a sitting officeholder solely because their name vanished from a board page.
 *   Their row stays visible with its `lastSeenOn` date recorded in `verificationByHolder`.
 * - Resolves (clears) an open question only when a source names a replacement for the seat,
 *   explicitly states the seat is vacant, or the holder's printed `term_end < today`.
 * - Returns `unconfirmedOffices` (`office_key -> earliest unconfirmedSince`) so the collection
 *   ledger puts those seats first in the work list.
 */
export function applyVanishedNameQuestions<
  T extends Pick<BOfficeholder, 'office_key' | 'person_key' | 'term_end' | 'until'>,
>(input: {
  readonly holders: readonly T[];
  readonly questions: readonly {
    readonly officeKey: string;
    readonly personKey: string;
    readonly unconfirmedSince: string;
    readonly lastSeenOn: string;
  }[];
  readonly today: string;
  readonly replacedHolderKeys?: ReadonlySet<string>;
  readonly vacantOffices?: ReadonlySet<string>;
}): {
  readonly holders: readonly T[];
  readonly verificationByHolder: ReadonlyMap<string, VanishedHolderVerification>;
  readonly unconfirmedOffices: ReadonlyMap<string, string>;
  readonly resolvedQuestions: readonly ResolvedVanishedQuestion[];
} {
  const holderByKey = new Map<string, T>();
  for (const row of input.holders) {
    if (row.until !== null) continue;
    holderByKey.set(`${row.office_key}|${row.person_key}`, row);
  }

  const verificationByHolder = new Map<string, VanishedHolderVerification>();
  const unconfirmedOffices = new Map<string, string>();
  const resolvedQuestions: ResolvedVanishedQuestion[] = [];

  for (const q of input.questions) {
    const key = `${q.officeKey}|${q.personKey}`;
    const holder = holderByKey.get(key);
    if (input.replacedHolderKeys?.has(key) === true) {
      resolvedQuestions.push({
        officeKey: q.officeKey,
        personKey: q.personKey,
        reason: 'replacement_named',
      });
      continue;
    }
    if (input.vacantOffices?.has(q.officeKey) === true) {
      resolvedQuestions.push({
        officeKey: q.officeKey,
        personKey: q.personKey,
        reason: 'stated_vacant',
      });
      continue;
    }
    if (holder === undefined || (holder.term_end !== null && holder.term_end < input.today)) {
      resolvedQuestions.push({
        officeKey: q.officeKey,
        personKey: q.personKey,
        reason: 'term_ended',
      });
      continue;
    }
    verificationByHolder.set(key, {
      officeKey: q.officeKey,
      personKey: q.personKey,
      status: 'unconfirmed',
      unconfirmedSince: q.unconfirmedSince,
      lastSeenOn: q.lastSeenOn,
    });
    const prior = unconfirmedOffices.get(q.officeKey);
    if (prior === undefined || q.unconfirmedSince < prior) {
      unconfirmedOffices.set(q.officeKey, q.unconfirmedSince);
    }
  }

  return {
    holders: [...input.holders],
    verificationByHolder,
    unconfirmedOffices,
    resolvedQuestions,
  };
}
