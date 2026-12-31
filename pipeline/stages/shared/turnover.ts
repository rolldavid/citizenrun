// Statutory term-turnover freshness and undated-page hold rules.
//
// Evaluates whether a roster or body-page claim remains current across a seat's
// statutory term start date using the page's printed date or last observed text
// change rather than the date the page was re-fetched.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { dataDir } from '../../lib/paths.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';

export const STATUTORY_HOLDOVER_RULES_FILE = 'statutory-holdover-rules.yaml';

const StatutoryHoldoverRuleEntrySchema = z.strictObject({
  mode: z.enum(['hold_until_successor', 'no_holdover']),
  citation: z.string().min(1).max(300),
  source_url: SafeUrlSchema.optional(),
});

export const StatutoryHoldoverRulesFileSchema = z.strictObject({
  states: z.record(
    StateCodeSchema,
    z.record(z.string().min(1).max(80), StatutoryHoldoverRuleEntrySchema),
  ),
});
export type StatutoryHoldoverRulesFile = z.infer<typeof StatutoryHoldoverRulesFileSchema>;

let cachedHoldoverRules: StatutoryHoldoverRulesFile | null = null;

/** Loads and caches `data/statutory-holdover-rules.yaml` synchronously with strict schema validation. */
export function loadStatutoryHoldoverRulesSync(): StatutoryHoldoverRulesFile {
  if (cachedHoldoverRules === null) {
    const filePath = join(dataDir(), STATUTORY_HOLDOVER_RULES_FILE);
    cachedHoldoverRules = parseYamlWith(
      readFileSync(filePath, 'utf8'),
      STATUTORY_HOLDOVER_RULES_FILE,
      StatutoryHoldoverRulesFileSchema,
    );
  }
  return cachedHoldoverRules;
}

/** Default grace window (days) to retain an unconfirmed incumbent after term turnover. */
export const UNCONFIRMED_HOLDOVER_DAYS = 90;

/**
 * Days past a statutory term start date (`claimFrom`) within which a printed `term_end` still
 * represents the end of the outgoing term (for example, a site printing `2027-01-04` or
 * `2027-01-31` when the new term begins `2027-01-01`). Multi-year future `term_end` values
 * beyond this window stay protected.
 */
export const OUTGOING_TERM_END_GRACE_DAYS = 31;

/**
 * Indiana local and county office types covered by statutory and constitutional holdover
 * until a successor is elected and qualified (Ind. Const. art. 15, § 3; IC 3-13-9-5.6).
 * Excludes General Assembly members (explicitly excluded by art. 15, § 3), federal offices,
 * party committee offices, and township offices (under IC 3-13-10-6.5 the county commissioners
 * decide by December 31 who stays on or is appointed, so 2022 township holders never auto-carry
 * past term end without 2027 minutes or county confirmation).
 */
export const IN_STATUTORY_HOLDOVER_CITATIONS: Readonly<Record<string, string>> = {
  'city-council': 'Ind. Const. art. 15, § 3; IC 3-13-9-5.6; IC 36-5-2-3',
  'city-officer': 'Ind. Const. art. 15, § 3; IC 3-13-9-5.6; IC 36-5-6-3(b)',
  mayor: 'Ind. Const. art. 15, § 3; IC 36-4-5-2(e)',
  'school-board': 'Ind. Const. art. 15, § 3; IC 20-23-4-30',
  'county-commission': 'Ind. Const. art. 15, § 3; IC 36-2-3-3',
  'county-executive': 'Ind. Const. art. 15, § 3; IC 36-2-2-3',
  'county-clerk': 'Ind. Const. art. 15, § 3',
  'county-treasurer': 'Ind. Const. art. 15, § 3',
  'county-assessor': 'Ind. Const. art. 15, § 3',
  sheriff: 'Ind. Const. art. 15, § 3',
  'county-row-other': 'Ind. Const. art. 15, § 3',
  'trial-judge': 'Ind. Const. art. 15, § 3; IC 33-35-1-3(b)',
  'district-attorney': 'Ind. Const. art. 15, § 3',
};

export const IN_STATUTORY_HOLDOVER_OFFICE_TYPES: ReadonlySet<string> = new Set(
  Object.keys(IN_STATUTORY_HOLDOVER_CITATIONS),
);

