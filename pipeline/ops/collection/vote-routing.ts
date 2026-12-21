import type { BRollCall } from '@citizenrun/shared/kinds';
import { z } from 'zod';

// Keep the descriptive vote history separate from its suitability for an issue claim.
// Each linked yes or no gets one next step. It still contributes to the original raw
// choice and evidence counts, even if the action cannot support a position.
const count = z.int().nonnegative();
export const VoteRoutingSchema = z.strictObject({
  unknownMotion: count,
  otherMotion: count,
  excludedDecision: count,
  changedText: count,
  needVersion: count,
  needTopic: count,
  needService: count,
  needAudit: count,
  reviewed: count,
});
export type VoteRouting = z.infer<typeof VoteRoutingSchema>;

export function emptyRouting(): VoteRouting {
  return {
    unknownMotion: 0,
    otherMotion: 0,
    excludedDecision: 0,
    changedText: 0,
    needVersion: 0,
    needTopic: 0,
    needService: 0,
    needAudit: 0,
    reviewed: 0,
  };
}

export function addRouting(to: VoteRouting, from: VoteRouting) {
  for (const key of Object.keys(VoteRoutingSchema.shape) as (keyof VoteRouting)[])
    to[key] += from[key];
}

type Call = Pick<BRollCall, 'kind' | 'not_counted_reason' | 'version_key'>;

export function issueRoute(call: Call, audited: boolean | undefined): keyof VoteRouting {
  if (call.kind === 'unknown') return 'unknownMotion';
  if (call.kind !== 'passage' && call.kind !== 'fast_track') return 'otherMotion';
  switch (call.not_counted_reason) {
    case 'not_contested':
    case 'two_deciding_kinds':
    case 'not_deciding':
    case 'motion_kind':
      return 'excludedDecision';
    case 'text_changed':
      return 'changedText';
    case 'no_version':
      return 'needVersion';
    case null:
      if (!call.version_key) return 'needVersion';
      if (audited === undefined) return 'needTopic';
      return audited ? 'reviewed' : 'needAudit';
  }
}
