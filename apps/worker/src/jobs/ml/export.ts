import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newId } from '@citizenrun/shared';
import { exportGroupKey } from '@citizenrun/shared/crypto';
import type { JobContext } from '../../context.ts';
import { putObject } from '../../lib/bucket-ops.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import {
  writeEaseFile,
  writeMatcherFile,
  writeSearchFile,
  writeVotesFile,
} from './export-civic.ts';
import { writeFeedFile } from './export-feed.ts';
import {
  ML_LATEST_KEY,
  buildManifest,
  buildPointer,
  deleteOldExports,
  exportPrefix,
  putJson,
} from './export-manifest.ts';
import { createNdjsonGzWriter } from './export-writer.ts';
import type { ExportFileName, FinishedFile, NdjsonGzWriter } from './export-writer.ts';

// J-ml.export: the weekly training export. Every user, snapshot and session is replaced by a group
// id under a key salted fresh for the run; the salt and the key are wiped when the run ends, so no
// group id can be tied to a user or to another week's export (CTL-07, INV-08).

const SALT_BYTES = 32; // CTL-07

// Writes one file in `dir` through `fill`; the file is closed whether `fill` succeeds or not.
async function writeExportFile(
  dir: string,
  name: ExportFileName,
  fill: (writer: NdjsonGzWriter) => Promise<number>,
): Promise<FinishedFile> {
  const writer = createNdjsonGzWriter(dir, name);
  try {
    await fill(writer);
  } catch (error) {
    await writer.finish().catch(() => undefined);
    throw error;
  }
  return writer.finish();
}

// Uploads a finished file from disk; no database connection is held meanwhile. The file is closed
// even when the store fails before reading it.
async function uploadFile(ctx: JobContext, prefix: string, file: FinishedFile): Promise<void> {
  const body = createReadStream(file.path);
  try {
    await putObject(
      ctx.storage.data,
      `${prefix}${file.name}`,
      body,
      { contentType: 'application/gzip', contentLength: file.bytes },
      ctx.signal,
    );
  } finally {
    body.destroy();
  }
}

/** The job with an injectable salt source; production draws 32 random bytes per run (CTL-07). */
export function createMlExportJob(drawSalt: () => Uint8Array): JobDefinition<'ml.export'> {
  return {
    name: 'ml.export',
    queue: QUEUE_OPTIONS['ml.export'].queue,
    work: QUEUE_OPTIONS['ml.export'].work,
    async handle(_payload, ctx) {
      const salt = drawSalt();
      let groupKey: Uint8Array | null = null;
      let dir: string | null = null;
      try {
        groupKey = exportGroupKey(ctx.keys, salt);
        const key = groupKey;
        const exportId = newId();
        const createdAt = ctx.now();
        const prefix = exportPrefix(exportId);
        dir = await mkdtemp(join(tmpdir(), 'ml-export-'));
        const folder = dir;

        const files: FinishedFile[] = [
          await writeExportFile(folder, 'feed.ndjson.gz', (writer) =>
            writeFeedFile(ctx, writer, key),
          ),
          await writeExportFile(folder, 'votes.ndjson.gz', (writer) => writeVotesFile(ctx, writer)),
          await writeExportFile(folder, 'ease.ndjson.gz', (writer) => writeEaseFile(ctx, writer)),
          await writeExportFile(folder, 'matcher.ndjson.gz', (writer) =>
            writeMatcherFile(ctx, writer),
          ),
          await writeExportFile(folder, 'search.ndjson.gz', (writer) =>
            writeSearchFile(ctx, writer),
          ),
        ];

        for (const file of files) {
          await uploadFile(ctx, prefix, file);
        }
        const manifest = buildManifest(
          exportId,
          createdAt,
          ctx.env.RAILWAY_GIT_COMMIT_SHA ?? null,
          files,
        );
        await putJson(ctx.storage.data, `${prefix}manifest.json`, manifest, ctx.signal);
        // Last, so a run that fails earlier leaves the previous pointer in place.
        await putJson(ctx.storage.data, ML_LATEST_KEY, buildPointer(manifest), ctx.signal);

        const deletedObjects = await deleteOldExports(ctx.storage.data, prefix);
        const rows = new Map(files.map((file) => [file.name, file.rows]));
        ctx.log.info('ml.export.done', {
          exportId,
          feedRows: rows.get('feed.ndjson.gz') ?? 0,
          votesRows: rows.get('votes.ndjson.gz') ?? 0,
          easeRows: rows.get('ease.ndjson.gz') ?? 0,
          matcherRows: rows.get('matcher.ndjson.gz') ?? 0,
          searchRows: rows.get('search.ndjson.gz') ?? 0,
          deletedObjects,
        });
      } finally {
        salt.fill(0);
        groupKey?.fill(0);
        if (dir !== null) {
          await rm(dir, { recursive: true, force: true });
        }
      }
    },
  };
}

/** J-ml.export with 32 fresh random bytes of salt per run. */
export const mlExportJob: JobDefinition<'ml.export'> = createMlExportJob(
  () => new Uint8Array(randomBytes(SALT_BYTES)),
);
