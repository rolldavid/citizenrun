import {
  BLOCKER_KINDS,
  BLOCKER_STATUSES,
  BlockerKindSchema,
  BlockerStatusSchema,
  newId,
} from '@citizenrun/shared';
import type {
  BlockerKind,
  BlockerStatus,
  OpsSnapshot,
  OwnerUploadContentType,
  RunRecord,
} from '@citizenrun/shared';
import { and, desc, eq, getTableColumns, gte, inArray, sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import type { Db, Tx } from './client.ts';
import {
  dataBlockers,
  dataOpsRuns,
  dataOpsSnapshots,
  dataOwnerUploads,
} from './schema/data-ops.ts';
import type {
  DataBlockerRow,
  DataOpsRunRow,
  DataOpsSnapshotRow,
  DataOwnerUploadRow,
} from './schema/data-ops.ts';

// The statements over the data operations tables that the worker and the admin service share
// (D-986): the hourly ingest of the ops snapshot and run records, the blocker list and its status,
// the owner's uploads and the weekly digest's facts. Logs nothing; a refusal throws.

type Queryable = Db | Tx;

/** Rows one insert statement sends. */
const INSERT_BATCH = 500;
const DAY_MS = 86_400_000;

/** The most blockers one page of the list holds (E-ADM-63). */
export const BLOCKERS_PAGE_MAX = 100;
/** `cleared: 'recent'` adds the blockers cleared within this many days (E-ADM-63). */
export const BLOCKERS_CLEARED_RECENT_DAYS = 7;

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    out.push(items.slice(start, start + size));
  }
  return out;
}

function instant(at: Date): SQL {
  return sql`${at.toISOString()}::timestamptz`;
}

// The display order of a kind or a status as a 0-based rank, computed in SQL from the constants.
function rankOf(column: SQL, values: readonly string[]): SQL {
  const cases = values.map((value, rank) => sql`when ${value} then ${rank}::int`);
  return sql`(case ${column} ${sql.join(cases, sql` `)} end)`;
}

const KIND_RANK = rankOf(sql`${dataBlockers.kind}`, BLOCKER_KINDS);
const STATUS_RANK = rankOf(sql`${dataBlockers.status}`, BLOCKER_STATUSES);

// ---------------------------------------------------------------------------------------------
// J-data-ops.ingest

/** The newest stored snapshot's `generated_at`, or null when none is stored. */
export async function newestSnapshotAt(db: Queryable): Promise<Date | null> {
  // index: data_ops_snapshots_generated_key
  const [row] = await db
    .select({ at: dataOpsSnapshots.generatedAt })
    .from(dataOpsSnapshots)
    .orderBy(desc(dataOpsSnapshots.generatedAt))
    .limit(1);
  return row?.at ?? null;
}

/** The newest stored snapshot, or null when none is stored. */
export async function newestSnapshot(db: Queryable): Promise<DataOpsSnapshotRow | null> {
  // index: data_ops_snapshots_generated_key
  const [row] = await db
    .select()
    .from(dataOpsSnapshots)
    .orderBy(desc(dataOpsSnapshots.generatedAt))
    .limit(1);
  return row ?? null;
}

/** What one snapshot's ingest changed. */
export type IngestSnapshotResult = {
  snapshotId: string;
  /** The blockers the snapshot lists. */
  blockers: number;
  /** Keys seen for the first time. */
  added: number;
  /** Uncleared blockers the snapshot no longer lists, now cleared. */
  cleared: number;
  /** Owner-file blockers the system moved to `received` or `loaded` (ruling R2). */
  received: number;
  loaded: number;
};

/**
 * Stores one ops snapshot and applies it to the blockers, in the caller's transaction, when
 * `generatedAt` is newer than every stored snapshot; null (and nothing written) otherwise. Each
 * listed blocker is upserted: a new key takes `first_seen_at = generatedAt` and status `open`
 * (`closed` with `status_set_at` when the snapshot marks its item closed); every key takes
 * `last_seen_at = generatedAt`, its kind, state, ids, title and detail, and `cleared_at = null`.
 * The status columns of a known key are never touched here. Every uncleared blocker the
 * snapshot no longer lists gets `cleared_at = generatedAt`. Then ruling R2's automatic statuses:
 * `received` on an owner-file blocker whose save was matched, from `open` or `emailed`; `loaded`
 * on one whose save was seeded, from `open`, `emailed` or `received`. Never moves a status back
 * and never touches `closed`.
 */
