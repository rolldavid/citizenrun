import { deleteKeys, listKeys, putObject } from '../../lib/bucket-ops.ts';
import type { Bucket } from '../../lib/storage.ts';
import { EXPORT_FILE_NAMES } from './export-writer.ts';
import type { ExportFileName, FinishedFile } from './export-writer.ts';

// The manifest of one training export, the pointer the training package reads, and the clean-up
// of every earlier export (J-ml.export steps 7 and 8).

/** Every export lives under this prefix of the `data` bucket. */
export const ML_EXPORTS_PREFIX = 'ml/exports/';
/** The pointer to the newest export, written last. */
export const ML_LATEST_KEY = 'ml/latest.json';

/** `ml/exports/<export id>/manifest.json`. */
export type MlExportManifest = {
  export_id: string;
  created_at: string;
  window_days: 180;
  commit: string | null;
  files: { name: ExportFileName; rows: number; bytes: number; sha256: string }[];
};

/** `ml/latest.json`: the manifest's keys in the same order, then the export's prefix. */
export type MlExportPointer = MlExportManifest & { prefix: string };

/** The prefix of one export: `ml/exports/<export id>/`. */
export function exportPrefix(exportId: string): string {
  return `${ML_EXPORTS_PREFIX}${exportId}/`;
}

/**
 * The manifest of an export: the five files in EXPORT_FILE_NAMES order with their counts, lengths
 * and checksums. `commit` is the deployed commit, or null where none is known; never a stand-in.
 */
export function buildManifest(
  exportId: string,
  createdAt: Date,
  commit: string | null,
  files: readonly FinishedFile[],
): MlExportManifest {
  const byName = new Map(files.map((file) => [file.name, file]));
  return {
    export_id: exportId,
    created_at: createdAt.toISOString(),
    window_days: 180,
    commit,
    files: EXPORT_FILE_NAMES.map((name) => {
      const file = byName.get(name);
      if (file === undefined) {
        throw new Error('An export file is missing from the manifest.');
      }
      return { name, rows: file.rows, bytes: file.bytes, sha256: file.sha256 };
    }),
  };
}

/** The pointer of `manifest`: its keys in the same order, then `prefix`. */
export function buildPointer(manifest: MlExportManifest): MlExportPointer {
  return { ...manifest, prefix: exportPrefix(manifest.export_id) };
}

/** Writes `value` as JSON under `key`. */
export async function putJson(
  bucket: Bucket,
  key: string,
  value: MlExportManifest | MlExportPointer,
  signal?: AbortSignal,
): Promise<void> {
  await putObject(
    bucket,
    key,
    new TextEncoder().encode(JSON.stringify(value)),
    { contentType: 'application/json' },
    signal,
  );
}

/**
 * Deletes every object under `ml/exports/` that is not under `keepPrefix`, at most 1,000 keys per
 * delete call: the export the previous pointer named, and any folder a failed run left behind.
 * Lists everything first, so a delete never shifts a listing page. Returns the number deleted.
 */
export async function deleteOldExports(bucket: Bucket, keepPrefix: string): Promise<number> {
  if (!keepPrefix.startsWith(ML_EXPORTS_PREFIX) || !keepPrefix.endsWith('/')) {
    throw new RangeError('The prefix to keep is not an export folder.');
  }
  const old: string[] = [];
  for await (const item of listKeys(bucket, ML_EXPORTS_PREFIX)) {
    if (!item.key.startsWith(keepPrefix)) {
      old.push(item.key);
    }
  }
  return deleteKeys(bucket, old);
}
