// What the valve remembers, read and written. It is all that turns the workflows on again, so it
// stands in two places: the second holds what the first held one step before. The queue is read entry
// by entry: one that only another valve understands must not hold up all the others.
import { z } from 'zod';
import { BucketJsonError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { VALVE_STATE_BEFORE_KEY, VALVE_STATE_KEY } from './files.ts';
import { ItemSchema, ValveStateSchema } from './plan.ts';
import type { Item, ValveState } from './plan.ts';

const FileSchema = ValveStateSchema.extend({ queue: z.array(z.unknown()) });

/** Neither place can be read, though something is there. */
export class MemoryError extends Error {
  override name = 'MemoryError';
}

async function readPlace(
  bucket: Pick<DataBucket, 'getJson'>,
  key: string,
): Promise<ValveState | 'nothing' | 'unreadable'> {
  try {
    const file = await bucket.getJson(key, FileSchema);
    if (file === null) {
      return 'nothing';
    }
    const queue: Item[] = [];
    const strange: unknown[] = [];
    for (const entry of file.queue) {
      const read = ItemSchema.safeParse(entry);
      if (read.success) {
        queue.push(read.data);
      } else {
        strange.push(entry);
      }
    }
    return { ...file, queue, strange };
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

/** What is written: the entries that are not understood stand in the queue again. */
const fileOf = ({ strange = [], ...state }: ValveState): z.infer<typeof FileSchema> => ({
  ...state,
  queue: [...state.queue, ...strange],
});

/** Writes `state`, and first keeps what stood there; `last` is null when nothing did. */
export async function remember(
  bucket: Pick<DataBucket, 'putJson'>,
  state: ValveState,
  last: ValveState | null,
): Promise<void> {
  if (last !== null) {
    await bucket.putJson(VALVE_STATE_BEFORE_KEY, fileOf(last), FileSchema);
  }
  await bucket.putJson(VALVE_STATE_KEY, fileOf(state), FileSchema);
}
