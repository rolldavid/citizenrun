// Pennsylvania county election-board write-in acceptance/declination status gate.
// Requires an independent acceptance-status join before connecting certified write-in awards
// (such as Dauphin County precinct election officers) to serving officeholders.
//
// Enforced invariants:
// 1. Explicitly separates `accepted`, `declined`, `unmarked_ballot_winner`, `no_winner`,
//    `duplicate_role_conflict_hold`, and `missing_status_hold`.
// 2. Declined write-in awards are preserved historically and NEVER seated as current holders.
// 3. Acceptance alone NEVER clears a `duplicate_role_conflict_hold`.
// 4. Neither `declined` nor `no_winner` establishes a current vacancy; both schedule a
//    subsequent appointment or qualification lookup instead.
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import { normalizeWinnerKey, suspiciousWinnerReason } from './winner-guard.ts';

export const PaBoardRoleSchema = z.enum([
  'judge',
  'majority_inspector',
  'minority_inspector',
  'inspector',
  'constable',
  'high_constable',
]);
export type PaBoardRole = z.infer<typeof PaBoardRoleSchema>;

export const PaAcceptanceStatusSchema = z.enum([
  'accepted',
  'declined',
  'unmarked_ballot_winner',
  'no_winner',
  'unknown',
]);
export type PaAcceptanceStatus = z.infer<typeof PaAcceptanceStatusSchema>;

export const PaWriteInGateCategorySchema = z.enum([
  'accepted',
  'declined',
  'unmarked_ballot_winner',
  'no_winner',
  'duplicate_role_conflict_hold',
  'missing_status_hold',
]);
export type PaWriteInGateCategory = z.infer<typeof PaWriteInGateCategorySchema>;

export const PaWriteInNextActionSchema = z.enum([
  'eligible_for_serving_holder',
  'reconcile_with_base_ballot_canvass',
  'lookup_subsequent_appointment_or_qualification',
  'hold_for_manual_conflict_resolution',
  'obtain_independent_acceptance_status',
]);
export type PaWriteInNextAction = z.infer<typeof PaWriteInNextActionSchema>;

export const PaSeatingAuthoritySchema = z.enum([
  'write_in_acceptance',
  'base_ballot_canvass',
  'none',
]);
export type PaSeatingAuthority = z.infer<typeof PaSeatingAuthoritySchema>;

const NO_WINNER_TEXT_RE =
  /^(?:no\s+winner|no\s+candidate(?:s)?|none|no\s+one|insufficient(?:\s+votes|\s+threshold)?|no\s+qualified\s+write[- ]?in|n\/a|-+)$/iu;

const DUPLICATE_CONFLICT_REASONS: ReadonlySet<string> = new Set([
  'multiple_awards_same_precinct',
  'other_ballot_role',
  'duplicate_role_conflict',
  'same_label_elsewhere',
]);

function collapseSpaces(raw: string): string {
  return raw.trim().replace(/\s+/gu, ' ');
}

/** Normalizes a person name to lowercase alpha-only for cross-row duplicate detection. */
export function foldPaPersonName(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z]/gu, '');
}

/** Maps a Pennsylvania election-board or constable role caption (including print typos) to a canonical role. */
export function normalizePaBoardRole(raw: string): PaBoardRole | null {
  const cleaned = collapseSpaces(raw).toLowerCase();
  if (/\bdeputy\b/u.test(cleaned)) return null;
  if (/^high[\s_]+constable\b/u.test(cleaned)) return 'high_constable';
  if (/^constable\b/u.test(cleaned)) return 'constable';
  if (/^judge\b/u.test(cleaned)) return 'judge';
  if (/^majority[\s_]+in(?:spect|sepct)or\b/u.test(cleaned)) return 'majority_inspector';
  if (/^minority[\s_]+in(?:spect|sepct)or\b/u.test(cleaned)) return 'minority_inspector';
  if (/^in(?:spect|sepct)or\b/u.test(cleaned)) return 'inspector';
  return null;
}

/**
 * Normalizes a Dauphin County precinct caption: strips ordinal suffixes (`1ST` -> `1`),
 * removes redundant municipality class tokens, and collapses separators without merging
 * distinct ward or precinct numbers.
 */