/** States and office types where statute prohibits automatic holdover past term end without confirmation. */
const NO_HOLDOVER_CITATIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  IN: {
    'township-board': 'IC 3-13-10-6.5',
    'township-officer': 'IC 3-13-10-6.5',
  },
  MI: {
    'township-board': 'MCL 168.362',
    'township-officer': 'MCL 168.362',
  },
  NJ: {
    'township-board': 'N.J.S.A. 40A:63',
    'township-officer': 'N.J.S.A. 40A:63',
  },
};

export type StatutoryHoldoverPolicy =
  | { readonly mode: 'hold_until_successor'; readonly citation: string }
  | { readonly mode: 'no_holdover'; readonly citation: string }
  | { readonly mode: 'default' };

/**
 * Returns the statutory holdover policy for a state and canonical `office_type_id`, loaded from
 * `data/statutory-holdover-rules.yaml` (covering IN, MI, NJ, OH, GA, IL, KS, TX, WI and other
 * states with verified statutory citations).
 */
export function statutoryHoldoverPolicy(
  state: string,
  officeTypeId: string,
): StatutoryHoldoverPolicy {
  const code = state.trim().toUpperCase();
  const rules = loadStatutoryHoldoverRulesSync();
  const stateRules = Object.hasOwn(rules.states, code) ? rules.states[code] : undefined;
  const entry =
    stateRules !== undefined && Object.hasOwn(stateRules, officeTypeId)
      ? stateRules[officeTypeId]
      : undefined;
  if (entry !== undefined) {
    return entry.mode === 'hold_until_successor'
      ? { mode: 'hold_until_successor', citation: entry.citation }
      : { mode: 'no_holdover', citation: entry.citation };
  }
  const noHoldoverCitation = NO_HOLDOVER_CITATIONS[code]?.[officeTypeId];
  if (noHoldoverCitation !== undefined) {
    return { mode: 'no_holdover', citation: noHoldoverCitation };
  }
  return { mode: 'default' };
}

export type EvidenceDateInput = {
  /** Explicit date printed on the official roster or document (ISO YYYY-MM-DD). */
  readonly printedDate?: string | null;
  /** Date the page was read (ISO YYYY-MM-DD), used to discount dynamic same-day/prior-day clocks. */
  readonly readOn?: string | null;
  /** Date the page's extracted text was last observed to change (ISO YYYY-MM-DD). */
  readonly textChangedOn?: string | null;
  /** Hash of the pre-turnover baseline copy (for example, the December 31 snapshot). */
  readonly baselineTextHash?: string | null;
  /** Hash of the newly read page text. */
  readonly currentTextHash?: string | null;
  /** Date the baseline copy was captured (ISO YYYY-MM-DD). */
  readonly baselineCapturedOn?: string | null;
};

export type EvidenceDateResult = {
  /** Effective date of the evidence (ISO YYYY-MM-DD), or null when undated and uncompared. */
  readonly effectiveDate: string | null;
  /** True when a baseline snapshot hash was available to compare against current text. */
  readonly hasBaselineComparison: boolean;
  /** True when current text is unchanged from the baseline snapshot. */
  readonly textUnchangedFromBaseline: boolean;
};

export type TurnoverInput = {
  /** Evaluation date (ISO YYYY-MM-DD). */
  readonly today: string;
  /** Most recent statutory term start date on or before `today`, or null if cycle is unknown. */
  readonly termStartedOn: string | null;
  /** Effective evidence date from `effectiveEvidenceDate` (never the raw fetch date). */
  readonly evidenceDate: string | null;
  /** Whether a baseline snapshot existed to detect whether an undated page changed. */
  readonly hasBaselineComparison: boolean;
  /** Whether a certified winner for the new term is on file and seated as of `today`. */
  readonly hasCertifiedWinner: boolean;
  /** Fallback review/stop date (ISO YYYY-MM-DD, exclusive) when `termStartedOn` is null. */
  readonly reviewDate?: string | null;
  /** Maximum days after `termStartedOn` to hold an unconfirmed prior holder when no winner exists. */
  readonly graceDays?: number;
  /** Optional statutory holdover policy for this state and office type. */
  readonly holdoverPolicy?: StatutoryHoldoverPolicy;
  /**
   * True only when certified results for the successor election are loaded and produced no
   * winning replacement for the seat (nobody ran, nobody won, or office absent from the loaded
   * certified statewide file). Must be false or omitted when results are simply not loaded yet.
   */
  readonly noSuccessorCertified?: boolean;
  /**
   * Effective date (ISO YYYY-MM-DD) of an official mid-term vacancy such as a recall removal or
   * resignation. Invalidates pre-vacancy roster claims on or after `vacatedOn`.
   */
  readonly vacatedOn?: string | null;
};

