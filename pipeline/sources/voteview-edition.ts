// The newest edition of a re-issued Congress dataset file (Voteview's per-Congress files and
// GovInfo's bill-status zips): a conditional request from the newest stored edition, and a new
// edition named by the answer's Last-Modified day when the file changed (PIPE-records-congress).
import { SafeUrlSchema } from '@citizenrun/shared';
import { bucketKeys } from '../lib/bucket.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  DatasetUnavailableError,
  EDITION_RECORD_FILE,
  EditionRecordSchema,
  readEditionRecord,
} from './dataset.ts';
import type { EditionRecord } from './dataset.ts';

export type EditionFile =
  | {
      readonly kind: 'ok';
      readonly key: string;
      readonly edition: string;
      /** False when the source answered 304 and the newest stored edition was reused. */
      readonly fresh: boolean;
    }
  | { readonly kind: 'not_found' };

const EDITION = /^\d{4}-\d{2}-\d{2}$/;
const HTML = /^text\/html\b/i;

/** The day of an HTTP date as YYYY-MM-DD, or null when it is not one. */
export function editionOfLastModified(lastModified: string | null): string | null {
  if (lastModified === null) return null;
  const at = Date.parse(lastModified);
  return Number.isNaN(at) ? null : new Date(at).toISOString().slice(0, 10);
}

/** The newest stored edition (YYYY-MM-DD) whose folder holds `file`; null when none does. */
export async function newestStoredEdition(
  ctx: RunContext,
  dataset: string,
  file: string,
): Promise<string | null> {
  const prefix = bucketKeys.datasetPrefix(dataset);
  let newest: string | null = null;
  for await (const info of ctx.bucket.list(prefix)) {
    const rest = info.key.slice(prefix.length).split('/');
    const [edition = '', name = ''] = rest;
    if (rest.length === 2 && name === file && EDITION.test(edition)) {
      if (newest === null || edition > newest) newest = edition;
    }
  }
  return newest;
}

/**
 * Makes sure the newest edition of `file` is in the bucket. A 304 reuses the newest stored
 * edition; a 200 stores the body under the edition of its Last-Modified day (the run's day when
 * the answer has none); a 404 is `not_found`; any other answer throws DatasetUnavailableError, so
 * the scope keeps its last good output.
 */
export async function ensureNewestEdition(
  ctx: RunContext,
  opts: {
    readonly dataset: string;
    readonly file: string;
    readonly url: string;
    readonly maxBytes: number;
  },
): Promise<EditionFile> {
  const previous = await newestStoredEdition(ctx, opts.dataset, opts.file);
  const record = previous === null ? null : await readEditionRecord(ctx, opts.dataset, previous);
  const listed = record?.files.find((entry) => entry.name === opts.file) ?? null;
  const partKey = bucketKeys.dataset(opts.dataset, ctx.today, `${opts.file}.part-${ctx.runId}`);
  let result;
  try {
    result = await ctx.fetcher.download(
      {
        url: opts.url,
        class: 'dataset',
        maxBytes: opts.maxBytes,
        ...(listed === null
          ? {}
          : { conditional: { etag: listed.etag, lastModified: listed.last_modified } }),
      },
      partKey,
    );
  } catch (error) {
    await ctx.bucket.delete([partKey]);
    throw error;
  }
  if (result.kind === 'not_modified') {
    await ctx.bucket.delete([partKey]);
    if (previous === null || record === null) {
      throw new DatasetUnavailableError(opts.dataset, 'not_modified_without_file');
    }
    return {
      kind: 'ok',
      key: bucketKeys.dataset(opts.dataset, previous, opts.file),
      edition: previous,
      fresh: false,
    };
  }
  if (result.kind !== 'ok') {
    await ctx.bucket.delete([partKey]);
    if (result.kind === 'error' && result.status === 404) {
      return { kind: 'not_found' };
    }
    throw new DatasetUnavailableError(
      opts.dataset,
      result.kind === 'error'
        ? result.reason
        : result.kind === 'challenge'
          ? 'challenge'
          : result.reason,
    );
  }
  if (HTML.test(result.contentType ?? '')) {
    await ctx.bucket.delete([partKey]);
    throw new DatasetUnavailableError(opts.dataset, 'needs_seed');
  }
  const edition = editionOfLastModified(result.lastModified) ?? ctx.today;
  const fileKey = bucketKeys.dataset(opts.dataset, edition, opts.file);
  const part = await ctx.bucket.getStream(partKey);
  if (part === null) {
    throw new DatasetUnavailableError(opts.dataset, 'part_missing');
  }
  const written = await ctx.bucket.putStream(
    fileKey,
    part.body,
    result.contentType ?? 'application/octet-stream',
  );
  await ctx.bucket.delete([partKey]);
  const existing = await readEditionRecord(ctx, opts.dataset, edition);
  const files = (existing?.files ?? []).filter((entry) => entry.name !== opts.file);
  files.push({
    name: opts.file,
    url: SafeUrlSchema.safeParse(result.finalUrl).success ? result.finalUrl : opts.url,
    sha256: written.sha256,
    bytes: written.bytes,
    etag: result.etag,
    last_modified: result.lastModified,
  });
  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const next: EditionRecord = {
    dataset: opts.dataset,
    edition,
    downloaded_on: ctx.today,
    source_url: existing?.source_url ?? opts.url,
    seeded: false,
    files,
  };
  await ctx.bucket.putJson(
    bucketKeys.dataset(opts.dataset, edition, EDITION_RECORD_FILE),
    next,
    EditionRecordSchema,
  );
  // Read back so the run's record cache holds it for the stage's `datasets` entry.
  await readEditionRecord(ctx, opts.dataset, edition);
  return { kind: 'ok', key: fileKey, edition, fresh: true };
}
