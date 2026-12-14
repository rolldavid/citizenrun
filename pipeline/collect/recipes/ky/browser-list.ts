// A candidate list read through the shared browser path straight into its raw/filings key
// (PIPE-collect, 7.1 rule 8): by pressing the export control a visitor presses, or by navigating to
// the list page itself. The copy never enters the raw cache or collected/, because a list holds
// candidates' contact data (D-084). The bytes are checked as untrusted by the path (PIPE-browser:
// type, ZIP limits, the voter-file header refusal of R5). The sidecar beside the copy and the
// unchanged rule are the snapshot archiver's (PIPE-snapshot-archiver), so the state's adapter
// stage reads a collected list exactly as it reads an archived one.
import { IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../../../lib/bucket.ts';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { FetchRequest, FetchResult } from '../../../lib/fetch/types.ts';
import type {
  CollectContext,
  CollectKind,
  CollectOutcome,
  CollectRecipe,
  CollectedFile,
} from '../../types.ts';

/** The archiver's snapshot sidecar, field for field (`SnapshotSidecarSchema`). */
export const ListSidecarSchema = z.strictObject({
  url: z.string().min(1).max(2048),
  fetched_at: IsoInstantSchema,
  status: z.int(),
  etag: z.string().nullable(),
  last_modified: z.string().nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  bytes: z.int().min(0),
  unchanged: z.literal(true).optional(),
});
export type ListSidecar = z.infer<typeof ListSidecarSchema>;

/** A list body's file name under its source folder: `<hhmmss>Z.<ext>` (no part). */
const BODY_NAME = /^\d{6}Z\.([a-z0-9]{1,10})$/u;

export type BrowserListSpec = {
  /** The recipe id (A7), the same as the source id. */
  readonly id: string;
  readonly sourceId: string;
  readonly state: string;
  /** `postback` when a control is pressed, `download` when the page itself is the list. */
  readonly kind: Extract<CollectKind, 'postback' | 'download'>;
  /** The register row's page. */
  readonly pageUrl: string;
  /** The visible text of the export control a visitor presses; null reads the page itself. */
  readonly control: string | null;
  /**
   * The extension the copy is stored under. The path checks the bytes against it and stores a
   * file that is not what it declares as `bin`; `bin` declares nothing.
   */
  readonly extension: 'bin' | 'html' | 'csv' | 'xlsx';
};

/** The lower-case host of a URL, for a log line and the outcome; never its path or query. */
function hostOf(url: string): string {
  return new URL(url).hostname.toLowerCase();
}

function hhmmssOf(now: Date): string {
  return now.toISOString().slice(11, 19).replaceAll(':', '');
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * The sidecar of the source's newest earlier copy under the state's raw/filings prefix, other than
 * `current`, whatever its extension (the same bytes are the same list); null when there is none or
 * it does not read.
 */
async function previousSidecar(
  bucket: DataBucket,
  opts: { readonly state: string; readonly sourceId: string; readonly current: string },
): Promise<ListSidecar | null> {
  let best: string | null = null;
  for await (const info of bucket.list(bucketKeys.rawFilingsPrefix(opts.state))) {
    const segments = info.key.split('/');
    if (segments.length !== 6 || segments[4] !== opts.sourceId || info.key === opts.current) {
      continue;
    }
    const match = BODY_NAME.exec(segments[5] ?? '');
    if (match === null || match[1] === 'json') {
      continue;
    }
    if (best === null || byteOrder(info.key, best) > 0) {
      best = info.key;
    }
  }
  if (best === null) {
    return null;
  }
  try {
    return await bucket.getJson(best.replace(/\.[a-z0-9]+$/u, '.json'), ListSidecarSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return null;
    }
    throw error;
  }
}

/** What the path's answer means for the recipe, other than a stored copy. */
function notSaved(result: Exclude<FetchResult, { kind: 'ok' }>, host: string): CollectOutcome {
  switch (result.kind) {
    case 'challenge':
      return { result: 'challenge', host, marker: result.marker ?? null };
    case 'disallowed':
      return { result: 'disallowed', reason: result.reason };
    case 'error':
      return { result: 'error', reason: result.reason };
    case 'not_modified':
      return { result: 'error', reason: 'not_modified' };
  }
}

/** Reads the list through the browser path into its raw/filings key. */
async function collectList(spec: BrowserListSpec, ctx: CollectContext): Promise<CollectOutcome> {
  const { run } = ctx;
  const host = hostOf(spec.pageUrl);
  const hhmmss = hhmmssOf(run.now);
  const key = bucketKeys.rawFilings(spec.state, run.today, spec.sourceId, hhmmss, spec.extension);
  const base: FetchRequest = {
    url: spec.pageUrl,
    class: 'adapter',
    state: spec.state,
    purpose: `snapshot:${spec.sourceId}`,
  };
  const path = await ctx.browser();
  const result = await path.download(
    spec.control === null ? { ...base, from: 'navigation' } : { ...base, control: spec.control },
    key,
  );
  let outcome: CollectOutcome;
  if (result.kind === 'ok') {
    // The path stored the copy at `key`, or at its `bin` form when the bytes were not what the
    // extension declares.
    const stored = result.cacheKey;
    const previous = await previousSidecar(run.bucket, {
      state: spec.state,
      sourceId: spec.sourceId,
      current: stored,
    });
    const unchanged = previous !== null && previous.sha256 === result.sha256;
    if (unchanged) {
      await run.bucket.delete([stored]);
    }
    const fetchedAt = run.now.toISOString();
    await run.bucket.putJson(
      bucketKeys.rawFilingsSidecar(spec.state, run.today, spec.sourceId, hhmmss),
      {
        url: spec.pageUrl,
        fetched_at: fetchedAt,
        status: result.status,
        etag: result.etag,
        last_modified: result.lastModified,
        sha256: result.sha256,
        bytes: result.bytes,
        ...(unchanged ? { unchanged: true as const } : {}),
      },
      ListSidecarSchema,
    );
    const file: CollectedFile = {
      key: stored,
      sha256: result.sha256,
      bytes: result.bytes,
      contentType: result.contentType ?? 'application/octet-stream',
      url: spec.pageUrl,
      finalUrl: result.finalUrl,
      fetchedAt,
      via: ctx.local ? 'browser_local' : 'browser',
      capture: null,
    };
    outcome = unchanged
      ? { result: 'unchanged', files: [], rows: null }
      : { result: 'saved', files: [file], rows: null };
  } else {
    outcome = notSaved(result, host);
  }
  run.log.info('collect.list', {
    source: spec.sourceId,
    state: spec.state,
    host,
    result: outcome.result,
    bytes: outcome.result === 'saved' ? (outcome.files[0]?.bytes ?? null) : null,
  });
  return outcome;
}

/** A collect recipe that reads one candidate list into its raw/filings key. */
export function browserListRecipe(spec: BrowserListSpec): CollectRecipe {
  return {
    id: spec.id,
    sourceId: spec.sourceId,
    state: spec.state,
    kind: spec.kind,
    hosts: [hostOf(spec.pageUrl)],
    sink: 'raw_filings',
    run: (ctx) => collectList(spec, ctx),
  };
}
