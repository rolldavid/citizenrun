import { dataExportAttempts, dataExports } from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import { exportIdOfKey } from '@citizenrun/shared/storage';
import { inArray } from 'drizzle-orm';
import { listKeys } from '../lib/bucket-ops.ts';
import type { Bucket } from '../lib/storage.ts';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MONTH_MS = 30 * DAY_MS;
const PREFIX = 'exports/';
const LOOKUP_BATCH = 500;

/**
 * What the database says of a file under `exports/`. Only the last four can be files nothing will
 * ever delete, and none of them is proof: what to do about one is a person's decision.
 */
export const EXPORT_FILE_KINDS = [
  /** The file of a ready export; rule H5 deletes it. */
  'ready',
  /** The file of an attempt that is written down; rule H11 deletes it unless it wins. */
  'attempt',
  /** A file of an export still queued that no attempt names: one of the version before, perhaps running. */
  'queued',
  /** A file beside an export that ended without it, or with another one. */
  'ended',
  /** A file whose export has no row any more. */
  'no_row',
  /** A name no version of the export has written. */
  'unknown_name',
] as const;

export type ExportFileKind = (typeof EXPORT_FILE_KINDS)[number];

export type ExportFileCount = {
  files: number;
  bytes: number;
  underOneDay: number;
  oneToThirtyDays: number;
  overThirtyDays: number;
  /** The age of the oldest in whole hours; null when there is none. */
  oldestHours: number | null;
};

export type ExportFileCounts = Record<ExportFileKind, ExportFileCount>;

type Listed = { key: string; size: number; lastModified: Date };

function emptyCount(): ExportFileCount {
  return {
    files: 0,
    bytes: 0,
    underOneDay: 0,
    oneToThirtyDays: 0,
    overThirtyDays: 0,
    oldestHours: null,
  };
}

async function kindsOf(db: Db, keys: readonly string[]): Promise<Map<string, ExportFileKind>> {
  const idOf = new Map(keys.map((key) => [key, exportIdOfKey(key)]));
  const ids = [...new Set([...idOf.values()].filter((id) => id !== null))];
  // Attempts before exports: an attempt that wins between the two reads is then still found.
  // index: data_export_attempts_pkey (the table holds the attempts under way and little else)
  const attempts = await db
    .select({ key: dataExportAttempts.objectKey })
    .from(dataExportAttempts)
    .where(inArray(dataExportAttempts.objectKey, [...keys]));
  const written = new Set(attempts.map((attempt) => attempt.key));
  // index: data_exports_pkey
  const rows =
    ids.length === 0
      ? []
      : await db
          .select({ id: dataExports.id, status: dataExports.status, key: dataExports.objectKey })
          .from(dataExports)
          .where(inArray(dataExports.id, ids));
  const rowOf = new Map(rows.map((row) => [row.id, row]));
  const kindOf = (key: string): ExportFileKind => {
    const id = idOf.get(key) ?? null;
    const row = id === null ? undefined : rowOf.get(id);
    if (row?.status === 'ready' && row.key === key) {
      return 'ready';
    }
    if (written.has(key)) {
      return 'attempt';
    }
    if (id === null) {
      return 'unknown_name';
    }
    if (row === undefined) {
      return 'no_row';
    }
    return row.status === 'queued' ? 'queued' : 'ended';
  };
  return new Map(keys.map((key) => [key, kindOf(key)]));
}

function add(count: ExportFileCount, file: Listed, now: Date): void {
  const age = Math.max(0, now.getTime() - file.lastModified.getTime());
  count.files += 1;
  count.bytes += file.size;
  if (age < DAY_MS) {
    count.underOneDay += 1;
  } else if (age <= MONTH_MS) {
    count.oneToThirtyDays += 1;
  } else {
    count.overThirtyDays += 1;
  }
  count.oldestHours = Math.max(count.oldestHours ?? 0, Math.floor(age / HOUR_MS));
}

/**
 * Counts the files under `exports/` by what the database says of them, with their ages. Reads only,
 * and returns numbers only: no key, no user and no export is named.
 */
export async function countExportFiles(input: {
  db: Db;
  media: Bucket;
  now: Date;
}): Promise<ExportFileCounts> {
  const { db, media, now } = input;
  const counts = Object.fromEntries(
    EXPORT_FILE_KINDS.map((kind) => [kind, emptyCount()]),
  ) as ExportFileCounts; // one entry per kind of the list the type is made from
  let batch: Listed[] = [];
  const settle = async (): Promise<void> => {
    if (batch.length === 0) {
      return;
    }
    const kinds = await kindsOf(
      db,
      batch.map((file) => file.key),
    );
    for (const file of batch) {
      add(counts[kinds.get(file.key) ?? 'unknown_name'], file, now);
    }
    batch = [];
  };
  for await (const file of listKeys(media, PREFIX)) {
    batch.push(file);
    if (batch.length === LOOKUP_BATCH) {
      await settle();
    }
  }
  await settle();
  return counts;
}