export function normalizeDauphinPrecinct(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/(\d)(?:ST|ND|RD|TH)\b/gu, '$1')
    .replace(/\b(?:BOROUGH|TOWNSHIP|PRECINCT|WARD|TWP\.?|BORO\.?)\b/gu, ' ')
    .replace(/[ -]+/gu, ' ')
    .trim();
}

/** Normalizes a printed status cell from an independent county acceptance/declination table. */
export function classifyRawAcceptanceStatus(rawStatus: string): PaAcceptanceStatus {
  const cleaned = collapseSpaces(rawStatus).toLowerCase();
  if (cleaned === '') return 'unknown';
  if (cleaned === 'accepted' || cleaned.startsWith('accepted (')) return 'accepted';
  if (cleaned === 'declined' || cleaned.startsWith('declined (')) return 'declined';
  if (
    cleaned === 'unmarked_ballot_winner' ||
    cleaned.includes('no mark') ||
    cleaned.includes('on the ballot')
  ) {
    return 'unmarked_ballot_winner';
  }
  if (cleaned === 'no_winner' || NO_WINNER_TEXT_RE.test(cleaned)) return 'no_winner';
  return 'unknown';
}

export type PaAcceptanceStatusRow = {
  readonly county: string;
  readonly role: PaBoardRole;
  readonly precinctRaw: string;
  readonly precinctKey: string;
  readonly rawStatus: string;
  readonly acceptanceStatus: PaAcceptanceStatus;
  readonly page: number | null;
  readonly line: number | null;
};

