// Deterministic parser failure parking for state results exports.
// Classifies parse failures by (inputDigest, readerRevision) so unchanged broken inputs are
// parked for repair without blocking checks for new releases at the permitted cadence, and saved
// evidence is immediately retried whenever the reader revision advances.
import { Hex64Schema, IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, BucketKeyError } from '../../lib/bucket.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { ResultsState } from './types.ts';

const STATE_CODE = /^[A-Z]{2}$/u;

export const ParkedParserFailureSchema = z.strictObject({
  source_id: z.string().min(1).max(100),
  state: z.string().regex(STATE_CODE),
  date: IsoDateSchema,
  object_key: z.string().min(1).max(1024),
  input_digest: Hex64Schema,
  reader_revision: z.int().min(1),
  error_detail: z.string().min(1).max(500),
  parked_at: IsoInstantSchema,
  attempts: z.int().min(1),
  status: z.literal('parked'),
});
export type ParkedParserFailure = z.infer<typeof ParkedParserFailureSchema>;

export const ParkedFailuresFileSchema = z.strictObject({
  version: z.literal(1),
  entries: z.array(ParkedParserFailureSchema).max(5000),
});
export type ParkedFailuresFile = z.infer<typeof ParkedFailuresFileSchema>;

export type ParserParkingDecision =
  | {
      readonly action: 'skip_parked';
      readonly reason: 'unchanged_input_and_revision';
      readonly parked: ParkedParserFailure;
    }
  | {
      readonly action: 'retry_revision_advanced';
      readonly reason: 'reader_revision_changed';
      readonly previousRevision: number;
    }
  | {
      readonly action: 'parse_new_input';
      readonly reason: 'input_digest_changed';
      readonly previousDigest: string;
    }
  | {
      readonly action: 'parse';
      readonly reason: 'not_parked';
    };

/** Stable slot key identifying one export slot for a source, election date and object path. */
export function parkingSlotKey(input: {
  readonly sourceId: string;
  readonly date: string;
  readonly objectKey: string;
}): string {
  return `${input.sourceId}|${input.date}|${input.objectKey}`;
}

/** Deterministic fingerprint of a parser failure by content digest and reader revision. */
export function parserFailureKey(input: {
  readonly inputDigest: string;
  readonly readerRevision: number;
}): string {
  return `${input.inputDigest}@r${String(input.readerRevision)}`;
}

/**
 * Decides whether a stored export should be parsed or skipped as parked:
 * - Same `(inputDigest, readerRevision)` as a parked failure -> `skip_parked`.
 * - Same `inputDigest`, higher or different `readerRevision` -> `retry_revision_advanced`.
 * - Different `inputDigest` (a new release) -> `parse_new_input`.
 * - No prior parked entry -> `parse`.
 */
export function evaluateParserParking(input: {
  readonly inputDigest: string;
  readonly readerRevision: number;
  readonly parked: ParkedParserFailure | null | undefined;
}): ParserParkingDecision {
  const { parked } = input;
  if (parked === null || parked === undefined) {
    return { action: 'parse', reason: 'not_parked' };
  }
  if (parked.input_digest !== input.inputDigest) {
    return {
      action: 'parse_new_input',
      reason: 'input_digest_changed',
      previousDigest: parked.input_digest,
    };
  }
  if (parked.reader_revision !== input.readerRevision) {
    return {
      action: 'retry_revision_advanced',
      reason: 'reader_revision_changed',
      previousRevision: parked.reader_revision,
    };
  }
  return {
    action: 'skip_parked',
    reason: 'unchanged_input_and_revision',
    parked,
  };
}

/**
 * Parking an unchanged broken input never suppresses checking the host for a new release at the
 * permitted cadence; only a non-export/restricted source is kept off live polling.
 */
export function shouldCheckNewReleaseOnHost(input: {
  readonly sourceStatus: 'export' | 'robots' | 'terms';
  readonly parked: ParkedParserFailure | null | undefined;
}): boolean {
  return input.sourceStatus === 'export';
}

/** Records or updates a parked parser failure in a slot map, returning a new sorted entry list. */
export function parkParserFailure(
  entries: readonly ParkedParserFailure[],
  failure: {
    readonly sourceId: string;
    readonly state: ResultsState;
    readonly date: string;
    readonly objectKey: string;
    readonly inputDigest: string;
    readonly readerRevision: number;
    readonly errorDetail: string;
    readonly parkedAt: string;
  },
): ParkedParserFailure[] {
  const targetSlot = parkingSlotKey(failure);
  const bySlot = new Map<string, ParkedParserFailure>();
  for (const entry of entries) {
    bySlot.set(
      parkingSlotKey({
        sourceId: entry.source_id,
        date: entry.date,
        objectKey: entry.object_key,
      }),
      entry,
    );
  }
  const existing = bySlot.get(targetSlot);
  const sameFingerprint =
    existing !== undefined &&
    existing.input_digest === failure.inputDigest &&
    existing.reader_revision === failure.readerRevision;
  const next = ParkedParserFailureSchema.parse({
    source_id: failure.sourceId,
    state: failure.state,
    date: failure.date,
    object_key: failure.objectKey,
    input_digest: failure.inputDigest,
    reader_revision: failure.readerRevision,
    error_detail: failure.errorDetail.slice(0, 500) || 'format error',
    parked_at: sameFingerprint ? existing.parked_at : failure.parkedAt,
    attempts: sameFingerprint ? existing.attempts + 1 : 1,
    status: 'parked',
  });
  bySlot.set(targetSlot, next);
  return [...bySlot.values()].sort(
    (a, b) =>
      a.source_id.localeCompare(b.source_id) ||
      a.date.localeCompare(b.date) ||
      a.object_key.localeCompare(b.object_key),
  );
}

/** Removes a parked failure once the slot parses cleanly on a new release or reader revision. */
export function clearParkedFailure(
  entries: readonly ParkedParserFailure[],
  slot: { readonly sourceId: string; readonly date: string; readonly objectKey: string },
): ParkedParserFailure[] {
  const targetSlot = parkingSlotKey(slot);
  return entries.filter(
    (entry) =>
      parkingSlotKey({
        sourceId: entry.source_id,
        date: entry.date,
        objectKey: entry.object_key,
      }) !== targetSlot,
  );
}

function parkedFailuresKey(state: ResultsState): string {
  if (!STATE_CODE.test(state)) {
    throw new BucketKeyError('not a valid state code');
  }
  return `pipeline-state/results/${state}/parked-failures.json`;
}

/** Reads the state's parked parser failures, or an empty list when absent or unreadable. */
export async function readParkedFailures(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  state: ResultsState,
): Promise<readonly ParkedParserFailure[]> {
  try {
    const file = await ctx.bucket.getJson(parkedFailuresKey(state), ParkedFailuresFileSchema);
    return file?.entries ?? [];
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log.warn('results_export.parked_failures_unreadable', { state });
      return [];
    }
    throw error;
  }
}

/** Persists the state's parked parser failures list. */
export async function writeParkedFailures(
  ctx: Pick<RunContext, 'bucket'>,
  state: ResultsState,
  entries: readonly ParkedParserFailure[],
): Promise<void> {
  const sorted = [...entries].sort(
    (a, b) =>
      a.source_id.localeCompare(b.source_id) ||
      a.date.localeCompare(b.date) ||
      a.object_key.localeCompare(b.object_key),
  );
  await ctx.bucket.putJson(
    parkedFailuresKey(state),
    { version: 1, entries: sorted },
    ParkedFailuresFileSchema,
  );
}
