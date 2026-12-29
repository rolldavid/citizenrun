// The daily crawl's change events (PIPE-bucket-layout, PIPE-page-selection; D-945 item 2):
// `pipeline-state/changes/<ST>/<YYYY-MM-DD>/<shard key>.ndjson.gz`, one file per state, UTC day and
// shard, written through a part key and then its final key, and read in key order from a day on.
import { Hex64Schema, IsoInstantSchema, SafeUrlSchema, StateCodeSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { NdjsonGzWriter, readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext, StateCode } from '../lib/runner.ts';

export const CRAWL_CATEGORIES = [
  'unit',
  'election_authority',
  'legislature',
  'court',
  'party',
  'finance_agency',
  'other_public',
  'governing_body',
] as const;
export type CrawlCategory = (typeof CRAWL_CATEGORIES)[number];

export const WATCHED_PAGE_KINDS = [
  'site',
  'notice',
  'calendar',
  'roster',
  'statute',
  'candidate_list_page',
  'finance',
  'minutes',
  'agenda',
  'roll_calls',
] as const;
export type WatchedPageKind = (typeof WATCHED_PAGE_KINDS)[number];

export const ChangeEventSchema = z.strictObject({
  url: SafeUrlSchema,
  host: z.string().min(1),
  state: StateCodeSchema, // the state the site serves; 'US' for a national registry entry
  site_key: z.string().min(1), // a jurisdiction source key, or `<category>:<registry key>`
  category: z.enum(CRAWL_CATEGORIES),
  page_kind: z.enum(WATCHED_PAGE_KINDS),
  kind: z.enum(['new', 'changed', 'gone']), // gone: 404 or 410 twice in a row
  previous_change_sha256: Hex64Schema.nullable(),
  change_sha256: Hex64Schema.nullable(), // null when gone
  previous_text_sha256: Hex64Schema.nullable().default(null), // prior stored cleaned text (cache/text/), null when new or absent in older events
  text_sha256: Hex64Schema.nullable(), // the stored cleaned text (cache/text/), null when gone
  observed_at: IsoInstantSchema,
  previous_checked_at: IsoInstantSchema.nullable(),
});
export type ChangeEvent = z.infer<typeof ChangeEventSchema>;
export type ChangeEventInput = z.input<typeof ChangeEventSchema>;

/** A shard key: `<ST>-<n>`, a state's sites in `n` stable host groups; it never names a host. */
export const SHARD_KEY = /^[A-Z]{2}-(0|[1-9][0-9]{0,2})$/;

/** A key argument that does not fit its pattern. */
export class ChangeEventKeyError extends Error {
  override readonly name = 'ChangeEventKeyError';
}

/** An event written into the file of another state. */
export class ChangeEventStateError extends Error {
  override readonly name = 'ChangeEventStateError';
}

const STATE = /^[A-Z]{2}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const RUN_ID = /^[A-Za-z0-9-]{1,64}$/;
const FILE_SUFFIX = '.ndjson.gz';
const NDJSON_GZ_TYPE = 'application/gzip';
const DAY_MS = 86_400_000;

function checked(value: string, pattern: RegExp, what: string): string {
  if (!pattern.test(value)) {
    throw new ChangeEventKeyError(`not a valid ${what}`);
  }
  return value;
}

function day(value: string): string {
  checked(value, DAY, 'day');
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new ChangeEventKeyError('not a valid day');
  }
  return value;
}

/** The keys of the `pipeline-state/changes/` prefix (PIPE-bucket-layout), each argument checked. */
export const changeEventKeys = Object.freeze({
  root: () => 'pipeline-state/changes/',
  statePrefix: (state: string) => `pipeline-state/changes/${checked(state, STATE, 'state code')}/`,
  dayPrefix: (state: string, d: string) =>
    `pipeline-state/changes/${checked(state, STATE, 'state code')}/${day(d)}/`,
  file: (state: string, d: string, shardKey: string) =>
    `pipeline-state/changes/${checked(state, STATE, 'state code')}/${day(d)}/${checked(shardKey, SHARD_KEY, 'shard key')}${FILE_SUFFIX}`,
});

/** True for a final change file of the day's prefix (not a part, not another object). */
function isShardFile(key: string, prefix: string): boolean {
  if (!key.startsWith(prefix) || !key.endsWith(FILE_SUFFIX)) {
    return false;
  }
  return SHARD_KEY.test(key.slice(prefix.length, key.length - FILE_SUFFIX.length));
}

/**
 * Writes the shard's events for one state and UTC day: every event validated and of `state`, the
 * NDJSON streamed to `<file>.part-<run id>`, then copied to the file's key and the part deleted, so
 * a reader never sees a half-written file. A failed write deletes the part and keeps the previous
 * file. An empty list writes an empty file: the shard ran and saw no change. In a dry run the part
 * is only counted.
 */
export async function writeChangeEvents(
  ctx: RunContext,
  state: StateCode,
  d: string,
  shardKey: string,
  events: readonly ChangeEventInput[],
): Promise<{ readonly key: string; readonly rows: number; readonly sha256: string }> {
  const key = changeEventKeys.file(state, d, shardKey);
  const rows = events.map((event) => {
    const row = ChangeEventSchema.parse(event);
    if (row.state !== state) {
      throw new ChangeEventStateError('a change event belongs to the file of its own state');
    }
    return row;
  });
  const partKey = `${key}.part-${checked(ctx.runId, RUN_ID, 'run id')}`;
  const writer = new NdjsonGzWriter();
  const fill = async () => {
    for (const row of rows) {
      writer.write(row);
      if (writer.needsDrain) {
        await writer.drained();
      }
    }
    return writer.end();
  };
  let written: { rows: number; sha256: string };
  try {
    [written] = await Promise.all([
      fill(),
      ctx.bucket.putStream(partKey, writer.readable, NDJSON_GZ_TYPE),
    ]);
    if (!ctx.bucket.dryRun) {
      const part = await ctx.bucket.getStream(partKey);
      if (part === null) {
        throw new ChangeEventKeyError('the part of a change file is missing');
      }
      await ctx.bucket.putStream(key, part.body, NDJSON_GZ_TYPE);
    }
  } finally {
    await ctx.bucket.delete([partKey]);
  }
  return { key, rows: written.rows, sha256: written.sha256 };
}

/** Every UTC day from `since` to `until`, both included; none when `since` is later. */
function daysBetween(since: string, until: string): string[] {
  const out: string[] = [];
  const end = new Date(`${day(until)}T00:00:00.000Z`).getTime();
  for (let at = new Date(`${day(since)}T00:00:00.000Z`).getTime(); at <= end; at += DAY_MS) {
    out.push(new Date(at).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * The state's change events from `since` (a UTC day, `YYYY-MM-DD`) to the run's day, both
 * included: day by day, each day's shard files in key order, each file's events in written order.
 * Parts and other objects under the prefix are skipped; a line that fails the schema throws.
 */
export async function* readChangeEvents(
  ctx: RunContext,
  state: StateCode, // a state's code, or 'US' for the national registry entries
  since: string,
): AsyncIterable<ChangeEvent> {
  for (const d of daysBetween(since, ctx.today)) {
    const prefix = changeEventKeys.dayPrefix(state, d);
    const keys: string[] = [];
    for await (const object of ctx.bucket.list(prefix)) {
      if (isShardFile(object.key, prefix)) {
        keys.push(object.key);
      }
    }
    keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    for (const key of keys) {
      const found = await ctx.bucket.getStream(key);
      if (found === null) {
        continue;
      }
      yield* readNdjsonGz(found.body, ChangeEventSchema);
    }
  }
}