function parseOptionalPositiveInt(raw: string | undefined): number | null {
  const trimmed = (raw ?? '').trim();
  if (!/^\d+$/u.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Parses an independent county precinct-officer acceptance/declination status CSV
 * (`county,office,precinct_as_printed,status,page,line`).
 */
export function parsePaAcceptanceStatusCsv(csvText: string): readonly PaAcceptanceStatusRow[] {
  const records = parseCsv(csvText, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as readonly Record<string, string>[];

  const out: PaAcceptanceStatusRow[] = [];
  for (const row of records) {
    const county = collapseSpaces(row['county'] ?? '');
    const role = normalizePaBoardRole(row['office'] ?? row['role'] ?? '');
    const precinctRaw = collapseSpaces(row['precinct_as_printed'] ?? row['precinct'] ?? '');
    const rawStatus = collapseSpaces(row['status'] ?? '');
    if (county === '' || role === null || precinctRaw === '') continue;

    out.push({
      county,
      role,
      precinctRaw,
      precinctKey: normalizeDauphinPrecinct(precinctRaw),
      rawStatus,
      acceptanceStatus: classifyRawAcceptanceStatus(rawStatus),
      page: parseOptionalPositiveInt(row['page']),
      line: parseOptionalPositiveInt(row['line']),
    });
  }
  return out;
}

export type PaWriteInAwardInput = {
  readonly awardId?: string;
  readonly county: string;
  readonly precinctRaw: string;
  readonly precinctKey?: string;
  readonly role: string;
  readonly winnerName: string | null;
  readonly status?:
    | 'certified_writein_winner'
    | 'prior_on_ballot'
    | 'no_winner'
    | 'hold_conflict'
    | 'off_ballot_label';
  readonly conflictReasons?: readonly string[];
  readonly page?: number | null;
  readonly line?: number | null;
  readonly electionDate?: string | null;
  readonly sourceUrl?: string | null;
};

export type PaWriteInAcceptanceDecision = {
  readonly awardId: string;
  readonly county: string;
  readonly precinctRaw: string;
  readonly precinctKey: string;
  readonly role: PaBoardRole;
  readonly winnerName: string | null;
  readonly category: PaWriteInGateCategory;
  readonly rawAcceptanceStatus: PaAcceptanceStatus | null;
  readonly matchedStatusRow: boolean;
  /** True ONLY when an unconflicted write-in winner has verified acceptance and a valid name. */
  readonly canSeatAsServingHolder: boolean;
  readonly seatingAuthority: PaSeatingAuthority;
  /** Declined and historical write-in awards are preserved in election history even when unseated. */
  readonly preserveHistoricalAward: boolean;
  /** Always false for declined, no_winner, and held rows; never infers a current vacancy. */
  readonly establishesCurrentVacancy: false;
  /** Always false when a duplicate-role conflict is present, even if acceptance is recorded. */
  readonly acceptanceClearedConflict: boolean;
  readonly conflictReasons: readonly string[];
  readonly nextAction: PaWriteInNextAction;
  readonly electionDate: string | null;
  readonly sourceUrl: string | null;
  readonly detail: string;
};

export type PaWriteInAcceptanceJoinSummary = {
  readonly totalAwards: number;
  readonly byCategory: Readonly<Record<PaWriteInGateCategory, number>>;
  readonly servableWriteInCount: number;
  readonly historicalDeclinedCount: number;
  readonly acceptedWithConflictHoldCount: number;
  readonly appointmentLookupCount: number;
  readonly vacancyClaimsEmitted: 0;
};

export type PaWriteInAcceptanceJoinResult = {
  readonly decisions: readonly PaWriteInAcceptanceDecision[];
  readonly summary: PaWriteInAcceptanceJoinSummary;
};

function isValidPersonLabel(name: string | null): boolean {
  if (name === null) return false;
  const cleaned = collapseSpaces(name);
  if (cleaned === '' || NO_WINNER_TEXT_RE.test(cleaned)) return false;
  if (/[@/\\]|^\s*write[- ]?in\s*$/iu.test(cleaned)) return false;
  if (suspiciousWinnerReason(cleaned) !== null) return false;
  return cleaned.split(' ').length >= 2;
}

function statusKeyOf(county: string, precinctKey: string, role: PaBoardRole): string {
  return `${county.trim().toLowerCase()}|${precinctKey}|${role}`;
}

function findMatchingStatusRow(
  candidates: readonly PaAcceptanceStatusRow[],
  awardPage: number | null,
  awardLine: number | null,
  allowPlusOneLineOffset: boolean,
): PaAcceptanceStatusRow | null {
  if (candidates.length === 0) return null;
  if (awardPage !== null && awardLine !== null) {
    const exact = candidates.find((row) => row.page === awardPage && row.line === awardLine);
    if (exact !== undefined) return exact;
    if (allowPlusOneLineOffset) {
      const plusOne = candidates.find(
        (row) => row.page === awardPage && row.line === awardLine + 1,
      );
      if (plusOne !== undefined) return plusOne;
    }
  }
  if (awardPage !== null) {
    const pageMatches = candidates.filter((row) => row.page === awardPage);
    if (pageMatches.length === 1) return pageMatches[0] ?? null;
  }
  if (candidates.length === 1) {
    return candidates[0] ?? null;
  }
  return null;
}

/**
 * Joins certified county election-board write-in awards against an independent acceptance/declination
 * status table and enforces all seating, historical preservation, duplicate-role conflict hold,
 * and non-vacancy invariants.
 */
export function joinPaWriteInAcceptanceStatus(input: {
  readonly awards: readonly PaWriteInAwardInput[];
  readonly statusRows: readonly PaAcceptanceStatusRow[];
  /**
   * Optional line-offset tolerance (`status.line === award.line + 1`) when joining two exports
   * from the same PDF layout with a shifted header line. Defaults to `false`.
   */
  readonly allowPlusOneLineOffset?: boolean;
}): PaWriteInAcceptanceJoinResult {
  const allowOffset = input.allowPlusOneLineOffset ?? false;

  const statusByKey = new Map<string, PaAcceptanceStatusRow[]>();
  for (const row of input.statusRows) {
    const key = statusKeyOf(row.county, row.precinctKey, row.role);
    const list = statusByKey.get(key);
    if (list === undefined) statusByKey.set(key, [row]);
    else list.push(row);
  }

  // Normalize all awards first so we can detect duplicate-role conflicts within the batch itself.
  type NormalizedAward = {
    readonly awardId: string;
    readonly county: string;
    readonly precinctRaw: string;
    readonly precinctKey: string;
    readonly role: PaBoardRole;
    readonly winnerName: string | null;
    readonly status: PaWriteInAwardInput['status'];
    readonly conflictReasons: readonly string[];
    readonly page: number | null;
    readonly line: number | null;
    readonly electionDate: string | null;
    readonly sourceUrl: string | null;
  };

  const normalizedAwards: NormalizedAward[] = [];
  const rolesByPrecinctPerson = new Map<string, Set<PaBoardRole>>();
  const awardsCountByPrecinctPerson = new Map<string, number>();

  for (let i = 0; i < input.awards.length; i += 1) {
    const raw = input.awards[i];
    if (raw === undefined) continue;
    const role = normalizePaBoardRole(raw.role);
    if (role === null) continue;
    const county = collapseSpaces(raw.county);
    const precinctRaw = collapseSpaces(raw.precinctRaw);
    const precinctKey =
      raw.precinctKey !== undefined && raw.precinctKey.trim() !== ''
        ? raw.precinctKey.trim().toUpperCase()
        : normalizeDauphinPrecinct(precinctRaw);
    const winnerName =
      raw.winnerName !== null && collapseSpaces(raw.winnerName) !== ''
        ? collapseSpaces(raw.winnerName)
        : null;

    const entry: NormalizedAward = {
      awardId: raw.awardId ?? `${county.toLowerCase()}-${String(i + 1)}`,
      county,
      precinctRaw,
      precinctKey,
      role,
      winnerName,
      status: raw.status,
      conflictReasons: [...(raw.conflictReasons ?? [])],
      page: raw.page ?? null,
      line: raw.line ?? null,
      electionDate: raw.electionDate ?? null,
      sourceUrl: raw.sourceUrl ?? null,
    };
    normalizedAwards.push(entry);

    if (winnerName !== null && !NO_WINNER_TEXT_RE.test(winnerName)) {
      const personKey = `${county.toLowerCase()}|${precinctKey}|${foldPaPersonName(winnerName)}`;
      const roles = rolesByPrecinctPerson.get(personKey) ?? new Set<PaBoardRole>();
      roles.add(role);
      rolesByPrecinctPerson.set(personKey, roles);
      awardsCountByPrecinctPerson.set(
        personKey,
        (awardsCountByPrecinctPerson.get(personKey) ?? 0) + 1,
      );
    }
  }

  const counts: Record<PaWriteInGateCategory, number> = {
    accepted: 0,
    declined: 0,
    unmarked_ballot_winner: 0,
    no_winner: 0,
    duplicate_role_conflict_hold: 0,
    missing_status_hold: 0,
  };
  let servableWriteInCount = 0;
  let historicalDeclinedCount = 0;
  let acceptedWithConflictHoldCount = 0;
  let appointmentLookupCount = 0;

  const decisions: PaWriteInAcceptanceDecision[] = [];

  for (const award of normalizedAwards) {
    const conflicts = new Set<string>(award.conflictReasons);
    if (award.winnerName !== null && !NO_WINNER_TEXT_RE.test(award.winnerName)) {
      const personKey = `${award.county.toLowerCase()}|${award.precinctKey}|${foldPaPersonName(award.winnerName)}`;
      const distinctRoles = rolesByPrecinctPerson.get(personKey)?.size ?? 0;
      const occurrences = awardsCountByPrecinctPerson.get(personKey) ?? 0;
      if (distinctRoles > 1 || occurrences > 1) {
        conflicts.add('multiple_awards_same_precinct');
      }
    }

    const hasDuplicateRoleConflict =
      award.status === 'hold_conflict' ||
      [...conflicts].some((reason) => DUPLICATE_CONFLICT_REASONS.has(reason));

    const candidates =
      statusByKey.get(statusKeyOf(award.county, award.precinctKey, award.role)) ?? [];
    const statusRow = findMatchingStatusRow(candidates, award.page, award.line, allowOffset);
    const rawAcceptanceStatus = statusRow?.acceptanceStatus ?? null;
    const matchedStatusRow = statusRow !== null;

    // Rule 1: Duplicate-role conflict holds NEVER clear via acceptance alone.
    if (hasDuplicateRoleConflict) {
      if (rawAcceptanceStatus === 'accepted') {
        acceptedWithConflictHoldCount += 1;
      }
      counts.duplicate_role_conflict_hold += 1;
      decisions.push({
        awardId: award.awardId,
        county: award.county,
        precinctRaw: award.precinctRaw,
        precinctKey: award.precinctKey,
        role: award.role,
        winnerName: award.winnerName,
        category: 'duplicate_role_conflict_hold',
        rawAcceptanceStatus,
        matchedStatusRow,
        canSeatAsServingHolder: false,
        seatingAuthority: 'none',
        preserveHistoricalAward: award.winnerName !== null,
        establishesCurrentVacancy: false,
        acceptanceClearedConflict: false,
        conflictReasons: [...conflicts].sort(),
        nextAction: 'hold_for_manual_conflict_resolution',
        electionDate: award.electionDate,
        sourceUrl: award.sourceUrl,
        detail:
          rawAcceptanceStatus === 'accepted'
            ? 'duplicate-role conflict hold retained; acceptance status alone cannot clear a conflict'
            : 'duplicate-role conflict hold retained pending manual review',
      });
      continue;
    }

    // Rule 2: Explicit no-winner rows never establish a current vacancy; schedule appointment lookup.
    const isAwardNoWinner =
      award.status === 'no_winner' ||
      award.winnerName === null ||
      NO_WINNER_TEXT_RE.test(award.winnerName);
    if (rawAcceptanceStatus === 'no_winner' || (isAwardNoWinner && !matchedStatusRow)) {
      counts.no_winner += 1;
      appointmentLookupCount += 1;
      decisions.push({
        awardId: award.awardId,
        county: award.county,
        precinctRaw: award.precinctRaw,
        precinctKey: award.precinctKey,
        role: award.role,
        winnerName: null,
        category: 'no_winner',
        rawAcceptanceStatus,
        matchedStatusRow,
        canSeatAsServingHolder: false,
        seatingAuthority: 'none',
        preserveHistoricalAward: false,
        establishesCurrentVacancy: false,
        acceptanceClearedConflict: false,
        conflictReasons: [...conflicts].sort(),
        nextAction: 'lookup_subsequent_appointment_or_qualification',
        electionDate: award.electionDate,
        sourceUrl: award.sourceUrl,
        detail:
          'no election winner; does not establish a current vacancy and schedules subsequent appointment/qualification lookup',
      });
      continue;
    }

    // Rule 3: Independent status join is required before connecting any award to serving holders.
    if (!matchedStatusRow || rawAcceptanceStatus === null || rawAcceptanceStatus === 'unknown') {
      counts.missing_status_hold += 1;
      decisions.push({
        awardId: award.awardId,
        county: award.county,
        precinctRaw: award.precinctRaw,
        precinctKey: award.precinctKey,
        role: award.role,
        winnerName: award.winnerName,
        category: 'missing_status_hold',
        rawAcceptanceStatus,
        matchedStatusRow,
        canSeatAsServingHolder: false,
        seatingAuthority: 'none',
        preserveHistoricalAward: award.winnerName !== null,
        establishesCurrentVacancy: false,
        acceptanceClearedConflict: false,
        conflictReasons: [...conflicts].sort(),
        nextAction: 'obtain_independent_acceptance_status',
        electionDate: award.electionDate,
        sourceUrl: award.sourceUrl,
        detail: 'missing or unrecognized independent acceptance status; held from serving holders',
      });
      continue;
    }

    // Rule 4: Declined write-in awards stay preserved historically, NEVER seat as current holders,
    // and NEVER establish a current vacancy (schedule appointment/qualification lookup instead).
    if (rawAcceptanceStatus === 'declined') {
      counts.declined += 1;
      historicalDeclinedCount += 1;
      appointmentLookupCount += 1;
      decisions.push({
        awardId: award.awardId,
        county: award.county,
        precinctRaw: award.precinctRaw,
        precinctKey: award.precinctKey,
        role: award.role,
        winnerName: award.winnerName,
        category: 'declined',
        rawAcceptanceStatus,
        matchedStatusRow: true,
        canSeatAsServingHolder: false,
        seatingAuthority: 'none',
        preserveHistoricalAward: true,
        establishesCurrentVacancy: false,
        acceptanceClearedConflict: false,
        conflictReasons: [...conflicts].sort(),
        nextAction: 'lookup_subsequent_appointment_or_qualification',
        electionDate: award.electionDate,
        sourceUrl: award.sourceUrl,
        detail:
          'write-in award declined; preserved historically, withheld from serving holders, and routed to subsequent appointment/qualification lookup without marking a vacancy',
      });
      continue;
    }

    // Rule 5: Unmarked ballot winners belong to the base ballot canvass, kept distinct from
    // write-in acceptance seating.
    if (rawAcceptanceStatus === 'unmarked_ballot_winner') {
      counts.unmarked_ballot_winner += 1;
      decisions.push({
        awardId: award.awardId,
        county: award.county,
        precinctRaw: award.precinctRaw,
        precinctKey: award.precinctKey,
        role: award.role,
        winnerName: award.winnerName,
        category: 'unmarked_ballot_winner',
        rawAcceptanceStatus,
        matchedStatusRow: true,
        canSeatAsServingHolder: false,
        seatingAuthority: 'base_ballot_canvass',
        preserveHistoricalAward: true,
        establishesCurrentVacancy: false,
        acceptanceClearedConflict: false,
        conflictReasons: [...conflicts].sort(),
        nextAction: 'reconcile_with_base_ballot_canvass',
        electionDate: award.electionDate,
        sourceUrl: award.sourceUrl,
        detail:
          'winner appeared on the ballot (unmarked); kept distinct from write-in acceptance and reconciled through base ballot canvass',
      });
      continue;
    }

    // Rule 6: Accepted write-in winner with valid person name and zero conflicts.
    if (!isValidPersonLabel(award.winnerName)) {
      conflicts.add('invalid_winner_name');
      counts.duplicate_role_conflict_hold += 1;
      decisions.push({
        awardId: award.awardId,
        county: award.county,
        precinctRaw: award.precinctRaw,
        precinctKey: award.precinctKey,
        role: award.role,
        winnerName: award.winnerName,
        category: 'duplicate_role_conflict_hold',
        rawAcceptanceStatus,
        matchedStatusRow: true,
        canSeatAsServingHolder: false,
        seatingAuthority: 'none',
        preserveHistoricalAward: false,
        establishesCurrentVacancy: false,
        acceptanceClearedConflict: false,
        conflictReasons: [...conflicts].sort(),
        nextAction: 'hold_for_manual_conflict_resolution',
        electionDate: award.electionDate,
        sourceUrl: award.sourceUrl,
        detail: 'accepted status matched but winner label failed name sanity check',
      });
      continue;
    }

    counts.accepted += 1;
    servableWriteInCount += 1;
    decisions.push({
      awardId: award.awardId,
      county: award.county,
      precinctRaw: award.precinctRaw,
      precinctKey: award.precinctKey,
      role: award.role,
      winnerName: award.winnerName,
      category: 'accepted',
      rawAcceptanceStatus: 'accepted',
      matchedStatusRow: true,
      canSeatAsServingHolder: true,
      seatingAuthority: 'write_in_acceptance',
      preserveHistoricalAward: true,
      establishesCurrentVacancy: false,
      acceptanceClearedConflict: false,
      conflictReasons: [],
      nextAction: 'eligible_for_serving_holder',
      electionDate: award.electionDate,
      sourceUrl: award.sourceUrl,
      detail: 'independent acceptance verified with zero role conflicts; eligible to seat',
    });
  }

  return {
    decisions,
    summary: {
      totalAwards: decisions.length,
      byCategory: counts,
      servableWriteInCount,
      historicalDeclinedCount,
      acceptedWithConflictHoldCount,
      appointmentLookupCount,
      vacancyClaimsEmitted: 0,
    },
  };
}

/** Returns ONLY accepted, conflict-free write-in decisions eligible to connect to serving holders. */
export function filterServablePaWriteInAwards(
  result: PaWriteInAcceptanceJoinResult,
): readonly PaWriteInAcceptanceDecision[] {
  return result.decisions.filter(
    (decision) =>
      decision.category === 'accepted' &&
      decision.canSeatAsServingHolder &&
      decision.seatingAuthority === 'write_in_acceptance' &&
      decision.winnerName !== null &&
      normalizeWinnerKey(decision.winnerName) !== '',
  );
}

/** Returns declined write-in awards preserved for election history (never seated as current holders). */
export function historicalDeclinedPaWriteInAwards(
  result: PaWriteInAcceptanceJoinResult,
): readonly PaWriteInAcceptanceDecision[] {
  return result.decisions.filter(
    (decision) =>
      decision.category === 'declined' &&
      decision.preserveHistoricalAward &&
      !decision.canSeatAsServingHolder,
  );
}

/** Returns declined and no-winner rows routed to subsequent appointment/qualification lookup. */
export function appointmentLookupQueueFromPaWriteIns(
  result: PaWriteInAcceptanceJoinResult,
): readonly PaWriteInAcceptanceDecision[] {
  return result.decisions.filter(
    (decision) =>
      decision.nextAction === 'lookup_subsequent_appointment_or_qualification' &&
      !decision.establishesCurrentVacancy,
  );
}