export async function ingestSnapshot(
  tx: Tx,
  snapshot: OpsSnapshot,
  generatedAt: Date,
): Promise<IngestSnapshotResult | null> {
  const newest = await newestSnapshotAt(tx);
  if (newest !== null && newest.getTime() >= generatedAt.getTime()) {
    return null;
  }
  const snapshotId = newId();
  const stored = await tx
    .insert(dataOpsSnapshots)
    .values({ id: snapshotId, generatedAt, body: snapshot })
    .onConflictDoNothing({ target: dataOpsSnapshots.generatedAt })
    .returning({ id: dataOpsSnapshots.id });
  if (stored.length === 0) {
    return null;
  }

  let added = 0;
  for (const batch of chunks(snapshot.blockers, INSERT_BATCH)) {
    const rows = await tx
      .insert(dataBlockers)
      .values(
        batch.map((blocker) => {
          const closed = blocker.auto_status === 'closed';
          return {
            key: blocker.key,
            kind: blocker.kind,
            state: blocker.state,
            sourceId: blocker.source_id,
            host: blocker.host,
            itemId: blocker.item_id,
            title: blocker.title,
            detail: blocker,
            firstSeenAt: generatedAt,
            lastSeenAt: generatedAt,
            clearedAt: null,
            status: closed ? 'closed' : 'open',
            statusSetAt: closed ? generatedAt : null,
          };
        }),
      )
      .onConflictDoUpdate({
        target: dataBlockers.key,
        set: {
          kind: sql`excluded.kind`,
          state: sql`excluded.state`,
          sourceId: sql`excluded.source_id`,
          host: sql`excluded.host`,
          itemId: sql`excluded.item_id`,
          title: sql`excluded.title`,
          detail: sql`excluded.detail`,
          lastSeenAt: sql`excluded.last_seen_at`,
          clearedAt: sql`null`,
        },
      })
      // A row inserted by this statement has no deleting transaction id.
      .returning({ inserted: sql<boolean>`(xmax = 0)` });
    added += rows.filter((row) => row.inserted).length;
  }

  const keys = snapshot.blockers.map((blocker) => blocker.key);
  const notListed = keys.length === 0 ? sql`true` : sql`${dataBlockers.key} not in ${keys}`;
  const cleared = await tx
    .update(dataBlockers)
    .set({ clearedAt: generatedAt })
    .where(and(sql`${dataBlockers.clearedAt} is null`, notListed))
    .returning({ key: dataBlockers.key });

  const ownerKeys = (status: 'received' | 'loaded'): string[] =>
    snapshot.blockers
      .filter((blocker) => blocker.kind === 'owner_file' && blocker.auto_status === status)
      .map((blocker) => blocker.key);
  const received = await automaticStatus(tx, ownerKeys('received'), 'received', generatedAt, [
    'open',
    'emailed',
  ]);
  const loaded = await automaticStatus(tx, ownerKeys('loaded'), 'loaded', generatedAt, [
    'open',
    'emailed',
    'received',
  ]);
  return {
    snapshotId,
    blockers: snapshot.blockers.length,
    added,
    cleared: cleared.length,
    received,
    loaded,
  };
}

// Ruling R2: the system moves a status forward only, from the listed ones, and records itself as
// the setter (a null `status_set_by` beside a `status_set_at`).
async function automaticStatus(
  tx: Tx,
  keys: readonly string[],
  status: 'received' | 'loaded',
  at: Date,
  from: readonly BlockerStatus[],
): Promise<number> {
  let changed = 0;
  for (const batch of chunks(keys, INSERT_BATCH)) {
    const rows = await tx
      .update(dataBlockers)
      .set({ status, statusSetAt: at, statusSetBy: null })
      .where(
        and(
          inArray(dataBlockers.key, batch),
          eq(dataBlockers.kind, 'owner_file'),
          inArray(dataBlockers.status, [...from]),
        ),
      )
      .returning({ key: dataBlockers.key });
    changed += rows.length;
  }
  return changed;
}

