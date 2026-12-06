// L-record-hold: which reasons a target accepts, and what a sourced report does at once.
import { MONEY_TARGET_TYPES } from '../schemas/record.ts';
import type { MoneyTargetType, RecordReportReason, RecordTargetType } from '../schemas/record.ts';
import { hostAllowed } from './source-hosts.ts';
import type { HostPattern } from './source-hosts.ts';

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
};

/** The reasons a target type accepts, in the order the report sheet lists them. */
export function reasonsFor(targetType: RecordTargetType): readonly RecordReportReason[] {
  return REASONS[targetType];
}

export type HoldDecision =
  | { kind: 'hold'; holdTargetType: MoneyTargetType; holdTargetKey: string }
  | { kind: 'join'; holdId: string }
  | { kind: 'queue' }
  | { kind: 'refuse'; code: 'source_not_official' };

/**
 * What a report on a money target does at once: refused without an allowed source, queued for a
 * target that is never held, joined to the active hold, or a new hold on the target itself.
 * Throws RangeError for a target that is not a money target, or a reason the target does not
 * accept (the route answers 400 first).
 */
export function decideHold(i: {
  targetType: MoneyTargetType;
  targetKey: string;
  reason: RecordReportReason;
  sourceUrl: string;
  allowedHosts: readonly HostPattern[];
  activeHoldId: string | null;
}): HoldDecision {
  if (!(MONEY_TARGET_TYPES as readonly string[]).includes(i.targetType)) {
    throw new RangeError('not a money target');
  }
  if (!reasonsFor(i.targetType).includes(i.reason)) {
    throw new RangeError('the target does not accept this reason');
  }
  if (!hostAllowed(i.sourceUrl, i.allowedHosts)) {
    return { kind: 'refuse', code: 'source_not_official' };
  }
  if (i.targetType === 'entity_platform') {
    return { kind: 'queue' };
  }
  if (i.activeHoldId !== null) {
    return { kind: 'join', holdId: i.activeHoldId };
  }
  return { kind: 'hold', holdTargetType: i.targetType, holdTargetKey: i.targetKey };
}
