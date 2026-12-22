// L-record-hold: which reasons a target accepts, and what a sourced report does at once: refused,
// queued, joined to the active hold, or a new hold (one per measure, the 30-day guard).
import { parseSafeUrl } from '../policy/links.ts';
import type { RecordReportReason, RecordTargetType } from '../schemas/record.ts';
import { hostAllowed } from './source-hosts.ts';
import type { HostPattern } from './source-hosts.ts';

export const HOLD_GUARD_DAYS = 30; // L-record-hold

const CITED_URL_MAX = 200; // L-record-source-hosts

const REASONS: Readonly<Record<RecordTargetType, readonly RecordReportReason[]>> = {
  member_vote: ['wrong_value', 'wrong_person'],
  measure_label: ['wrong_value', 'wrong_placement'],
  claim: ['wrong_value'],
  person_quote: ['not_theirs', 'newer_statement'],
  money_row: ['wrong_value', 'wrong_person', 'not_netted'],
  topic_line: ['missing', 'wrong_value'],
  entity_topic_link: ['wrong_placement'],
  entity_link: ['wrong_value'],
  entity_platform: ['wrong_value'],
  finance_link: ['wrong_person'],
  funding_none: ['missing'],
  person_document: ['wrong_person', 'wrong_value'],
  committee_assignment: ['wrong_value', 'wrong_person', 'not_theirs', 'missing'],
  executive_action: ['wrong_value', 'wrong_person', 'not_theirs', 'missing'],
};

/** The reasons a target type accepts, in the order the report sheet lists them. */
export function reasonsFor(targetType: RecordTargetType): readonly RecordReportReason[] {
  return REASONS[targetType];
}

/**
 * A cited page as the guard compares it: the URL as parseSafeUrl returns it (host lower-cased),
 * its fragment dropped and one trailing `/` of its path dropped; null when parseSafeUrl refuses it.
 */
export function normaliseSourceUrl(url: string): string | null {
  const safe = parseSafeUrl(url, CITED_URL_MAX);
  if (safe === null) {
    return null;
  }
  const hash = safe.url.indexOf('#');
  const whole = hash < 0 ? safe.url : safe.url.slice(0, hash);
  const question = whole.indexOf('?');
  const path = question < 0 ? whole : whole.slice(0, question);
  const query = question < 0 ? '' : whole.slice(question);
  return (path.endsWith('/') ? path.slice(0, -1) : path) + query;
}

export type HoldDecision =
  | { kind: 'hold'; holdTargetType: RecordTargetType; holdTargetKey: string }
  | { kind: 'join'; holdId: string }
  | { kind: 'queue' }
  | { kind: 'refuse'; code: 'source_not_official' | 'measure_recently_reviewed' };

/** A report the table never holds on: it waits in the queue. */
function queueOnly(i: {
  targetType: RecordTargetType;
  reason: RecordReportReason;
  measureKey: string | null;
  measureInEvidence: boolean;
}): boolean {
  if (i.targetType === 'entity_platform') {
    return true;
  }
  if (i.targetType === 'person_quote') {
    return i.reason === 'newer_statement';
  }
  if (i.targetType === 'claim') {
    return i.measureKey === null || !i.measureInEvidence;
  }
  return false;
}

/**
 * What a report does at once. Throws RangeError for a reason the target does not accept (the
 * route answers 400 first). `rejectedSources` holds the normalised source URLs of the reports on
 * the same measure rejected in the last HOLD_GUARD_DAYS days, as the caller reads them.
 */
export function decideHold(i: {
  targetType: RecordTargetType;
  targetKey: string;
  reason: RecordReportReason;
  measureKey: string | null;
  measureInEvidence: boolean;
  sourceUrl: string;
  allowedHosts: readonly HostPattern[];
  activeHoldId: string | null;
  rejectedSources: readonly string[];
}): HoldDecision {
  if (!reasonsFor(i.targetType).includes(i.reason)) {
    throw new RangeError('the target does not accept this reason');
  }
  if (!hostAllowed(i.sourceUrl, i.allowedHosts)) {
    return { kind: 'refuse', code: 'source_not_official' };
  }
  if (queueOnly(i)) {
    return { kind: 'queue' };
  }
  const measureHold = i.targetType === 'measure_label' || i.targetType === 'claim';
  const holdTargetType: RecordTargetType = measureHold ? 'measure_label' : i.targetType;
  const holdTargetKey = measureHold ? (i.measureKey ?? i.targetKey) : i.targetKey;
  if (i.activeHoldId !== null) {
    return { kind: 'join', holdId: i.activeHoldId };
  }
  if (measureHold) {
    const source = normaliseSourceUrl(i.sourceUrl);
    if (source !== null && i.rejectedSources.includes(source)) {
      return { kind: 'refuse', code: 'measure_recently_reviewed' };
    }
  }
  return { kind: 'hold', holdTargetType, holdTargetKey };
}