/** The record ids among `recordIds` that are already stored. */
export async function knownRunRecordIds(
  db: Queryable,
  recordIds: readonly string[],
): Promise<Set<string>> {
  const known = new Set<string>();
  for (const batch of chunks(recordIds, INSERT_BATCH)) {
    // index: data_ops_runs_record_key
    const rows = await db
      .select({ recordId: dataOpsRuns.recordId })
      .from(dataOpsRuns)
      .where(inArray(dataOpsRuns.recordId, batch));
    for (const row of rows) {
      known.add(row.recordId);
    }
  }
  return known;
}

/** Stores each run record not stored yet (`on conflict (record_id) do nothing`); returns the rows added. */
export async function insertRunRecords(
  db: Queryable,
  records: readonly RunRecord[],
): Promise<number> {
  let added = 0;
  for (const batch of chunks(records, INSERT_BATCH)) {
    const rows = await db
      .insert(dataOpsRuns)
      .values(
        batch.map((record) => ({
          id: newId(),
          recordId: record.record_id,
          runId: record.run_id,
          workflow: record.workflow,
          job: record.job,
          trigger: record.trigger,
          command: record.command,
          scope: record.scope,
          startedAt: new Date(record.started_at),
          finishedAt: new Date(record.finished_at),
          outcome: record.outcome,
          exitCode: record.exit_code,
          errorClass: record.error_class,
          counts: record.counts,
        })),
      )
      .onConflictDoNothing({ target: dataOpsRuns.recordId })
      .returning({ id: dataOpsRuns.id });
    added += rows.length;
  }
  return added;
}

// ---------------------------------------------------------------------------------------------
// The admin service's reads and writes (E-ADM-62 to E-ADM-67)

/** Every run record that started at or after `since`, newest first. */
export async function listScheduleRuns(db: Queryable, since: Date): Promise<DataOpsRunRow[]> {
  // index: data_ops_runs_started
  return db
    .select()
    .from(dataOpsRuns)
    .where(gte(dataOpsRuns.startedAt, since))
    .orderBy(desc(dataOpsRuns.startedAt), desc(dataOpsRuns.id));
}

/** E-ADM-63's filters; null leaves a column unfiltered. */
export type BlockerListFilter = {
  kind: BlockerKind | null;
  state: string | null;
  status: BlockerStatus | null;
  /** `false`: uncleared blockers only; `recent`: also those cleared in the last 7 days. */
  cleared: 'false' | 'recent';
};

/** The position after the last row of a page, in the list's order. */
export type BlockerCursor = {
  kind: BlockerKind;
  status: BlockerStatus;
  state: string | null;
  title: string;
  key: string;
};

/** A blocker row of the list, with the owner's uploads not yet copied or failed. */
export type BlockerListRow = DataBlockerRow & { uploadsWaiting: number };

const STATE_MISSING = sql`(${dataBlockers.state} is null)`;
const STATE_TEXT = sql`coalesce(${dataBlockers.state}, '')`;
const UPLOADS_WAITING = sql<number>`(select count(*)::int from data_owner_uploads u
  where u.blocker_key = ${dataBlockers.key} and u.copied_at is null and u.failed_reason is null)`;

/**
 * One page of blockers (E-ADM-63), ordered by kind (owner_file, policy, technical,
 * missing_reader, unreachable), status (open, emailed, received, loaded, closed), state (a
 * blocker with no state last), title and key; at most `limit` rows (1 to BLOCKERS_PAGE_MAX), and
 * the cursor of the next page or null. `now` bounds `cleared: 'recent'`.
 */
