// Saves one public record as a fixture, by hand on the owner's machine (D-562):
//   pnpm --filter @citizenrun/pipeline exec tsx testing/records-capture-cli.ts --url <url> --dest <path>
//     [--keep-column <name> --keep-values <v1,v2>]
// Without --keep-column the body is stored unchanged; with it, the CSV header and the rows whose
// column holds one of the values, byte for byte. The request goes through the pipeline's fetcher
// with every crawl-policy rule; the class is the host registry's, else `crawl`.
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLogger } from '@citizenrun/shared';
import { defaultCliDeps } from '../cli.ts';
import { loadEnv } from '../env.ts';
import { createDataBucket, dataBucketConfig } from '../lib/bucket.ts';
import { RECORD_HOST_CLASSES } from '../lib/fetch/hosts.ts';
import type { FetchClass } from '../lib/fetch/types.ts';
import { createRunContext } from '../lib/runner.ts';
import { RecordCaptureError, captureCsvExcerpt, captureRecordFixture } from './records-capture.ts';

const USAGE =
  'usage: records-capture-cli.ts --url <url> --dest <path> [--keep-column <name> --keep-values <v1,v2>]';
const FLAGS: ReadonlySet<string> = new Set(['url', 'dest', 'keep-column', 'keep-values']);

export type RecordCaptureArgs = {
  readonly url: string;
  readonly dest: string;
  readonly keep: { readonly column: string; readonly values: readonly string[] } | null;
};

/** Parses the command line; null for a line the tool cannot run. */
export function parseRecordCaptureArgs(argv: readonly string[]): RecordCaptureArgs | null {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i] ?? '';
    const value = argv[i + 1];
    if (!name.startsWith('--') || value === undefined || value === '') {
      return null;
    }
    const flag = name.slice(2);
    if (!FLAGS.has(flag) || flags.has(flag)) {
      return null;
    }
    flags.set(flag, value);
  }
  const url = flags.get('url');
  const dest = flags.get('dest');
  const column = flags.get('keep-column');
  const values = flags.get('keep-values');
  if (
    url === undefined ||
    dest === undefined ||
    (column === undefined) !== (values === undefined)
  ) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') {
    return null;
  }
  const list = values?.split(',').filter((value) => value !== '') ?? [];
  if (column !== undefined && list.length === 0) {
    return null;
  }
  return {
    url,
    dest,
    keep: column === undefined ? null : { column, values: list },
  };
}

/** The fetch class of a URL's host: the host registry's, else `crawl` (as the daily crawl reads it). */
export function classForUrl(url: string): FetchClass {
  return RECORD_HOST_CLASSES[new URL(url).hostname.toLowerCase()] ?? 'crawl';
}

/** `rollnumber is 323 or 324`. */
export function filterWords(column: string, values: readonly string[]): string {
  const quoted =
    values.length <= 1
      ? (values[0] ?? '')
      : `${values.slice(0, -1).join(', ')} or ${values.at(-1) ?? ''}`;
  return `${column} is ${quoted}`;
}

/** Runs one capture: 0 when the file is saved, 1 when the answer is not saved, 2 for a bad line. */
export async function runRecordCapture(argv: readonly string[]): Promise<number> {
  const args = parseRecordCaptureArgs(argv);
  if (args === null) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const env = loadEnv();
  const log = createLogger({ service: 'pipeline', level: env.LOG_LEVEL });
  const bucket = createDataBucket(dataBucketConfig(env), { dryRun: false, log });
  const fetcher = await defaultCliDeps().makeFetcher(env, bucket, log);
  if (fetcher === null) {
    process.stderr.write('the fetcher refused to start\n');
    return 2;
  }
  const ctx = createRunContext({ env, now: new Date(), bucket, fetcher, log });
  const dest = resolve(args.dest);
  const cls = classForUrl(args.url);
  try {
    if (args.keep === null) {
      const saved = await captureRecordFixture(ctx, { url: args.url, class: cls, dest });
      process.stdout.write(
        `saved ${args.dest}: ${String(saved.bytes)} bytes, sha256 ${saved.sha256}\n`,
      );
    } else {
      const { column, values } = args.keep;
      const wanted = new Set(values);
      const saved = await captureCsvExcerpt(ctx, {
        url: args.url,
        class: cls,
        dest,
        keep: (row) => wanted.has(row[column] ?? ''),
        filter: filterWords(column, values),
      });
      process.stdout.write(
        `saved ${args.dest}: ${String(saved.rowsKept)} rows kept, original sha256 ${saved.originalSha256}\n`,
      );
    }
  } catch (error) {
    if (error instanceof RecordCaptureError) {
      process.stderr.write(`${error.message}\n`);
      return 1;
    }
    throw error;
  }
  return 0;
}

const entryPoint = process.argv[1];
if (entryPoint !== undefined && realpathSync(entryPoint) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runRecordCapture(process.argv.slice(2));
}
