// Collected copies (PIPE-collect): a page or file an authoring stage or a dataset reader reads,
// at `collected/<source id>/<stamp>.<ext>`, with its manifest row (PIPE-browser) as the
// `.meta.json` sidecar. The bytes are untrusted: their type is read from their magic bytes, and a
// table with a voter-file column is refused and nothing is written (D-1005). A copy whose bytes are the
// source's newest copy's is not written again. Also the outcome helpers the collect run and the
// archiver's `collect` kind share.
import { createHash } from 'node:crypto';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { BrowserManifestRowSchema } from '../lib/fetch/browser-manifest.ts';
import { extForContentType } from '../lib/fetch/cache.ts';
import type { BrowserManifestRow, CollectedVia, FetchResult } from '../lib/fetch/types.ts';
import { storeUntrusted } from '../lib/fetch/untrusted.ts';
import type { UntrustedRefusal } from '../lib/fetch/untrusted.ts';
import type { CollectContext, CollectOutcome, CollectedFile } from './types.ts';

/** A collect run in a job that has no browser (PIPELINE_BROWSER unset): `needs_browser` (D-1005). */
export class NeedsBrowserError extends Error {
  override readonly name = 'NeedsBrowserError';

  constructor() {
    super('needs_browser');
  }
}

/** `YYYYMMDDTHHMMSSZ` of an instant: a collected key's stamp. */
export function collectStamp(now: Date): string {
  return now
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replaceAll('-', '')
    .replaceAll(':', '');
}

/** A fetch result other than `ok` as a collect outcome; `host` names the host that challenged. */
export function outcomeOfResult(
  result: Exclude<FetchResult, { kind: 'ok' }>,
  host: string,
): CollectOutcome {
  switch (result.kind) {
    case 'not_modified':
      return { result: 'unchanged', files: [], rows: null };
    case 'disallowed':
      return { result: 'disallowed', reason: result.reason };
    case 'challenge':
      return { result: 'challenge', host, marker: result.marker ?? null };
    case 'error':
      return {
        result: 'error',
        reason:
          result.reason === 'http_status' && result.status !== null
            ? `http_${String(result.status)}`
            : result.reason,
      };
  }
}

/** The folder of a source's copies, `collected/<source id>/`. */
function copiesPrefix(sourceId: string): string {
  const key = bucketKeys.collectedMeta(sourceId, '19700101T000000Z');
  return key.slice(0, key.lastIndexOf('/') + 1);
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/** The sidecar of the source's newest copy, or null when it has none (or it does not parse). */
export async function latestCopy(
  bucket: DataBucket,
  sourceId: string,
): Promise<BrowserManifestRow | null> {
  let newest: string | null = null;
  for await (const info of bucket.list(copiesPrefix(sourceId))) {
    if (!info.key.endsWith('.meta.json')) {
      continue;
    }
    if (newest === null || byteOrder(info.key, newest) > 0) {
      newest = info.key;
    }
  }
  if (newest === null) {
    return null;
  }
  try {
    return await bucket.getJson(newest, BrowserManifestRowSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return null;
    }
    throw error;
  }
}

/** One copy to keep. */
export type CopyInput = {
  readonly sourceId: string;
  /** The source's URL: what the copy stands for (a mirror's copy cites the original, D-1005). */
  readonly url: string;
  /** Where the bytes came from: the rendered page's final URL, a capture or the mirror's endpoint. */
  readonly finalUrl: string;
  readonly status: number | null;
  readonly bytes: Uint8Array;
  readonly contentType: string | null;
  readonly via: CollectedVia;
  readonly capture: { readonly url: string; readonly capturedAt: string } | null;
  readonly fetchedAt: string;
};

export type CopyResult =
  | { readonly result: 'saved' | 'unchanged'; readonly file: CollectedFile }
  | { readonly result: 'refused'; readonly reason: UntrustedRefusal };

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Keeps one copy under `collected/<source id>/<stamp>` with its sidecar, and adds its manifest
 * row to the run's manifest. Bytes equal to the newest copy's are not written again: the result is
 * `unchanged`, naming that copy.
 */
export async function writeCopy(ctx: CollectContext, input: CopyInput): Promise<CopyResult> {
  const { bucket, log } = ctx.run;
  const sha256 = createHash('sha256').update(input.bytes).digest('hex');
  const previous = await latestCopy(bucket, input.sourceId);
  if (previous !== null && previous.sha256 === sha256 && previous.key !== null) {
    log.info('collect.copy', {
      source: input.sourceId,
      host: hostOf(input.finalUrl),
      result: 'unchanged',
      bytes: input.bytes.byteLength,
    });
    return {
      result: 'unchanged',
      file: {
        key: previous.key,
        sha256,
        bytes: input.bytes.byteLength,
        contentType: previous.content_type ?? 'application/octet-stream',
        url: input.url,
        finalUrl: input.finalUrl,
        fetchedAt: input.fetchedAt,
        via: input.via,
        capture: input.capture,
      },
    };
  }
  const stamp = collectStamp(ctx.run.now);
  const stored = await storeUntrusted(bucket, log, {
    key: bucketKeys.collected(input.sourceId, stamp, extForContentType(input.contentType)),
    bytes: input.bytes,
    contentType: input.contentType,
    host: hostOf(input.finalUrl),
  });
  if (stored.kind === 'refused') {
    return { result: 'refused', reason: stored.reason };
  }
  const row: BrowserManifestRow = {
    source_id: input.sourceId,
    url: input.url,
    final_url: input.finalUrl,
    fetched_at: input.fetchedAt,
    via: input.via,
    user_agent: ctx.fetcher.userAgent,
    status: input.status,
    sha256: stored.sha256,
    bytes: stored.bytes,
    content_type: stored.contentType,
    key: stored.key,
    capture:
      input.capture === null
        ? null
        : { url: input.capture.url, captured_at: input.capture.capturedAt },
    run_id: ctx.run.runId,
  };
  await bucket.putJson(
    bucketKeys.collectedMeta(input.sourceId, stamp),
    row,
    BrowserManifestRowSchema,
  );
  ctx.manifest.add(row);
  log.info('collect.copy', {
    source: input.sourceId,
    host: hostOf(input.finalUrl),
    result: 'saved',
    bytes: stored.bytes,
  });
  return {
    result: 'saved',
    file: {
      key: stored.key,
      sha256: stored.sha256,
      bytes: stored.bytes,
      contentType: stored.contentType,
      url: input.url,
      finalUrl: input.finalUrl,
      fetchedAt: input.fetchedAt,
      via: input.via,
      capture: input.capture,
    },
  };
}