export async function listBlockers(
  db: Queryable,
  filter: BlockerListFilter,
  cursor: BlockerCursor | null,
  limit: number,
  now: Date = new Date(),
): Promise<{ rows: BlockerListRow[]; next: BlockerCursor | null }> {
  if (!Number.isInteger(limit) || limit < 1 || limit > BLOCKERS_PAGE_MAX) {
    throw new RangeError('limit out of range');
  }
  const conditions: SQL[] = [];
  if (filter.kind !== null) {
    conditions.push(sql`${dataBlockers.kind} = ${filter.kind}`);
  }
  if (filter.state !== null) {
    conditions.push(sql`${dataBlockers.state} = ${filter.state}`);
  }
  if (filter.status !== null) {
    conditions.push(sql`${dataBlockers.status} = ${filter.status}`);
  }
  conditions.push(
    filter.cleared === 'recent'
      ? sql`(${dataBlockers.clearedAt} is null or ${dataBlockers.clearedAt} >= ${instant(
          new Date(now.getTime() - BLOCKERS_CLEARED_RECENT_DAYS * DAY_MS),
        )})`
      : sql`${dataBlockers.clearedAt} is null`,
  );
  if (cursor !== null) {
    const kindRank = BLOCKER_KINDS.indexOf(cursor.kind);
    const statusRank = BLOCKER_STATUSES.indexOf(cursor.status);
    conditions.push(
      sql`(${KIND_RANK}, ${STATUS_RANK}, ${STATE_MISSING}, ${STATE_TEXT}, ${dataBlockers.title}, ${dataBlockers.key})
          > (${kindRank}::int, ${statusRank}::int, ${cursor.state === null}::boolean,
             ${cursor.state ?? ''}::text, ${cursor.title}::text, ${cursor.key}::text)`,
    );
  }
  // index: data_blockers_open serves the default filter; the table holds at most a few
  // thousand rows.
  const rows = await db
    .select({ ...getTableColumns(dataBlockers), uploadsWaiting: UPLOADS_WAITING })
    .from(dataBlockers)
    .where(and(...conditions))
    .orderBy(
      KIND_RANK,
      STATUS_RANK,
      STATE_MISSING,
      STATE_TEXT,
      dataBlockers.title,
      dataBlockers.key,
    )
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const next =
    rows.length > limit && last !== undefined
      ? {
          kind: BlockerKindSchema.parse(last.kind),
          status: BlockerStatusSchema.parse(last.status),
          state: last.state,
          title: last.title,
          key: last.key,
        }
      : null;
  return { rows: page, next };
}

/** One blocker by its key, or null. */
export async function getBlocker(db: Queryable, key: string): Promise<DataBlockerRow | null> {
  // index: data_blockers_pkey
  const [row] = await db.select().from(dataBlockers).where(eq(dataBlockers.key, key)).limit(1);
  return row ?? null;
}

/** The status columns E-ADM-65 changes, as the audit row records them. */
export type BlockerStatusValues = {
  status: BlockerStatus;
  emailedOn: string | null;
  note: string | null;
};

function statusValues(row: DataBlockerRow): BlockerStatusValues {
  return {
    status: BlockerStatusSchema.parse(row.status),
    emailedOn: row.emailedOn,
    note: row.statusNote,
  };
}

/**
 * E-ADM-65's write, in the caller's transaction: locks the blocker, and when its status is
 * `expectedStatus` sets the status, `status_set_at = now` and `status_set_by = adminId`;
 * `emailedOn` and `note` replace the stored values when given (null clears) and keep them when
 * left out. Returns the values before and after, `'stale'` (and changes nothing) when the stored
 * status is not `expectedStatus`, and null when no blocker has the key. The emailed check of
 * T-data_blockers refuses `emailed` with no date.
 */
export async function setBlockerStatus(
  tx: Tx,
  input: {
    key: string;
    status: BlockerStatus;
    expectedStatus: BlockerStatus;
    emailedOn?: string | null;
    note?: string | null;
    adminId: string;
    now: Date;
  },
): Promise<{ before: BlockerStatusValues; after: BlockerStatusValues } | 'stale' | null> {
  // index: data_blockers_pkey
  const [row] = await tx
    .select()
    .from(dataBlockers)
    .where(eq(dataBlockers.key, input.key))
    .for('update');
  if (row === undefined) {
    return null;
  }
  if (row.status !== input.expectedStatus) {
    return 'stale';
  }
  const [updated] = await tx
    .update(dataBlockers)
    .set({
      status: input.status,
      ...(input.emailedOn === undefined ? {} : { emailedOn: input.emailedOn }),
      ...(input.note === undefined ? {} : { statusNote: input.note }),
      statusSetAt: input.now,
      statusSetBy: input.adminId,
    })
    .where(eq(dataBlockers.key, input.key))
    .returning();
  if (updated === undefined) {
    return null;
  }
  return { before: statusValues(row), after: statusValues(updated) };
}

