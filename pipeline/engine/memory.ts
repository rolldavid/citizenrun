// What the valve remembers, read and written. It is all that turns the workflows on again, so it
// stands in two places: the second holds what the first held one step before.
import { BucketJsonError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { VALVE_STATE_BEFORE_KEY, VALVE_STATE_KEY } from './files.ts';
import { ValveStateSchema } from './plan.ts';
import type { ValveState } from './plan.ts';

/** Neither place can be read, though something is there. */
export class MemoryError extends Error {
  override name = 'MemoryError';
}

async function readPlace(
  bucket: Pick<DataBucket, 'getJson'>,
  key: string,
): Promise<ValveState | 'nothing' | 'unreadable'> {
  try {
    return (await bucket.getJson(key, ValveStateSchema)) ?? 'nothing';
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return 'unreadable';
    }
    throw error;
  }
}

/** What the valve remembers; null when there is nothing in either place. */
export async function recall(
  bucket: Pick<DataBucket, 'getJson'>,
): Promise<{ readonly state: ValveState | null; readonly fromBefore: boolean }> {
  const first = await readPlace(bucket, VALVE_STATE_KEY);
  if (typeof first !== 'string') {
    return { state: first, fromBefore: false };
  }
  const before = await readPlace(bucket, VALVE_STATE_BEFORE_KEY);
  if (typeof before !== 'string') {
    return { state: before, fromBefore: true };
  }
  if (first === 'unreadable' || before === 'unreadable') {
    throw new MemoryError('what the valve remembers cannot be read');
  }
  return { state: null, fromBefore: false };
}

/** Writes `state`, and first keeps what stood there; `last` is null when nothing did. */
export async function remember(
  bucket: Pick<DataBucket, 'putJson'>,
  state: ValveState,
  last: ValveState | null,
): Promise<void> {
  if (last !== null) {
    await bucket.putJson(VALVE_STATE_BEFORE_KEY, last, ValveStateSchema);
  }
  await bucket.putJson(VALVE_STATE_KEY, state, ValveStateSchema);
}
