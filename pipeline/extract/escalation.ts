// Hard-page escalation routing and spend-cap helpers for extraction batches.
// Keeps clean pages on Haiku 5.5 and routes scanned PDFs, dense multi-office/table layouts, and
// post-Haiku failures (truncation, grounding failures, empty likely-roster reads) to Opus 5.6
// within strict rolling daily and monthly ceilings.
import {
  AI_MODEL,
  ESCALATION_DAILY_BUDGET_USD,
  ESCALATION_MONTHLY_BUDGET_USD,
  ESCALATION_ON,
  dayState,
  monthState,
  shareMicroUsd,
} from '@citizenrun/ai';
import type { LedgerObject } from '@citizenrun/ai';
import type { Finding } from './findings-file.ts';
import type { EscalationReason, QueueEntry } from './queue.ts';

/** Office/contest ref count at or above which an entry counts as a dense multi-office layout. */
export const DENSE_LAYOUT_MIN_REFS = 10;
/** Tab-delimited 3+ column row count at or above which page text counts as a dense table layout. */
export const DENSE_LAYOUT_MIN_TABLE_ROWS = 12;

const LIKELY_ROSTER_URL_RE =
  /\b(?:board|boards|council|commission|commissions|committee|committees|officials|members|roster|directory|elected|trustees|supervisors|selectmen|selectboard|aldermen)\b/iu;
const LIKELY_ROSTER_TEXT_RE =
  /\b(?:board\s+of|city\s+council|town\s+council|county\s+commission|board\s+members|elected\s+officials|council\s+members|supervisors|trustees|selectboard|term\s+expires|district\s+\d+|ward\s+\d+)\b/iu;

/** True when text contains at least DENSE_LAYOUT_MIN_TABLE_ROWS lines with 3+ tab-separated cells. */
export function isDenseTableText(text: string): boolean {
  let tabRows = 0;
  for (const line of text.split('\n')) {
    const firstTab = line.indexOf('\t');
    if (firstTab !== -1 && line.indexOf('\t', firstTab + 1) !== -1) {
      tabRows += 1;
      if (tabRows >= DENSE_LAYOUT_MIN_TABLE_ROWS) {
        return true;
      }
    }
  }
  return false;
}

/** True when a pass A entry asks for holder names on a page that looks like a roster. */
export function isLikelyRosterPage(entry: QueueEntry, text: string | null): boolean {
  if (!entry.fields.includes('holder_name')) {
    return false;
  }
  if (entry.page_kind === 'roster') {
    return true;
  }
  if (entry.page_kind === 'notice' || entry.page_kind === 'calendar') {
    return false;
  }
  if (LIKELY_ROSTER_URL_RE.test(entry.url)) {
    return true;
  }
  if (text !== null && LIKELY_ROSTER_TEXT_RE.test(text)) {
    return true;
  }
  return false;
}

/**
 * Decides whether a queue entry routes to the escalation model before submission.
 * Returns the escalation reason, or null to keep the entry on the default model.
 */
export function escalationReasonForEntry(
  entry: QueueEntry,
  opts: {
    readonly escalationOn?: boolean;
    readonly purpose?: 'extract' | 'calibration';
    readonly text?: string | null;
  } = {},
): EscalationReason | null {
  const enabled = opts.escalationOn ?? ESCALATION_ON;
  if (!enabled || opts.purpose === 'calibration') {
    return null;
  }
  if (entry.escalate !== undefined) {
    return entry.escalate;
  }
  if (entry.pass !== 'A') {
    return null;
  }
  if (entry.content === 'pdf') {
    return 'pdf_scan';
  }
  if (entry.refs.length >= DENSE_LAYOUT_MIN_REFS) {
    return 'dense_layout';
  }
  if (opts.text !== undefined && opts.text !== null && isDenseTableText(opts.text)) {
    return 'dense_layout';
  }
  return null;
}

