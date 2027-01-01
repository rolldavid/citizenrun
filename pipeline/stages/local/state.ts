// PIPE-local-bodies: one Legistar client's state between runs, at
// `pipeline-state/legistar/<client>.json`: the main body, the office records and events of that
// body, the change-detection instants and the dates of the last reads. No contact field is kept,
// and no person's name beyond each record's `personName`, which the people file holds anyway.
// Also the roster sources' stored reads of each state, at `pipeline-state/local-rosters/<ST>/`.
import { IsoDateSchema, IsoInstantSchema, PartySchema, SafeUrlSchema } from '@citizenrun/shared';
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

// --- the roster sources' state (PIPE-known-bodies step 3) ---

/**
 * The roster sources stage 9b reads on their own cadence: what each last read is kept per state at
 * `pipeline-state/local-rosters/<ST>/<source>.json`, so a daily run re-matches the stored reads to
 * the day's offices and reads a source again only when it is due. Only the fields the holders and
 * the facts are made from are kept; no contact field exists in any of the shapes (D-084).
 */
export const ROSTER_SOURCES = [
  'judges',
  'directories',
  'il_comptroller',
  'il_iasb',
  'special_districts',
  'tx_water',
  'co_notices',
  'co_district_sites',
  'charters',
  'elections',
  'site_candidates',
  'nyc_ed_2026',
  'ny_manhattan_democrats',
] as const;
export type RosterSource = (typeof ROSTER_SOURCES)[number];

const StateKeySchema = z.string().regex(/^[A-Z]{2}$/);
const SNAPSHOT_PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])(?:-(0[1-9]|[12]\d|3[01]))?$/;

/** A state code that is not two capital letters; refused before any bucket key is made. */
export class RosterStateError extends Error {
  override readonly name = 'RosterStateError';

  constructor() {
    super('a roster state is two capital letters');
  }
}

/** A snapshot period that is neither YYYY-MM nor YYYY-MM-DD; refused before any bucket key is made. */
export class RosterSnapshotPeriodError extends Error {
  override readonly name = 'RosterSnapshotPeriodError';

  constructor() {
    super('a roster snapshot period is YYYY-MM or YYYY-MM-DD');
  }
}

