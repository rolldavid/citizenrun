// The daily snapshot archiver (PIPE-snapshot-archiver; D-327, D-084): raw copies of candidate
// lists under raw/filings/<ST>/<date>/<source>/. Nothing is parsed or read from a body, and no log
// line carries a URL, a key or a byte of content, because the lists hold personal data (INV-22).
import { IsoInstantSchema } from '@citizenrun/shared';
import type { Logger } from '@citizenrun/shared';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import { hasMarker } from '../lib/data-files.ts';
import type { SnapshotSource } from '../lib/data-files.ts';
import { BrowserExportError } from '../lib/fetch/browser.ts';
import type { BrowserSession } from '../lib/fetch/browser.ts';
import { createManifestWriter } from '../lib/fetch/browser-manifest.ts';
import { extForContentType } from '../lib/fetch/cache.ts';
import type { PipelineFetcher } from '../lib/fetch/fetcher.ts';
import type { BrowserPath, FetchResult, ManifestWriter } from '../lib/fetch/types.ts';
import { NeedsBrowserError } from '../collect/copies.ts';
import type { CollectOutcome, CollectRecipe } from '../collect/types.ts';
import { chooseListLink, listExtension } from '../lib/reachability.ts';
import { decodeHtml } from './text-decode.ts';
import type { RunContext } from '../lib/runner.ts';
import { dueThisRun } from '../filings/windows.ts';
import type { OpenWindows } from '../filings/windows.ts';

// The archiver reads no fixed source: its ids are the `source` values of data/snapshot-sources.yaml.
export const SOURCE_IDS = [] as const;

export const SnapshotSidecarSchema = z.strictObject({
  url: z.string().min(1).max(2048),
  fetched_at: IsoInstantSchema,
  status: z.int(),
  etag: z.string().nullable(),
  last_modified: z.string().nullable(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/u),
  bytes: z.int().min(0),
  unchanged: z.literal(true).optional(),
});
export type SnapshotSidecar = z.infer<typeof SnapshotSidecarSchema>;

export type SnapshotOutcome = {
  source: string;
  state: string;
  result: 'saved' | 'unchanged' | 'refused' | 'disallowed' | 'challenge' | 'error' | 'skipped';
  reason: string | null;
  bytes: number | null;
  /** Set on a stored copy whose SHA-256 differs from the previous copy's (`registration_list_changed`, PIPE-snapshot-archiver). */
  changed?: true;
};

const ELECTION_ID = '{election_id}';
const SNAPSHOT_EXTENSIONS: ReadonlySet<string> = new Set(['csv', 'xlsx', 'html', 'txt']);
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  html: 'text/html',
  txt: 'text/plain',
};
const BODY_NAME = /^\d{6}Z(?:-(\d{1,10}))?\.([a-z0-9]{1,10})$/;

/** True when the entry runs today: `always`, or a window with from <= today <= to. */
export function isDue(entry: SnapshotSource, today: string): boolean {
  if (entry.always) {
    return true;
  }
  return (entry.windows ?? []).some((window) => window.from <= today && today <= window.to);
}

/**
 * Pure: the entries of an hourly run (PIPE-snapshot-archiver): those no registered adapter reads, not blocked, due by
 * their own `always` or windows, and due on this run by `dueThisRun` (every run while their
 * state's filing window is open, else the 09:29 UTC run). An entry has no county or city
 * jurisdiction of its own, so its window is its state's.
 */
export function hourlyEntries(
  entries: readonly SnapshotSource[],
  opts: {
    readonly adapterIds: ReadonlySet<string>;
    readonly open: OpenWindows;
    readonly now: Date;
    readonly today: string;
  },
): SnapshotSource[] {
  return entries.filter(
    (entry) =>
      !opts.adapterIds.has(entry.source) &&
      entry.blocked !== true &&
      isDue(entry, opts.today) &&
      dueThisRun({ state: entry.state, jurisdictionKey: null }, opts.open, opts.now),
  );
}

/** The sources of the outcomes whose stored copy differs from the previous one, in byte order. */
export function changedSources(outcomes: readonly SnapshotOutcome[]): string[] {
  return [
    ...new Set(outcomes.filter((outcome) => outcome.changed === true).map((o) => o.source)),
  ].sort(byteOrder);
}

/** 0 when no entry ended `error`; a refused, disallowed or challenged entry is an outcome, not a failure. */
export function snapshotsExitCode(outcomes: readonly SnapshotOutcome[]): 0 | 1 {
  return outcomes.some((outcome) => outcome.result === 'error') ? 1 : 0;
}

