import { clamp } from '../num/index.ts';
import type { CardType } from './card-types.ts';
import type { FeedEventName } from './events.ts';

// L-affinity-update and L-affinity-decay: the steps one feed event makes to the viewer's weights, and their
// daily decay.

/** The step each event adds to the item's issue, office type and card type weights. */
export const AFFINITY_EVENT_DELTAS = {
  open: 0.02,
  like: 0.03,
  comment: 0.04,
  repost: 0.05,
  share: 0.05,
  follow: 0.06,
  bookmark: 0.06,
  help: 0.06,
  run: 0.1,
  hide: -0.15,
} as const; // L-affinity-update
/** The step of a dwell over AFFINITY_DWELL_MIN_MS. */
export const AFFINITY_DWELL_DELTA = 0.01; // L-affinity-update
/** A dwell counts only when strictly longer than this many milliseconds. */
export const AFFINITY_DWELL_MIN_MS = 3000; // L-affinity-update
/** Weights stay within plus or minus this value. */
export const AFFINITY_LIMIT = 0.5; // L-affinity-update
/** The daily decay factor of every weight. */
export const AFFINITY_DAILY_DECAY = 0.98; // L-affinity-decay
/** A weight whose absolute value falls under this is deleted. */
export const AFFINITY_DELETE_BELOW = 0.001; // L-affinity-decay

export type AffinityKind = 'issue' | 'office_type' | 'card_type';

/** One event as the affinity step reads it, built from the stored snapshot item it names. */
export type AffinityEvent = {
  event: FeedEventName;
  value: number | null;
  cardType: CardType;
  issueId: string | null;
  officeTypeId: string | null;
};

const AFFINITY_KINDS: readonly AffinityKind[] = ['issue', 'office_type', 'card_type'];

/** The step of one event: its delta, the dwell step over three seconds, and 0 for an impression. */
function deltaOf(e: AffinityEvent): number {
  if (e.event === 'impression') {
    return 0;
  }
  if (e.event === 'dwell') {
    return e.value !== null && e.value > AFFINITY_DWELL_MIN_MS ? AFFINITY_DWELL_DELTA : 0;
  }
  return AFFINITY_EVENT_DELTAS[e.event];
}

/** New weights after a batch of events, steps applied one by one in batch order; only changed keys are returned, and none when personalize is false. */
export function applyAffinityEvents(
  weights: ReadonlyMap<string, number>,
  events: readonly AffinityEvent[],
  personalize: boolean,
): Map<string, number> {
  if (!personalize) {
    return new Map();
  }
  const next = new Map(weights);
  for (const e of events) {
    const delta = deltaOf(e);
    if (delta === 0) {
      continue;
    }
    const ids: readonly [AffinityKind, string | null][] = [
      ['issue', e.issueId],
      ['office_type', e.officeTypeId],
      ['card_type', e.cardType],
    ];
    for (const [kind, id] of ids) {
      if (id === null) {
        continue;
      }
      const key = `${kind}:${id}`;
      next.set(key, clamp((next.get(key) ?? 0) + delta, -AFFINITY_LIMIT, AFFINITY_LIMIT));
    }
  }
  const changed = new Map<string, number>();
  for (const [key, value] of next) {
    if (!weights.has(key) || weights.get(key) !== value) {
      changed.set(key, value);
    }
  }
  return changed;
}

/** The kind and key of a stored affinity key '<kind>:<key>', split at the first colon. */
export function splitAffinityKey(k: string): { kind: AffinityKind; key: string } {
  const colon = k.indexOf(':');
  const kind = colon < 0 ? k : k.slice(0, colon);
  const found = AFFINITY_KINDS.find((candidate) => candidate === kind);
  if (colon < 0 || found === undefined) {
    throw new RangeError(`The affinity key ${k} has no known kind.`);
  }
  return { kind: found, key: k.slice(colon + 1) };
}

/** One day's decay of a weight (J-affinity.decay applies it in SQL with the same constant). */
export function decayAffinity(w: number): number {
  return w * AFFINITY_DAILY_DECAY;
}