export type TurnoverDecision =
  | {
      readonly status: 'current';
      readonly reason: 'post_turnover_evidence' | 'before_turnover' | 'within_review_window';
    }
  | {
      readonly status: 'superseded_by_winner';
      readonly reason: 'stale_unchanged_page' | 'stale_printed_date';
    }
  | { readonly status: 'conflict_uncompared'; readonly reason: 'missing_baseline_snapshot' }
  | {
      readonly status: 'hold_statutory';
      readonly reason: 'statutory_holdover_no_successor';
      readonly citation: string;
    }
  | {
      readonly status: 'hold_unconfirmed';
      readonly reason: 'term_ended_successor_not_confirmed';
      readonly holdUntil: string;
    }
  | {
      readonly status: 'expired';
      readonly reason:
        | 'hold_window_elapsed'
        | 'review_date_passed'
        | 'statutory_no_holdover'
        | 'vacated_by_official_act';
    };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

function parseUtcDay(iso: string): number {
  if (!ISO_DATE.test(iso)) {
    throw new RangeError(`Expected ISO date YYYY-MM-DD, got: ${iso}`);
  }
  const [y, m, d] = iso.split('-').map(Number);
  return Math.floor(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1) / 86_400_000);
}

/** Adds `days` calendar days to an ISO date string (`YYYY-MM-DD`). */
export function addCalendarDays(iso: string, days: number): string {
  const epochDays = parseUtcDay(iso) + days;
  return new Date(epochDays * 86_400_000).toISOString().slice(0, 10);
}

/**
 * True when a printed page date is equal to or 1 calendar day before `readOn` (or later):
 * because nightly reads run at 03:17 UTC, a US-timezone site displaying "today's date" prints
 * `readOn - 1 day`, which is a dynamic clock and not proof of a post-handover roster update.
 */
export function isDynamicPrintedDate(
  printedDate: string | null | undefined,
  readOn: string | null | undefined,
): boolean {
  if (printedDate == null || readOn == null) return false;
  if (!ISO_DATE.test(printedDate) || !ISO_DATE.test(readOn)) return false;
  return printedDate >= addCalendarDays(readOn, -1);
}

/**
 * True when a printed `termEnd` extends strictly beyond `claimFrom + 31 days`, proving the
 * holder serves a future running term rather than an outgoing term with a slightly offset end.
 */
export function isFutureRunningTermEnd(
  termEnd: string | null | undefined,
  claimFrom: string,
): boolean {
  if (termEnd == null || !ISO_DATE.test(termEnd) || !ISO_DATE.test(claimFrom)) return false;
  return termEnd > addCalendarDays(claimFrom, OUTGOING_TERM_END_GRACE_DAYS);
}

/**
 * True when a printed `termEnd` falls on or before `claimFrom + 31 days`, treating minor
 * calendar/organizational-meeting offsets (up to 31 days past statutory first day) as the end
 * of the outgoing term.
 */
export function isOutgoingTermEnd(termEnd: string | null | undefined, claimFrom: string): boolean {
  if (termEnd == null || !ISO_DATE.test(termEnd) || !ISO_DATE.test(claimFrom)) return false;
  return termEnd <= addCalendarDays(claimFrom, OUTGOING_TERM_END_GRACE_DAYS);
}

/**
 * Resolves the effective freshness date of a roster or body page.
 *
 * A printed document date takes precedence unless it matches the read date or the calendar day
 * immediately preceding it (dynamic US clock vs 03:17 UTC read). For undated pages, a page whose
 * text hash matches the pre-turnover baseline is anchored to `textChangedOn ?? baselineCapturedOn`
 * so re-fetching an unchanged page after turnover never renews a stale claim.
 */
