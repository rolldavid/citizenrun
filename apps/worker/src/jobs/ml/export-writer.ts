import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import type { JobContext } from '../../context.ts';
import { RetryableJobError } from '../types.ts';

// The gzipped NDJSON files of the training export (D-290): one JSON object per line, written
// through a gzip stream to a file in the run's temporary folder, so an export never sits in memory.

/** The five files of one export, in the order J-ml.export writes them. */
export type ExportFileName =
  | 'feed.ndjson.gz'
  | 'votes.ndjson.gz'
  | 'ease.ndjson.gz'
  | 'matcher.ndjson.gz'
  | 'search.ndjson.gz';

/** The five file names, in the order they are written and listed in the manifest. */
export const EXPORT_FILE_NAMES: readonly ExportFileName[] = [
  'feed.ndjson.gz',
  'votes.ndjson.gz',
  'ease.ndjson.gz',
  'matcher.ndjson.gz',
  'search.ndjson.gz',
];

/** A closed file: its line count, compressed length and the lower-case hex SHA-256 of its bytes. */
export type FinishedFile = {
  name: ExportFileName;
  path: string;
  rows: number;
  bytes: number;
  sha256: string;
};

/** Appends lines to one file; `finish` closes it and describes it. */
export type NdjsonGzWriter = {
  write(line: Readonly<Record<string, unknown>>): Promise<void>;
  finish(): Promise<FinishedFile>;
};

/**
 * A writer of `<dir>/<name>`. Each line is `JSON.stringify(line)` and a newline; a write waits for
 * the gzip stream to drain when its buffer is full. The SHA-256 and the byte count are of the
 * compressed bytes as they reach the file.
 */
export function createNdjsonGzWriter(dir: string, name: ExportFileName): NdjsonGzWriter {
  const path = join(dir, name);
  const gzip = createGzip();
  const hash = createHash('sha256');
  let bytes = 0;
  let rows = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback): void {
      hash.update(chunk);
      bytes += chunk.length;
      callback(null, chunk);
    },
  });
  const written = pipeline(gzip, counter, createWriteStream(path));
  // Awaited in finish; a failure before then is rethrown there or by the pending write.
  written.catch(() => undefined);
  let finished: Promise<FinishedFile> | null = null;

  return {
    async write(line) {
      if (finished !== null) {
        throw new Error('The export file is already finished.');
      }
      rows += 1;
      if (!gzip.write(`${JSON.stringify(line)}\n`)) {
        await once(gzip, 'drain');
      }
    },
    finish() {
      finished ??= (async (): Promise<FinishedFile> => {
        gzip.end();
        await written;
        return { name, path, rows, bytes, sha256: hash.digest('hex') };
      })();
      return finished;
    },
  };
}

/** Rows read per query by every part of the export (J-ml.export). */
export const EXPORT_BATCH = 10_000; // J-ml.export

/** After each batch: keeps the job alive, and stops for a retry when the worker is shutting down. */
export async function afterExportBatch(ctx: JobContext): Promise<void> {
  await ctx.touch();
  if (ctx.signal.aborted) {
    throw new RetryableJobError('shutdown');
  }
}
