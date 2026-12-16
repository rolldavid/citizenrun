// The local stage's client state, `pipeline-state/records/legistar-clients.json`
// (PIPE-records-legistar; OPS-data-bucket-layout): per client slug, its main body, whether it ever
// had events, its last event, the last run whose head pass completed, how far its backfill has
// come, the head window's events with their last change and the head mark (the greatest event
// change it has read, from which the daily head pass asks only for changed events). It holds no
// name and no vote value.
// The stage writes it only after every state's `_meta.json` of the run.
import { IsoDateSchema, IsoInstantSchema, text } from '@citizenrun/shared';
import { z } from 'zod';
import { RECORDS_PREFIXES } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import { writeRecordsState } from './io.ts';
import { ClientSlugSchema, DigitsSchema } from './rows.ts';

/** Event marks kept per client: the head window's events. */
export const HEAD_MARKS_MAX = 500;

export const LegistarClientStateSchema = z.strictObject({
  main_body_id: text(40).nullable(),
  had_events: z.boolean(),
  last_event_on: IsoDateSchema.nullable(),
  /** The last run whose head pass completed for the client. */
  processed_on: IsoDateSchema.nullable(),
  /** Events before this date are not yet fetched. */
  backfill_before: IsoDateSchema.nullable(),
  backfill_done: z.boolean(),
  head_marks: z
    .array(z.strictObject({ event_id: DigitsSchema, last_modified: IsoInstantSchema.nullable() }))
    .max(HEAD_MARKS_MAX),
  /**
   * The head mark (D-945): the greatest `EventLastModifiedUtc` the client's completed head passes
   * have read. Absent or null: the next head pass reads the 42-day window.
   */
  head_modified_after: IsoInstantSchema.nullable().optional(),
});

export const LegistarClientsStateSchema = z.strictObject({
  version: z.literal(1),
  clients: z.record(ClientSlugSchema, LegistarClientStateSchema),
});
export type LegistarClientsState = z.infer<typeof LegistarClientsStateSchema>;

/** `pipeline-state/records/legistar-clients.json`. */
export const LEGISTAR_CLIENTS_STATE_KEY = `${RECORDS_PREFIXES.state}legistar-clients.json`;

/** The client state; an absent object reads as `{ version: 1, clients: {} }`. */
export async function readClientsState(ctx: RunContext): Promise<LegistarClientsState> {
  const state = await ctx.bucket.getJson(LEGISTAR_CLIENTS_STATE_KEY, LegistarClientsStateSchema);
  return state ?? { version: 1, clients: {} };
}

/** Writes the client state as JSON, validated first. */
export async function writeClientsState(
  ctx: RunContext,
  state: LegistarClientsState,
): Promise<void> {
  await writeRecordsState(ctx, LEGISTAR_CLIENTS_STATE_KEY, [state], LegistarClientsStateSchema);
}
