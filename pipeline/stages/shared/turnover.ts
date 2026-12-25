// Statutory term-turnover freshness and undated-page hold rules.
//
// Evaluates whether a roster or body-page claim remains current across a seat's
// statutory term start date using the page's printed date or last observed text
// change rather than the date the page was re-fetched.
import type { TermStartRule } from '../../templates/schema.ts';
import { termStartDate } from '../../templates/term-start.ts';

/** Default grace window (days) to retain an unconfirmed incumbent after term turnover. */
export const UNCONFIRMED_HOLDOVER_DAYS = 90;

export type EvidenceDateInput = {
  /** Explicit date printed on the official roster or document (ISO YYYY-MM-DD). */
  readonly printedDate?: string | null;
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
};

export type TurnoverDecision =
  | {
      readonly status: 'current';
      readonly reason: 'post_turnover_evidence' | 'before_turnover' | 'within_review_window';
    }
  | { readonly status: 'superseded_by_winner'; readonly reason: 'stale_unchanged_page' }
  | { readonly status: 'conflict_uncompared'; readonly reason: 'missing_baseline_snapshot' }
  | {
      readonly status: 'hold_unconfirmed';
      readonly reason: 'term_ended_successor_not_confirmed';
      readonly holdUntil: string;
    }
  | { readonly status: 'expired'; readonly reason: 'hold_window_elapsed' | 'review_date_passed' };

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
 * Resolves the effective freshness date of a roster or body page.
 *
 * A printed document date takes precedence. For undated pages, a page whose text hash
 * matches the pre-turnover baseline is anchored to `textChangedOn ?? baselineCapturedOn`
 * so re-fetching an unchanged page after turnover never renews a stale claim.
 */
export function effectiveEvidenceDate(input: EvidenceDateInput): EvidenceDateResult {
  const printed = input.printedDate ?? null;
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
  } = input;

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
    if (!hasBaselineComparison) {
      return { status: 'conflict_uncompared', reason: 'missing_baseline_snapshot' };
    }
    return { status: 'superseded_by_winner', reason: 'stale_unchanged_page' };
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