export function effectiveEvidenceDate(input: EvidenceDateInput): EvidenceDateResult {
  const rawPrinted = input.printedDate ?? null;
  const printed = isDynamicPrintedDate(rawPrinted, input.readOn) ? null : rawPrinted;
  const baselineHash = input.baselineTextHash ?? null;
  const currentHash = input.currentTextHash ?? null;
  const hasBaselineComparison = baselineHash !== null && currentHash !== null;
  const textUnchangedFromBaseline = hasBaselineComparison && baselineHash === currentHash;

  if (printed !== null) {
    return {
      effectiveDate: printed,
      hasBaselineComparison,
      textUnchangedFromBaseline,
    };
  }

  if (textUnchangedFromBaseline) {
    return {
      effectiveDate: input.textChangedOn ?? input.baselineCapturedOn ?? null,
      hasBaselineComparison: true,
      textUnchangedFromBaseline: true,
    };
  }

  return {
    effectiveDate: input.textChangedOn ?? null,
    hasBaselineComparison,
    textUnchangedFromBaseline: false,
  };
}

/**
 * Computes the most recent statutory term start date on or before `today` across the
 * supplied election years using the office's cited `TermStartRule`.
 */
export function latestTermStartOnOrBefore(
  rule: TermStartRule,
  electionYears: readonly number[],
  today: string,
): string | null {
  let latest: string | null = null;
  for (const year of electionYears) {
    let start: string;
    try {
      start = termStartDate(rule, year);
    } catch (error) {
      if (error instanceof RangeError) continue;
      throw error;
    }
    if (start <= today && (latest === null || start > latest)) {
      latest = start;
    }
  }
  return latest;
}

/**
 * Applies the statutory turnover rule to determine whether a previously sourced holder
 * remains current, is superseded by a certified winner, triggers an uncompared conflict,
 * is held temporarily as unconfirmed, or has expired.
 */
export function evaluateTurnoverFreshness(input: TurnoverInput): TurnoverDecision {
  const {
    today,
    termStartedOn,
    evidenceDate,
    hasBaselineComparison,
    hasCertifiedWinner,
    reviewDate = null,
    graceDays = UNCONFIRMED_HOLDOVER_DAYS,
    holdoverPolicy,
    noSuccessorCertified = false,
    vacatedOn = null,
  } = input;

  // A verified mid-term vacancy (e.g. recall removal) immediately expires pre-vacancy roster claims
  // unless fresh post-vacancy evidence confirms a replacement.
  if (
    vacatedOn !== null &&
    today >= vacatedOn &&
    (evidenceDate === null || evidenceDate < vacatedOn)
  ) {
    return { status: 'expired', reason: 'vacated_by_official_act' };
  }

  // When the office has no cited cycle/term-start rule, keep review-date protection.
  if (termStartedOn === null) {
    if (reviewDate !== null && today >= reviewDate) {
      return { status: 'expired', reason: 'review_date_passed' };
    }
    return { status: 'current', reason: 'within_review_window' };
  }

  // Before the new term begins, the incumbent remains current.
  if (today < termStartedOn) {
    return { status: 'current', reason: 'before_turnover' };
  }

  // Evidence dated on or after the term start confirms the claim for the new term.
  if (evidenceDate !== null && evidenceDate >= termStartedOn) {
    return { status: 'current', reason: 'post_turnover_evidence' };
  }

  // Past term start with stale or undated evidence.
  if (hasCertifiedWinner) {
    if (hasBaselineComparison) {
      return { status: 'superseded_by_winner', reason: 'stale_unchanged_page' };
    }
    if (evidenceDate !== null && evidenceDate < termStartedOn) {
      return { status: 'superseded_by_winner', reason: 'stale_printed_date' };
    }
    return { status: 'conflict_uncompared', reason: 'missing_baseline_snapshot' };
  }

  // Statutory holdover applies only when law continues the incumbent until a successor qualifies
  // AND certified results confirm no replacement won (never when results are simply unloaded).
  if (holdoverPolicy?.mode === 'hold_until_successor' && noSuccessorCertified) {
    return {
      status: 'hold_statutory',
      reason: 'statutory_holdover_no_successor',
      citation: holdoverPolicy.citation,
    };
  }

  // States whose statute explicitly bars holdover past term end (e.g., MI and NJ townships).
  if (holdoverPolicy?.mode === 'no_holdover') {
    return { status: 'expired', reason: 'statutory_no_holdover' };
  }

  const holdUntil = addCalendarDays(termStartedOn, graceDays);
  if (today < holdUntil) {
    return {
      status: 'hold_unconfirmed',
      reason: 'term_ended_successor_not_confirmed',
      holdUntil,
    };
  }

  return { status: 'expired', reason: 'hold_window_elapsed' };
}