/** One `snapshot.done` line: never a URL, a key or content. */
export function logSnapshotOutcome(log: Logger, outcome: SnapshotOutcome): void {
  log.info('snapshot.done', {
    source: outcome.source,
    state: outcome.state,
    result: outcome.result,
    reason: outcome.reason,
    bytes: outcome.bytes,
  });
}

function hhmmssOf(now: Date): string {
  return now.toISOString().slice(11, 19).replaceAll(':', '');
}

/** csv, xlsx, html or txt from a content type, else bin. */
function extForSnapshot(contentType: string | null): string {
  const ext = extForContentType(contentType);
  return SNAPSHOT_EXTENSIONS.has(ext) ? ext : 'bin';
}

/** csv, xlsx, html or txt from a file name, else bin. */
function extForName(name: string): string {
  const dot = name.lastIndexOf('.');
  const ext = dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
  if (ext === 'htm') {
    return 'html';
  }
  return SNAPSHOT_EXTENSIONS.has(ext) ? ext : 'bin';
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function fromFetchResult(
  source: string,
  state: string,
  result: Exclude<FetchResult, { kind: 'ok' }>,
): SnapshotOutcome {
  const base = { source, state, bytes: null };
  switch (result.kind) {
    case 'not_modified':
      return { ...base, result: 'error', reason: 'not_modified' };
    case 'disallowed':
      return { ...base, result: 'disallowed', reason: result.reason };
    case 'challenge':
      return { ...base, result: 'challenge', reason: `http_${String(result.status)}` };
    case 'error':
      return { ...base, result: 'error', reason: result.reason };
  }
}

/**
 * The sidecar of this source's previous stored body: the greatest key under the state's prefix
 * whose source folder is `source`, with the same part (or none) and any extension, other than
 * `current`: the reachability probe names its copy of a list `.bin`, and the same bytes are the same
 * snapshot whatever their extension.
 */
async function previousSidecar(
  ctx: RunContext,
  opts: { state: string; source: string; part: string | null; current: string },
): Promise<SnapshotSidecar | null> {
  let best: string | null = null;
  for await (const info of ctx.bucket.list(bucketKeys.rawFilingsPrefix(opts.state))) {
    const segments = info.key.split('/');
    if (segments.length !== 6 || segments[4] !== opts.source || info.key === opts.current) {
      continue;
    }
    const match = BODY_NAME.exec(segments[5] ?? '');
    if (match === null || match[2] === 'json') {
      continue;
    }
    if ((match[1] ?? null) !== opts.part) {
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
    return await ctx.bucket.getJson(best.replace(/\.[a-z0-9]+$/, '.json'), SnapshotSidecarSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return null;
    }
    throw error;
  }
}

type Stored = {
  source: string;
  state: string;
  url: string;
  part: string | null;
  ext: string;
  key: string;
  status: number;
  etag: string | null;
  lastModified: string | null;
  sha256: string;
  bytes: number;
};

/** The unchanged rule and the sidecar, once the body is at `key`. */
async function finishSnapshot(ctx: RunContext, stored: Stored): Promise<SnapshotOutcome> {
  const hhmmss = hhmmssOf(ctx.now);
  const previous = await previousSidecar(ctx, {
    state: stored.state,
    source: stored.source,
    part: stored.part,
    current: stored.key,
  });
  const unchanged = previous !== null && previous.sha256 === stored.sha256;
  if (unchanged) {
    await ctx.bucket.delete([stored.key]);
  }
  await ctx.bucket.putJson(
    bucketKeys.rawFilingsSidecar(
      stored.state,
      ctx.today,
      stored.source,
      hhmmss,
      stored.part ?? undefined,
    ),
    {
      url: stored.url,
      fetched_at: ctx.now.toISOString(),
      status: stored.status,
      etag: stored.etag,
      last_modified: stored.lastModified,
      sha256: stored.sha256,
      bytes: stored.bytes,
      ...(unchanged ? { unchanged: true as const } : {}),
    },
    SnapshotSidecarSchema,
  );
  return {
    source: stored.source,
    state: stored.state,
    result: unchanged ? 'unchanged' : 'saved',
    reason: null,
    bytes: stored.bytes,
    // A first copy has no previous one to differ from.
    ...(previous !== null && !unchanged ? { changed: true as const } : {}),
  };
}

/**
 * Downloads one list straight into its raw/filings key (never through `fetch()`, which would copy
 * it into cache/raw/), then applies the sidecar and unchanged rules.
 */
export async function storeSnapshot(
  ctx: RunContext,
  opts: { source: string; state: string; url: string; part: string | null },
): Promise<SnapshotOutcome> {
  const hhmmss = hhmmssOf(ctx.now);
  const part = opts.part ?? undefined;
  let ext = listExtension(opts.url);
  let key = bucketKeys.rawFilings(opts.state, ctx.today, opts.source, hhmmss, ext, part);
  const result = await ctx.fetcher.download(
    { url: opts.url, class: 'adapter', state: opts.state, purpose: `snapshot:${opts.source}` },
    key,
  );
  if (result.kind !== 'ok') {
    return fromFetchResult(opts.source, opts.state, result);
  }
  // The URL named no extension: the content type names it, and the body moves to that key.
  const typed = ext === 'bin' ? extForSnapshot(result.contentType) : ext;
  if (typed !== ext) {
    const body = await ctx.bucket.getBytes(key);
    const moved = bucketKeys.rawFilings(opts.state, ctx.today, opts.source, hhmmss, typed, part);
    if (body !== null) {
      await ctx.bucket.putBytes(moved, body, CONTENT_TYPES[typed] ?? 'application/octet-stream');
      await ctx.bucket.delete([key]);
    }
    ext = typed;
    key = moved;
  }
  return finishSnapshot(ctx, {
    source: opts.source,
    state: opts.state,
    url: opts.url,
    part: opts.part,
    ext,
    key,
    status: result.status,
    etag: result.etag,
    lastModified: result.lastModified,
    sha256: result.sha256,
    bytes: result.bytes,
  });
}

/** Stores one browser export's bytes at its raw/filings key. */
async function storeExport(
  ctx: RunContext,
  opts: { source: string; state: string; url: string; part: string | null },
  session: BrowserSession,
  buttonText: string,
): Promise<SnapshotOutcome> {
  let exported;
  try {
    exported = await session.exportDownload({
      pageUrl: opts.url,
      buttonText,
      state: opts.state,
    });
  } catch (error) {
    return fromBrowserError(opts.source, opts.state, error);
  }
  const ext = extForName(exported.suggestedName);
  const key = bucketKeys.rawFilings(
    opts.state,
    ctx.today,
    opts.source,
    hhmmssOf(ctx.now),
    ext,
    opts.part ?? undefined,
  );
  const written = await ctx.bucket.putBytes(
    key,
    exported.bytes,
    CONTENT_TYPES[ext] ?? 'application/octet-stream',
  );
  return finishSnapshot(ctx, {
    ...opts,
    ext,
    key,
    status: exported.status,
    etag: null,
    lastModified: null,
    sha256: written.sha256,
    bytes: written.bytes,
  });
}

function fromBrowserError(source: string, state: string, error: unknown): SnapshotOutcome {
  if (error instanceof BrowserExportError) {
    return { source, state, result: error.result, reason: error.reason, bytes: null };
  }
  // A browser failure's message can hold a URL, so only its kind is recorded.
  return { source, state, result: 'error', reason: 'browser', bytes: null };
}

/**
 * What the `collect` kind runs with (PIPE-collect): the registry's recipes, the process's browser
 * path and the run's manifest. Each defaults to the run's own: the registry, the fetcher's browser
 * path in a job that has a browser (none otherwise), and a manifest writer for the run's id.
 */
export type ArchiverCollect = {
  readonly recipes?: readonly CollectRecipe[];
  readonly browser?: () => Promise<BrowserPath>;
  readonly manifest?: ManifestWriter;
};

/** The `collect` kind's hooks once resolved; the manifest writer is made on first use. */
type CollectHooks = {
  readonly recipes: readonly CollectRecipe[];
  readonly browser: () => Promise<BrowserPath>;
  readonly manifest: () => ManifestWriter;
};

/** The registry's recipes, read when a `collect` entry runs (the registry imports recipes that import this file). */
async function registryRecipes(): Promise<readonly CollectRecipe[]> {
  const { COLLECT_RECIPES } = await import('../collect/registry.ts');
  return COLLECT_RECIPES;
}

/** The fetcher's browser path in a job that has a browser; otherwise a refusal (`needs_browser`). */
function fetcherBrowser(ctx: RunContext): () => Promise<BrowserPath> {
  const fetcher = ctx.fetcher as Partial<PipelineFetcher>;
  const open = fetcher.browserPath;
  return ctx.env.PIPELINE_BROWSER === true && open !== undefined
    ? () => open()
    : () => Promise.reject(new NeedsBrowserError());
}

/** Whether a stored list differs from the source's previous copy of the same part. */
async function differsFromPrevious(ctx: RunContext, key: string, sha256: string): Promise<boolean> {
  const segments = key.split('/');
  const match = BODY_NAME.exec(segments[5] ?? '');
  if (
    segments.length !== 6 ||
    segments[0] !== 'raw' ||
    segments[1] !== 'filings' ||
    match === null
  ) {
    return false;
  }
  const previous = await previousSidecar(ctx, {
    state: segments[2] ?? '',
    source: segments[4] ?? '',
    part: match[1] ?? null,
    current: key,
  });
  return previous !== null && previous.sha256 !== sha256;
}

/** A recipe's outcome as the archiver's. */
async function fromCollectOutcome(
  ctx: RunContext,
  base: { source: string; state: string },
  outcome: CollectOutcome,
): Promise<SnapshotOutcome> {
  switch (outcome.result) {
    case 'saved':
    case 'unchanged': {
      const bytes =
        outcome.files.length === 0
          ? null
          : outcome.files.reduce((sum, file) => sum + file.bytes, 0);
      let changed = false;
      if (outcome.result === 'saved') {
        for (const file of outcome.files) {
          if (await differsFromPrevious(ctx, file.key, file.sha256)) {
            changed = true;
          }
        }
      }
      return {
        ...base,
        result: outcome.result,
        reason: null,
        bytes,
        ...(changed ? { changed: true as const } : {}),
      };
    }
    case 'challenge':
      return { ...base, result: 'challenge', reason: outcome.marker ?? 'challenge', bytes: null };
    case 'disallowed':
      return { ...base, result: 'disallowed', reason: outcome.reason, bytes: null };
    case 'not_enabled':
      return { ...base, result: 'skipped', reason: outcome.reason, bytes: null };
    case 'error':
      return { ...base, result: 'error', reason: outcome.reason, bytes: null };
  }
}

/**
 * The `collect` kind (PIPE-collect): the registry's recipe of that id reads the list straight to
 * its raw/filings key and writes its sidecar. Only a recipe whose sink is `raw_filings` and whose
 * source is the entry's runs here (7.1 rule 8).
 */
async function runCollectEntry(
  ctx: RunContext,
  entry: SnapshotSource,
  recipeId: string,
  hooks: CollectHooks,
): Promise<SnapshotOutcome> {
  const base = { source: entry.source, state: entry.state };
  const recipe = hooks.recipes.find((candidate) => candidate.id === recipeId);
  if (recipe === undefined) {
    return { ...base, result: 'error', reason: 'unknown_recipe', bytes: null };
  }
  if (recipe.sink !== 'raw_filings' || recipe.sourceId !== entry.source) {
    return { ...base, result: 'error', reason: 'not_this_list', bytes: null };
  }
  const outcome = await recipe.run({
    run: ctx,
    fetcher: ctx.fetcher as PipelineFetcher,
    browser: hooks.browser,
    manifest: hooks.manifest(),
    state: entry.state,
    local: false,
  });
  return fromCollectOutcome(ctx, base, outcome);
}

async function runEntry(
  ctx: RunContext,
  entry: SnapshotSource,
  includeBlocked: boolean,
  browser: () => Promise<BrowserSession>,
  collect: () => Promise<CollectHooks>,
): Promise<readonly SnapshotOutcome[]> {
  const { source, state, recipe } = entry;
  const base = { source, state, bytes: null };
  if (entry.blocked === true && !includeBlocked) {
    return [{ ...base, result: 'skipped', reason: 'blocked' }];
  }
  if (hasMarker(entry)) {
    return [{ ...base, result: 'refused', reason: 'marker' }];
  }
  switch (recipe.kind) {
    case 'get':
      return [await storeSnapshot(ctx, { source, state, url: recipe.url, part: null })];
    case 'discover_get': {
      const page = await ctx.fetcher.fetch({ url: recipe.page, class: 'adapter', state });
      if (page.kind !== 'ok') {
        return [fromFetchResult(source, state, page)];
      }
      const html = await ctx.bucket.getBytes(page.cacheKey);
      let link: string | null;
      try {
        link =
          html === null
            ? null
            : chooseListLink(
                decodeHtml(html, page.contentType),
                page.finalUrl,
                recipe.link_pattern,
              );
      } catch {
        return [{ ...base, result: 'error', reason: 'parser_error' }];
      }
      if (link === null) {
        // The page loaded but links no list now (a list published only in its filing season):
        // an outcome, not a failure, like a refused or challenged entry.
        return [{ ...base, result: 'skipped', reason: 'no_link' }];
      }
      return [await storeSnapshot(ctx, { source, state, url: link, part: null })];
    }
    case 'playwright_export': {
      let session: BrowserSession;
      try {
        session = await browser();
      } catch {
        return [{ ...base, result: 'error', reason: 'browser' }];
      }
      if (!recipe.url.includes(ELECTION_ID)) {
        return [
          await storeExport(
            ctx,
            { source, state, url: recipe.url, part: null },
            session,
            recipe.export_button_text,
          ),
        ];
      }
      let ids: readonly number[];
      try {
        ids = await session.readElectionIds(
          recipe.election_ids_from ?? recipe.url,
          state,
          recipe.election_select ?? null,
        );
      } catch (error) {
        return [fromBrowserError(source, state, error)];
      }
      if (ids.length === 0) {
        return [{ ...base, result: 'skipped', reason: 'no_elections' }];
      }
      const outcomes: SnapshotOutcome[] = [];
      for (const id of ids) {
        const part = String(id);
        outcomes.push(
          await storeExport(
            ctx,
            { source, state, url: recipe.url.replaceAll(ELECTION_ID, part), part },
            session,
            recipe.export_button_text,
          ),
        );
      }
      return outcomes;
    }
    case 'collect':
      return [await runCollectEntry(ctx, entry, recipe.recipe, await collect())];
  }
}

/**
 * Runs every due entry of `entries`, in file order. `browser` is called at most once, on the first
 * playwright_export entry; the caller closes the session it opened. A `collect` entry runs its
 * recipe with `collect`'s hooks (ArchiverCollect); the manifest rows its recipes add are written
 * when the run ends.
 */
export async function runSnapshots(
  ctx: RunContext,
  entries: readonly SnapshotSource[],
  opts: {
    includeBlocked: boolean;
    states: readonly string[] | 'all';
    /** Optional allowlist of source IDs for split per-source / per-shard acquisition. */
    sources?: readonly string[];
    browser: () => Promise<BrowserSession>;
    collect?: ArchiverCollect;
  },
): Promise<SnapshotOutcome[]> {
  let opened: Promise<BrowserSession> | null = null;
  const browser = (): Promise<BrowserSession> => {
    opened ??= opts.browser();
    return opened;
  };
  const held: { manifest: ManifestWriter | null } = { manifest: null };
  const manifestOf = (): ManifestWriter => {
    held.manifest ??= opts.collect?.manifest ?? createManifestWriter(ctx.bucket, ctx.runId);
    return held.manifest;
  };
  let hooks: Promise<CollectHooks> | null = null;
  const collect = (): Promise<CollectHooks> => {
    hooks ??= (async () => ({
      recipes: opts.collect?.recipes ?? (await registryRecipes()),
      browser: opts.collect?.browser ?? fetcherBrowser(ctx),
      manifest: manifestOf,
    }))();
    return hooks;
  };
  try {
    return await snapshotEntries(ctx, entries, opts, browser, collect);
  } finally {
    await held.manifest?.flush();
  }
}

async function snapshotEntries(
  ctx: RunContext,
  entries: readonly SnapshotSource[],
  opts: { includeBlocked: boolean; states: readonly string[] | 'all'; sources?: readonly string[] },
  browser: () => Promise<BrowserSession>,
  collect: () => Promise<CollectHooks>,
): Promise<SnapshotOutcome[]> {
  const outcomes: SnapshotOutcome[] = [];
  const sourceFilter = opts.sources === undefined ? null : new Set(opts.sources);
  for (const entry of entries) {
    if (opts.states !== 'all' && !opts.states.includes(entry.state)) {
      continue;
    }
    if (sourceFilter !== null && !sourceFilter.has(entry.source)) {
      continue;
    }
    if (!isDue(entry, ctx.today)) {
      continue;
    }
    let results: readonly SnapshotOutcome[];
    try {
      results = await runEntry(ctx, entry, opts.includeBlocked, browser, collect);
    } catch (error) {
      // One entry's failure never stops the others; its message is not logged (it can hold a URL).
      const name = error instanceof Error ? error.name : '';
      const reason = /parse|syntax|format|decode/i.test(name)
        ? 'parser_error'
        : error instanceof NeedsBrowserError
          ? 'needs_browser'
          : 'exception';
      results = [
        {
          source: entry.source,
          state: entry.state,
          result: 'error',
          reason,
          bytes: null,
        },
      ];
    }
    for (const outcome of results) {
      logSnapshotOutcome(ctx.log, outcome);
      outcomes.push(outcome);
    }
  }
  return outcomes;
}