/**
 * After collecting a pass A result from the default model, decides whether to re-queue the entry
 * for the escalation model. Never re-escalates an entry that already ran on a non-default model.
 */
export function escalationReasonAfterHaiku(params: {
  readonly model: string;
  readonly pass: 'A' | 'B';
  readonly entry: QueueEntry;
  readonly outcomeKind: 'end_turn' | 'max_tokens' | 'refusal' | 'other_stop';
  readonly parseInvalid?: boolean;
  readonly keptFindings: readonly Finding[];
  readonly dropped: Readonly<Record<string, number>>;
  readonly text: string | null;
  readonly escalationOn?: boolean;
}): EscalationReason | null {
  const enabled = params.escalationOn ?? ESCALATION_ON;
  if (!enabled || params.pass !== 'A' || params.model !== AI_MODEL) {
    return null;
  }
  if (params.outcomeKind === 'max_tokens') {
    return 'truncated';
  }
  if (params.outcomeKind !== 'end_turn' || params.parseInvalid === true) {
    return null;
  }
  const groundingDrops =
    (params.dropped['not_grounded'] ?? 0) + (params.dropped['value_not_in_quote'] ?? 0);
  if (groundingDrops > 0 && groundingDrops >= params.keptFindings.length) {
    return 'grounding_failed';
  }
  if (params.keptFindings.length === 0 && isLikelyRosterPage(params.entry, params.text)) {
    return 'empty_roster';
  }
  return null;
}

/** Next UTC calendar day (`YYYY-MM-DD`) after `now`. */
export function nextUtcDay(now: Date): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toISOString().slice(0, 10);
}

/** First UTC calendar day (`YYYY-MM-DD`) of the month after `now`. */
export function firstOfNextMonthUtc(now: Date): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return next.toISOString().slice(0, 10);
}

export type EscalationBudgetStatus = {
  readonly monthlyCapMicroUsd: number;
  readonly dailyCapMicroUsd: number;
  readonly monthSpentMicroUsd: number;
  readonly daySpentMicroUsd: number;
  readonly monthlyRemainingMicroUsd: number;
  readonly dailyRemainingMicroUsd: number;
  readonly cappedMonthly: boolean;
  readonly cappedDaily: boolean;
};

/** Current month and UTC-day escalation spend and remaining headroom against both ceilings. */
export function escalationBudgetStatus(
  objects: readonly LedgerObject[],
  now: Date,
  opts: {
    readonly monthlyBudgetUsd?: number;
    readonly dailyBudgetUsd?: number;
  } = {},
): EscalationBudgetStatus {
  const monthlyCapMicroUsd = shareMicroUsd(opts.monthlyBudgetUsd ?? ESCALATION_MONTHLY_BUDGET_USD);
  const dailyCapMicroUsd = shareMicroUsd(opts.dailyBudgetUsd ?? ESCALATION_DAILY_BUDGET_USD);
  const month = monthState(objects, 'escalation');
  const day = dayState(objects, now.toISOString().slice(0, 10), 'escalation');
  const monthSpentMicroUsd = month.settledMicroUsd + month.reservedMicroUsd;
  const daySpentMicroUsd = day.settledMicroUsd + day.reservedMicroUsd;
  const monthlyRemainingMicroUsd = Math.max(0, monthlyCapMicroUsd - monthSpentMicroUsd);
  const dailyRemainingMicroUsd = Math.max(0, dailyCapMicroUsd - daySpentMicroUsd);
  return {
    monthlyCapMicroUsd,
    dailyCapMicroUsd,
    monthSpentMicroUsd,
    daySpentMicroUsd,
    monthlyRemainingMicroUsd,
    dailyRemainingMicroUsd,
    cappedMonthly: monthSpentMicroUsd >= monthlyCapMicroUsd,
    cappedDaily: daySpentMicroUsd >= dailyCapMicroUsd,
  };
}