/** Records an upload E-ADM-66 signed, in the caller's transaction; returns the row. */
export async function insertOwnerUpload(
  tx: Tx,
  input: {
    id: string;
    blockerKey: string | null;
    folder: string;
    fileName: string;
    contentType: OwnerUploadContentType;
    declaredBytes: number;
    mediaKey: string;
    uploadedBy: string | null;
    now: Date;
  },
): Promise<DataOwnerUploadRow> {
  const [row] = await tx
    .insert(dataOwnerUploads)
    .values({
      id: input.id,
      blockerKey: input.blockerKey,
      folder: input.folder,
      fileName: input.fileName,
      contentType: input.contentType,
      declaredBytes: input.declaredBytes,
      mediaKey: input.mediaKey,
      uploadedBy: input.uploadedBy,
      createdAt: input.now,
    })
    .returning();
  if (row === undefined) {
    throw new Error('The upload row was not stored.');
  }
  return row;
}

/** One upload by its id, or null. */
export async function getOwnerUpload(
  db: Queryable,
  id: string,
): Promise<DataOwnerUploadRow | null> {
  // index: data_owner_uploads_pkey
  const [row] = await db
    .select()
    .from(dataOwnerUploads)
    .where(eq(dataOwnerUploads.id, id))
    .limit(1);
  return row ?? null;
}

/**
 * E-ADM-67's write: sets `completed_at = now` on an upload not completed yet. Returns the row and
 * whether this call completed it (false for a second call, which changes nothing); null when no
 * upload has the id.
 */
export async function completeOwnerUpload(
  tx: Tx,
  id: string,
  now: Date,
): Promise<{ row: DataOwnerUploadRow; completed: boolean } | null> {
  const [updated] = await tx
    .update(dataOwnerUploads)
    .set({ completedAt: now })
    .where(and(eq(dataOwnerUploads.id, id), sql`${dataOwnerUploads.completedAt} is null`))
    .returning();
  if (updated !== undefined) {
    return { row: updated, completed: true };
  }
  const row = await getOwnerUpload(tx, id);
  return row === null ? null : { row, completed: false };
}

/** The uploads of one blocker, newest first. */
export async function listUploadsFor(
  db: Queryable,
  blockerKey: string,
): Promise<DataOwnerUploadRow[]> {
  // index: none; the table holds the owner's own uploads only
  return db
    .select()
    .from(dataOwnerUploads)
    .where(eq(dataOwnerUploads.blockerKey, blockerKey))
    .orderBy(desc(dataOwnerUploads.createdAt), desc(dataOwnerUploads.id));
}

/** J-data-ops.save-copy's success: the copy columns, set once. Returns whether the row changed. */
export async function markUploadCopied(
  db: Queryable,
  input: { id: string; dataKey: string; sha256: string; bytes: number; now: Date },
): Promise<boolean> {
  const rows = await db
    .update(dataOwnerUploads)
    .set({ copiedAt: input.now, dataKey: input.dataKey, sha256: input.sha256, bytes: input.bytes })
    .where(
      and(
        eq(dataOwnerUploads.id, input.id),
        sql`${dataOwnerUploads.copiedAt} is null and ${dataOwnerUploads.failedReason} is null`,
      ),
    )
    .returning({ id: dataOwnerUploads.id });
  return rows.length === 1;
}

