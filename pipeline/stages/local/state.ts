// PIPE-local-bodies: one Legistar client's state between runs, at
// `pipeline-state/legistar/<client>.json`: the main body, the office records and events of that
// body, the change-detection instants and the dates of the last reads. No contact field is kept,
// and no person's name beyond each record's `personName`, which the people file holds anyway.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError } from '../../lib/bucket.ts';
import { LEGISTAR_CLIENT_NAME } from '../../lib/data-files-local.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { LegistarEvent, LegistarOfficeRecord } from '../../sources/legistar-model.ts';

const DIGITS = /^[0-9]{1,15}$/;
const IdSchema = z.string().regex(DIGITS);
const ShortText = z.string().min(1).max(500);

/** The most office records and events one client's state keeps. */
export const STATE_MAX_ROWS = 20_000;

/** An office record of the main body as the state keeps it (terms are counted from these). */
export const StoredRecordSchema = z.strictObject({
  recordId: IdSchema,
  personId: IdSchema,
  personName: z.string().min(1).max(300),
  title: ShortText.nullable(),
  memberType: ShortText.nullable(),
  start: IsoDateSchema.nullable(),
  end: IsoDateSchema.nullable(),
});
export type StoredRecord = z.infer<typeof StoredRecordSchema>;

/** An event of the main body of the last 365 days as the state keeps it. */
export const StoredEventSchema = z.strictObject({
  id: IdSchema,
  date: IsoDateSchema,
  time: z.string().min(1).max(100).nullable(),
  comment: z.string().min(1).max(2000).nullable(),
  bodyName: ShortText.nullable(),
});
export type StoredEvent = z.infer<typeof StoredEventSchema>;

export const LegistarClientStateSchema = z.strictObject({
  client: z.string().regex(LEGISTAR_CLIENT_NAME),
  /** The main body (DATA-records-legistar-clients' rule); null until one is found. */
  main_body_id: IdSchema.nullable(),
  /** The day `Bodies` was last read. */
  bodies_checked_on: IsoDateSchema.nullable(),
  records: z.array(StoredRecordSchema).max(STATE_MAX_ROWS),
  /** The start of the run that last read the records: the next read asks for changes since then. */
  records_modified_since: IsoInstantSchema.nullable(),
  /** The day the records were last read whole. */
  records_full_on: IsoDateSchema.nullable(),
  events: z.array(StoredEventSchema).max(STATE_MAX_ROWS),
  events_modified_since: IsoInstantSchema.nullable(),
  events_full_on: IsoDateSchema.nullable(),
  /** The day the client was last read to the end; clients are read oldest first. */
  processed_on: IsoDateSchema.nullable(),
  /** The start of the run that last read the client to the end: the proof's `checked_at`. */
  processed_at: IsoInstantSchema.nullable(),
});
export type LegistarClientState = z.infer<typeof LegistarClientStateSchema>;

/** A client name that is not a Legistar client name; refused before any bucket key is made. */
export class LegistarClientNameError extends Error {
  override readonly name = 'LegistarClientNameError';

  constructor() {
    super('a Legistar client name is lower-case letters, digits and -');
  }
}

/** `pipeline-state/legistar/<client>.json`. */
export function clientStateKey(client: string): string {
  if (!LEGISTAR_CLIENT_NAME.test(client)) {
    throw new LegistarClientNameError();
  }
  return `pipeline-state/legistar/${client}.json`;
}

/** The state of a client never read. */
export function emptyClientState(client: string): LegistarClientState {
  clientStateKey(client);
  return {
    client,
    main_body_id: null,
    bodies_checked_on: null,
    records: [],
    records_modified_since: null,
    records_full_on: null,
    events: [],
    events_modified_since: null,
    events_full_on: null,
    processed_on: null,
    processed_at: null,
  };
}

/** The client's stored state, or the empty state when it has none or it does not parse. */
export async function readClientState(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  client: string,
): Promise<LegistarClientState> {
  const key = clientStateKey(client);
  try {
    return (await ctx.bucket.getJson(key, LegistarClientStateSchema)) ?? emptyClientState(client);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log.warn('local.state_unreadable', { client });
      return emptyClientState(client);
    }
    throw error;
  }
}

export async function writeClientState(
  ctx: Pick<RunContext, 'bucket'>,
  state: LegistarClientState,
): Promise<void> {
  await ctx.bucket.putJson(clientStateKey(state.client), state, LegistarClientStateSchema);
}

/** An office record as the state keeps it: the body id and last change are dropped. */
export function storedRecord(record: LegistarOfficeRecord): StoredRecord {
  return {
    recordId: record.recordId,
    personId: record.personId,
    personName: record.personName,
    title: record.title,
    memberType: record.memberType,
    start: record.start,
    end: record.end,
  };
}

/** An event as the state keeps it. */
export function storedEvent(event: LegistarEvent): StoredEvent {
  return {
    id: event.id,
    date: event.date,
    time: event.time,
    comment: event.comment,
    bodyName: event.bodyName,
  };
}

function numericOrder(a: string, b: string): number {
  return a.length - b.length || (a < b ? -1 : a > b ? 1 : 0);
}

/** `stored` with each of `changed` put in by id (a changed row replaces the stored one), by id. */
export function mergeById<T>(
  stored: readonly T[],
  changed: readonly T[],
  id: (row: T) => string,
): T[] {
  const byId = new Map(stored.map((row) => [id(row), row]));
  for (const row of changed) {
    byId.set(id(row), row);
  }
  return [...byId.entries()].sort(([a], [b]) => numericOrder(a, b)).map(([, row]) => row);
}

/** The clients in reading order: never read first, then the oldest `processed_on`, then by name. */
export function readingOrder<T extends { readonly client: string }>(
  clients: readonly T[],
  states: ReadonlyMap<string, LegistarClientState>,
): T[] {
  const day = (client: string) => states.get(client)?.processed_on ?? '';
  return [...clients].sort(
    (a, b) =>
      (day(a.client) < day(b.client) ? -1 : day(a.client) > day(b.client) ? 1 : 0) ||
      (a.client < b.client ? -1 : a.client > b.client ? 1 : 0),
  );
}