function assertSnapshotPeriod(period: string): void {
  if (!SNAPSHOT_PERIOD_PATTERN.test(period)) {
    throw new RosterSnapshotPeriodError();
  }
  if (period.length === 10) {
    const parsed = new Date(`${period}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== period) {
      throw new RosterSnapshotPeriodError();
    }
  }
}

/** `pipeline-state/local-rosters/<ST>/<source>.json`. */
export function rosterStateKey(state: string, source: RosterSource): string {
  if (!StateKeySchema.safeParse(state).success) {
    throw new RosterStateError();
  }
  return `pipeline-state/local-rosters/${state}/${source}.json`;
}

/** `pipeline-state/local-rosters-snapshots/<period>/<ST>/<source>.json`. */
export function rosterSnapshotKey(period: string, state: string, source: RosterSource): string {
  assertSnapshotPeriod(period);
  if (!StateKeySchema.safeParse(state).success) {
    throw new RosterStateError();
  }
  return `pipeline-state/local-rosters-snapshots/${period}/${state}/${source}.json`;
}

/** A roster source's stored read of one state. */
export type RosterRead<T> = {
  readonly state: string;
  readonly source: RosterSource;
  /** The day the source was last read. */
  readonly read_on: string;
  /** The start of the run that read it: the proof's `checked_at`. */
  readonly read_at: string;
  readonly payload: T;
};

function rosterReadSchema<T>(payload: z.ZodType<T>): z.ZodType<RosterRead<T>> {
  return z.strictObject({
    state: StateKeySchema,
    source: z.enum(ROSTER_SOURCES),
    read_on: IsoDateSchema,
    read_at: IsoInstantSchema,
    payload,
  });
}

const AnyRosterReadSchema = rosterReadSchema(z.unknown());

/**
 * Ensures an immutable dated snapshot exists for `read` under
 * `pipeline-state/local-rosters-snapshots/<period>/<ST>/<source>.json`.
 * Defaults `period` to the `YYYY-MM` of `read.read_on` so prior-month reads are preserved even if
 * first read after a month boundary. Returns true when a new snapshot was written, false when one
 * already existed.
 */
export async function ensureRosterSnapshot<T>(
  ctx: Pick<RunContext, 'bucket'> & Partial<Pick<RunContext, 'log'>> & { readonly today?: string },
  read: RosterRead<T>,
  period?: string,
): Promise<boolean> {
  const targetPeriod = period ?? read.read_on.slice(0, 7);
  const key = rosterSnapshotKey(targetPeriod, read.state, read.source);
  if ((await ctx.bucket.head(key)) !== null) {
    return false;
  }
  await ctx.bucket.putJson(key, read, AnyRosterReadSchema);
  ctx.log?.info('local.roster_snapshot_saved', {
    state: read.state,
    source: read.source,
    period: targetPeriod,
    read_on: read.read_on,
  });
  return true;
}

export type RosterSnapshotCounts = {
  readonly copied: number;
  readonly skipped: number;
  readonly missing: number;
};

/**
 * Copies every existing stored roster read for `states` across all `ROSTER_SOURCES` to
 * `pipeline-state/local-rosters-snapshots/<period>/<ST>/<source>.json`, skipping keys that already
 * have a snapshot for that period.
 */
export async function snapshotAllRosterStates(
  ctx: Pick<RunContext, 'bucket'> & Partial<Pick<RunContext, 'log'>>,
  states: readonly string[],
  period: string,
  options?: { readonly skipSources?: ReadonlySet<string> },
): Promise<RosterSnapshotCounts> {
  assertSnapshotPeriod(period);
  const uniqueStates = [...new Set(states)];
  for (const state of uniqueStates) {
    if (!StateKeySchema.safeParse(state).success) {
      throw new RosterStateError();
    }
  }
  const skipSources = options?.skipSources;
  let copied = 0;
  let skipped = 0;
  let missing = 0;
  for (const state of uniqueStates) {
    for (const source of ROSTER_SOURCES) {
      if (skipSources?.has(`${state}/${source}`) === true) {
        continue;
      }
      const dstKey = rosterSnapshotKey(period, state, source);
      if ((await ctx.bucket.head(dstKey)) !== null) {
        skipped += 1;
        continue;
      }
      const bytes = await ctx.bucket.getBytes(rosterStateKey(state, source));
      if (bytes === null) {
        missing += 1;
        continue;
      }
      await ctx.bucket.putBytes(dstKey, bytes, 'application/json');
      copied += 1;
    }
  }
  ctx.log?.info('local.roster_snapshots_copied', { period, copied, skipped, missing });
  return { copied, skipped, missing };
}

/** The immutable snapshot of `source` for `state` in `period`; null when absent or unreadable. */
export async function readRosterSnapshot<T>(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  period: string,
  state: string,
  source: RosterSource,
  payload: z.ZodType<T>,
): Promise<RosterRead<T> | null> {
  try {
    return await ctx.bucket.getJson(
      rosterSnapshotKey(period, state, source),
      rosterReadSchema(payload),
    );
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log.warn('local.roster_snapshot_unreadable', { state, source, period });
      return null;
    }
    throw error;
  }
}

/** The stored read of `source` for `state`; null when there is none or it does not parse. */
export async function readRosterState<T>(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  state: string,
  source: RosterSource,
  payload: z.ZodType<T>,
): Promise<RosterRead<T> | null> {
  try {
    const read = await ctx.bucket.getJson(rosterStateKey(state, source), rosterReadSchema(payload));
    if (read !== null) {
      try {
        await ensureRosterSnapshot(ctx, read);
      } catch {
        ctx.log.warn('local.roster_snapshot_failed', { state, source, read_on: read.read_on });
      }
    }
    return read;
  } catch (error) {
    if (error instanceof BucketJsonError) {
      ctx.log.warn('local.roster_state_unreadable', { state, source });
      return null;
    }
    throw error;
  }
}

export async function writeRosterState<T>(
  ctx: Pick<RunContext, 'bucket'> & Partial<Pick<RunContext, 'log'>>,
  read: RosterRead<T>,
  payload: z.ZodType<T>,
): Promise<void> {
  await ctx.bucket.putJson(
    rosterStateKey(read.state, read.source),
    read,
    rosterReadSchema(payload),
  );
  try {
    await ensureRosterSnapshot(ctx, read);
  } catch {
    ctx.log?.warn('local.roster_snapshot_failed', {
      state: read.state,
      source: read.source,
      read_on: read.read_on,
    });
  }
}

/** True when a source last read on `readOn` is due again on `today` (`days` or more later), or was never read. */
export function rosterDue(readOn: string | null, today: string, days: number): boolean {
  if (readOn === null) return true;
  const age =
    (Date.parse(`${today}T00:00:00.000Z`) - Date.parse(`${readOn}T00:00:00.000Z`)) / 86_400_000;
  return !(age < days);
}

const Text = (max: number) => z.string().min(1).max(max);
const WrittenDate = z.string().regex(/^\d{4}(?:-\d{2}(?:-\d{2})?)?$/);

/** A judge as CourtListener or a court directory records them (`JudgeRecord`). */
export const StoredJudgeSchema = z.strictObject({
  source: z.enum(['courtlistener', 'aoc']),
  courtRef: Text(200),
  personRef: Text(500),
  state: StateKeySchema,
  court: Text(300),
  officeTypeId: z.enum(['state-appellate-judge', 'trial-judge']),
  name: Text(300),
  first: Text(100).nullable(),
  middle: Text(100).nullable(),
  last: Text(150).nullable(),
  suffix: Text(20).nullable(),
  role: Text(200).nullable(),
  seatLabel: Text(100).nullable(),
  since: IsoDateSchema.nullable(),
  sinceYear: z.int().min(1700).max(2200).nullable(),
  termEnd: IsoDateSchema.nullable(),
  seatedBy: z.enum(['election', 'retention', 'appointment']).nullable(),
  memberUrl: SafeUrlSchema.nullable(),
  sourceUrl: SafeUrlSchema,
  quote: Text(2000),
});

/** The judges of a state: each from its first source, with the same judge from a second. */
export const StoredJudgesSchema = z.strictObject({
  entries: z
    .array(z.strictObject({ judge: StoredJudgeSchema, second: StoredJudgeSchema.nullable() }))
    .max(STATE_MAX_ROWS),
  counts: z.record(z.string(), z.int().min(0)),
  /** CourtListener's edition read; null when its files could not be had. */
  edition: z.string().max(40).nullable(),
});
export type StoredJudges = z.infer<typeof StoredJudgesSchema>;

/** One holder, office or unit fact of a state directory, as matching reads it (`DirectoryRow`). */
export const DirectoryHolderSchema = z.strictObject({
  // Only a vetted serving-member directory can supply an explicit party label.
  council_term: z
    .strictObject({ termEnd: IsoDateSchema, sourceUrl: SafeUrlSchema, quote: Text(400) })
    .optional(),
  roster_party: z
    .preprocess(
      (value) => (typeof value === 'string' ? value.trim().toLowerCase() : value),
      PartySchema,
    )
    .optional(),
  directory: Text(100),
  unit_key: Text(200).nullable().optional(),
  unit_name: Text(300),
  unit_county: Text(200).nullable().optional(),
  unit_kind: z
    .enum([
      'county',
      'city',
      'town',
      'village',
      'township',
      'borough',
      'municipality',
      'school_district',
      'special_district',
    ])
    .nullable(),
  office_title: Text(300).nullable(),
  body_name: Text(300).nullable(),
  seat: Text(100).nullable(),
  name: Text(300).nullable(),
  first: Text(100).nullable(),
  middle: Text(100).nullable(),
  last: Text(150).nullable(),
  suffix: z.enum(['jr', 'sr', 'ii', 'iii', 'iv', 'v', 'vi']).nullable(),
  role: Text(200).nullable(),
  term_start: WrittenDate.nullable(),
  term_end: WrittenDate.nullable(),
  term_years: z.number().positive().max(15).nullable(),
  election_month: z.int().min(1).max(12).nullable().optional(),
  election_years: z.array(z.int().min(1990).max(2100)).max(20).optional(),
  seats_by_year: z
    .record(z.string().regex(/^\d{4}$/), z.int().min(1).max(200))
    .nullable()
    .optional(),
  body_size: z.int().min(1).max(1000).nullable(),
  meeting_schedule: Text(1000).nullable(),
  unit_site: SafeUrlSchema.nullable(),
  body_page: SafeUrlSchema.nullable(),
  person_website: SafeUrlSchema.nullable().optional(),
  partial: z.boolean().optional(),
  requires_second_proof: z.boolean().optional(),
  source_url: SafeUrlSchema,
  quote: Text(4000),
  read_on: IsoDateSchema,
  first_seen_on: IsoDateSchema.optional(),
  saved_at: IsoInstantSchema.optional(),
  as_of: z.iso.date().optional(),
  /** True ONLY when the official directory explicitly states this seat is vacant (`name: null`). */
  vacant: z.literal(true).optional(),
});
export type DirectoryHolder = z.infer<typeof DirectoryHolderSchema>;

/** Every directory of the state: its rows, and how each read came out. */
export const StoredDirectoriesSchema = z.strictObject({
  // A partial run does not change the last attempted time of a skipped source.
  attempted_at: z.record(z.string(), IsoInstantSchema).optional(),
  retried_on: z.record(z.string(), IsoDateSchema).optional(),
  // Only readers with a reviewed recovery path write this. Absent on legacy data.
  reader_checks: z
    .record(
      z.string(),
      z.strictObject({
        revision: z.int().nonnegative(),
        cloud: z.boolean(),
      }),
    )
    .optional(),
  // Original successful checks for sources interrupted during this batch. Never reset on retry.
  retained_checks: z.record(z.string(), IsoInstantSchema).optional(),
  // Latest ISO date on which a directory's holder set changed (added, replaced, or removed names).
  edition_changed_on: z.record(z.string(), IsoDateSchema).optional(),
  // Per-district last-checked dates for rolling-batch Texas water district reports.
  tx_water_checked_on: z.record(z.string(), IsoDateSchema).optional(),
  // Report PDF URLs already downloaded and parsed by incremental report readers (e.g. OK SAI).
  checked_report_urls: z.record(z.string(), z.array(SafeUrlSchema).max(5_000)).optional(),
  // Old-to-new name-key transitions returned by directory readers that normalize surname-first names.
  person_key_changes: z
    .record(
      z.string(),
      z
        .array(
          z.strictObject({
            person_id: Text(100),
            old_name: Text(300),
            new_name: Text(300),
            old_name_key: Text(200),
            new_name_key: Text(200),
          }),
        )
        .max(50_000),
    )
    .optional(),
  rows: z.array(DirectoryHolderSchema).max(200_000),
  outcomes: z.record(z.string(), z.string().max(40)),
});
export type StoredDirectories = z.infer<typeof StoredDirectoriesSchema>;

/** Maximum member/home page URLs kept per candidate site entry. */
export const MAX_SITE_CANDIDATE_PAGES = 12;

/** A unit's candidate sites from the rosters, for governing-body discovery, by unit key. */
export const SiteCandidatesSchema = z.record(
  z.string().regex(/^census:\d{6}$/),
  z
    .array(
      z.strictObject({
        url: SafeUrlSchema,
        found_via: z.literal('state_directory'),
        pages: z
          .array(z.strictObject({ url: SafeUrlSchema, role: z.enum(['home', 'members']) }))
          .max(MAX_SITE_CANDIDATE_PAGES)
          .optional(),
      }),
    )
    .max(8),
);
export type SiteCandidates = z.infer<typeof SiteCandidatesSchema>;