/** Sets an upload's `failed_reason` unless it was copied or failed already. Returns whether it changed. */
export async function markUploadFailed(
  db: Queryable,
  id: string,
  reason: 'missing' | 'too_large' | 'copy_failed' | 'abandoned',
): Promise<boolean> {
  const rows = await db
    .update(dataOwnerUploads)
    .set({ failedReason: reason })
    .where(
      and(
        eq(dataOwnerUploads.id, id),
        sql`${dataOwnerUploads.copiedAt} is null and ${dataOwnerUploads.failedReason} is null`,
      ),
    )
    .returning({ id: dataOwnerUploads.id });
  return rows.length === 1;
}

// ---------------------------------------------------------------------------------------------
// J-data-ops.digest

/** A blocker as a digest line names it. */
export type DigestBlocker = { kind: BlockerKind; state: string | null; title: string };

/** At most `limit` rows of a section, and how many the section holds in all. */
export type DigestSection<T> = { total: number; rows: T[] };

/** The table facts of one week's digest. */
export type DataDigestFacts = {
  /** Blockers first seen at or after `since`. */
  newBlockers: DigestSection<DigestBlocker>;
  /** Blockers cleared at or after `since`. */
  cleared: DigestSection<DigestBlocker>;
  /** Uncleared owner-file blockers by status; the rows are those still waiting, open first. */
  owner: {
    open: number;
    emailed: number;
    received: number;
    rows: (DigestBlocker & { status: BlockerStatus })[];
  };
  /** The ids of the uploads copied into `data` at or after `since`. */
  uploadsCopied: string[];
};

function digestBlocker(row: { kind: string; state: string | null; title: string }): DigestBlocker {
  return { kind: BlockerKindSchema.parse(row.kind), state: row.state, title: row.title };
}

/**
 * The digest's facts from the tables since `since`, each section with at most `limit` rows in
 * the list's order (kind, state, title; owner items by status first).
 */
export async function dataDigestFacts(
  db: Queryable,
  since: Date,
  limit: number,
): Promise<DataDigestFacts> {
  const order = [KIND_RANK, STATE_MISSING, STATE_TEXT, dataBlockers.title, dataBlockers.key];
  const columns = { kind: dataBlockers.kind, state: dataBlockers.state, title: dataBlockers.title };
  const section = async (condition: SQL): Promise<DigestSection<DigestBlocker>> => {
    // index: none; the table holds at most a few thousand rows
    const [counted] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(dataBlockers)
      .where(condition);
    const rows = await db
      .select(columns)
      .from(dataBlockers)
      .where(condition)
      .orderBy(...order)
      .limit(limit);
    return { total: counted?.n ?? 0, rows: rows.map(digestBlocker) };
  };
  const newBlockers = await section(sql`${dataBlockers.firstSeenAt} >= ${instant(since)}`);
  const cleared = await section(sql`${dataBlockers.clearedAt} >= ${instant(since)}`);

  const waiting = sql`${dataBlockers.kind} = 'owner_file' and ${dataBlockers.clearedAt} is null`;
  // index: data_blockers_open
  const counts = await db
    .select({ status: dataBlockers.status, n: sql<number>`count(*)::int` })
    .from(dataBlockers)
    .where(waiting)
    .groupBy(dataBlockers.status);
  const countOf = (status: BlockerStatus): number =>
    counts.find((row) => row.status === status)?.n ?? 0;
  const ownerRows = await db
    .select({ ...columns, status: dataBlockers.status })
    .from(dataBlockers)
    .where(and(waiting, inArray(dataBlockers.status, ['open', 'emailed', 'received'])))
    .orderBy(STATUS_RANK, ...order)
    .limit(limit);

  // index: none; the table holds the owner's own uploads only
  const copied = await db
    .select({ id: dataOwnerUploads.id })
    .from(dataOwnerUploads)
    .where(gte(dataOwnerUploads.copiedAt, since))
    .orderBy(dataOwnerUploads.copiedAt);

  return {
    newBlockers,
    cleared,
    owner: {
      open: countOf('open'),
      emailed: countOf('emailed'),
      received: countOf('received'),
      rows: ownerRows.map((row) => ({
        ...digestBlocker(row),
        status: BlockerStatusSchema.parse(row.status),
      })),
    },
    uploadsCopied: copied.map((row) => row.id),
  };
}
