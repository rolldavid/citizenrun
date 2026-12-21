// The owner's fetch of the URLs that hosts refused to CI runners (PIPE-local-fetch; D-087, D-326).
// It uses the same fetcher, so every rule of the crawl policy holds; it never changes address.
// Under collect-local (D-1005) a queued page is rendered by the owner's visible browser, which
// sends the same user agent and passes the same host lock; files still go through the fetcher.
// A queued URL collect-local refuses (a `manual` mode, or a host whose terms refuse) is never
// loaded: it is left in the queue for the owner to save by hand (ruling R2).
import {
  logSnapshotOutcome,
  runSnapshots,
  snapshotsExitCode,
  storeSnapshot,
} from '../crawlers/archiver.ts';
import type { SnapshotOutcome } from '../crawlers/archiver.ts';
import { bucketKeys } from './bucket.ts';
import type { SnapshotSource } from './data-files.ts';
import type { BrowserSession } from './fetch/browser.ts';
import type { BrowserPath } from './fetch/types.ts';
import { HostRegistry, readQueue, removeFromQueue } from './fetch/hosts.ts';
import type { QueueEntry } from './fetch/hosts.ts';
import { queuedDocument, type QueuedPages } from '../collect/queue-pages.ts';
import type { RunContext } from './runner.ts';

/** The purpose of a queued URL whose body only has to reach the raw cache. */
const CACHE_PURPOSE = 'cache';
/** A queued candidate list: it goes only to that source's raw/filings/ folder (7.1 rule 8). */
const SNAPSHOT_PURPOSE = /^snapshot:([a-z0-9][a-z0-9-]*)$/;
/** A queued posted `.fec` filing: it goes only to its private raw key, never to the cache (INV-86). */
const FEC_RAW_PURPOSE = /^fec_raw:(C\d{8})$/;
const POSTED_FILE = /^\/dcdev\/posted\/([1-9]\d{0,9})\.fec$/;

/** A queued posted filing, downloaded to `raw/fec-filings/<committee>/<file number>.fec`. */
async function finishFecRaw(
  ctx: RunContext,
  entry: QueueEntry,
  host: string,
  committeeId: string,
): Promise<Step> {
  const fileNumber = POSTED_FILE.exec(new URL(entry.url).pathname)?.[1];
  if (fileNumber === undefined) {
    ctx.log.warn('local_fetch.fec_raw_not_posted', { host });
    return 'left';
  }
  const result = await ctx.fetcher.download(
    { url: entry.url, class: entry.class, purpose: entry.purpose },
    bucketKeys.rawFecFiling(committeeId, Number(fileNumber)),
  );
  switch (result.kind) {
    case 'ok':
      // The next money-raw run reads the stored object and parses it.
      return 'fetched';
    case 'challenge':
      return 'stopped';
    case 'not_modified':
    case 'disallowed':
    case 'error':
      return 'left';
  }
}

type Step = 'fetched' | 'left' | 'stopped';

/** The extensions of a URL's last path segment that name a page rather than a file. */
const PAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  'htm',
  'html',
  'shtml',
  'xhtml',
  'asp',
  'aspx',
  'php',
  'jsp',
  'cfm',
  'do',
]);

/** True when the URL names a page: its last path segment has no extension, or a page's. */
export function isPageUrl(url: string): boolean {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    return false;
  }
  const last = path.slice(path.lastIndexOf('/') + 1);
  const dot = last.lastIndexOf('.');
  return dot <= 0 || PAGE_EXTENSIONS.has(last.slice(dot + 1).toLowerCase());
}

/** A queued page rendered by the headed browser path into the raw cache, as the CI run would have. */
async function renderQueued(entry: QueueEntry, pages: () => Promise<BrowserPath>): Promise<Step> {
  const path = await pages();
  const result = await path.render({
    url: entry.url,
    class: entry.class,
    purpose: entry.purpose,
    ...(entry.state === null ? {} : { state: entry.state }),
  });
  switch (result.kind) {
    case 'ok':
    case 'not_modified':
      return 'fetched';
    case 'challenge':
      return 'stopped';
    case 'disallowed':
    case 'error':
      return 'left';
  }
}

/** Why a queued URL is never loaded: the owner saves it from their own browser. */
const MANUAL_MODE = 'manual_mode';

/** The page a snapshot entry's recipe opens first; null for a collect recipe, which names none. */
function snapshotUrl(entry: SnapshotSource): string | null {
  switch (entry.recipe.kind) {
    case 'get':
    case 'playwright_export':
      return entry.recipe.url;
    case 'discover_get':
      return entry.recipe.page;
    case 'collect':
      return null;
  }
}

/** The host of a URL for a log line; null when it is not a URL. */
function hostOfUrl(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** One queued URL, finished as the CI run would have finished it. */
async function finishQueued(
  ctx: RunContext,
  entry: QueueEntry,
  host: string,
  pages: (() => Promise<BrowserPath>) | null,
  refuses: (url: string) => boolean,
): Promise<Step> {
  if (refuses(entry.url)) {
    ctx.log.info('local_fetch.refused', { host, reason: MANUAL_MODE });
    return 'left';
  }
  const snapshot = SNAPSHOT_PURPOSE.exec(entry.purpose);
  if (snapshot !== null) {
    const source = snapshot[1] ?? '';
    if (entry.state === null) {
      ctx.log.warn('local_fetch.snapshot_without_state', { host, source });
      return 'left';
    }
    let outcome: SnapshotOutcome;
    try {
      outcome = await storeSnapshot(ctx, {
        source,
        state: entry.state,
        url: entry.url,
        part: null,
      });
    } catch {
      outcome = { source, state: entry.state, result: 'error', reason: 'exception', bytes: null };
    }
    logSnapshotOutcome(ctx.log, outcome);
    switch (outcome.result) {
      case 'saved':
      case 'unchanged':
        return 'fetched';
      case 'challenge':
        return 'stopped';
      case 'refused':
      case 'disallowed':
      case 'error':
      case 'skipped':
        return 'left';
    }
  }
  const fecRaw = FEC_RAW_PURPOSE.exec(entry.purpose);
  if (fecRaw?.[1] !== undefined) {
    return finishFecRaw(ctx, entry, host, fecRaw[1]);
  }
  if (entry.purpose !== CACHE_PURPOSE) {
    ctx.log.warn('local_fetch.unknown_purpose', { host, purpose: entry.purpose });
    return 'left';
  }
  if (pages !== null && isPageUrl(entry.url)) {
    return renderQueued(entry, pages);
  }
  const result = await ctx.fetcher.fetch({
    url: entry.url,
    class: entry.class,
    purpose: entry.purpose,
    ...(entry.state === null ? {} : { state: entry.state }),
  });
  switch (result.kind) {
    case 'ok':
    case 'not_modified':
      // The body is in the raw cache; the next CI run parses from it.
      return 'fetched';
    case 'challenge':
      return 'stopped';
    case 'disallowed':
    case 'error':
      return 'left';
  }
}

export async function runLocalFetch(
  ctx: RunContext,
  opts: {
    state: string | null;
    pending?: QueuedPages | undefined;
    /** The entries of data/snapshot-sources.yaml; those marked `blocked: true` are taken here. */
    snapshots: readonly SnapshotSource[];
    browser: () => Promise<BrowserSession>;
    /** collect-local: the headed browser path that renders queued pages; absent, the fetcher reads them. */
    pages?: (() => Promise<BrowserPath>) | undefined;
    /** collect-local: true for a URL never to be loaded (`manual` mode or a terms refusal). */
    refuses?: ((url: string) => boolean) | undefined;
  },
): Promise<{ exitCode: 0 | 1; fetched: number; left: number }> {
  const pages = opts.pages ?? null;
  const refuses = opts.refuses ?? (() => false);
  const registry = new HostRegistry(ctx.bucket);
  await registry.load();
  const blocked = new Set(registry.blockedHosts());
  const scope = pages === null ? undefined : opts.pending;
  const hosts = scope?.only ? scope.hosts : [...new Set([...blocked, ...(scope?.hosts ?? [])])];
  if (hosts.length === 0) {
    ctx.log.info('local_fetch.none');
  }
  let exitCode: 0 | 1 = 0;
  let fetched = 0;
  let left = 0;
  for (const host of hosts) {
    const queue = await readQueue(ctx.bucket, host);
    let hostFetched = 0;
    let hostLeft = 0;
    let stopped = false;
    const documents = new Map<string, Step>();
    for (const entry of queue) {
      if (opts.state !== null && entry.state !== opts.state) {
        continue;
      }
      if (
        (scope?.only || !blocked.has(host)) &&
        (!isPageUrl(entry.url) || !scope?.accepts(host, entry))
      )
        continue;
      if (stopped) {
        hostLeft += 1;
        continue;
      }
      const document = scope?.accepts(host, entry) ? queuedDocument(entry) : entry.url;
      if (document !== entry.url && refuses(entry.url)) {
        hostLeft++;
        continue;
      }
      const id = JSON.stringify([document, entry.state, entry.class, entry.purpose]);
      const previous = documents.get(id);
      const step =
        previous ?? (await finishQueued(ctx, { ...entry, url: document }, host, pages, refuses));
      if (pages !== null && scope) documents.set(id, step);
      switch (step) {
        case 'fetched':
          await removeFromQueue(ctx.bucket, host, [entry.url]);
          if (!previous) hostFetched += 1;
          break;
        case 'stopped':
          // The host refused this machine too: it stops for this run and keeps its queue.
          stopped = true;
          exitCode = 1;
          hostLeft += 1;
          break;
        case 'left':
          hostLeft += 1;
          break;
      }
    }
    ctx.log.info('local_fetch.host', { host, fetched: hostFetched, left: hostLeft, stopped });
    fetched += hostFetched;
    left += hostLeft;
  }

  // Snapshot sources whose host refuses CI runners are attempted only here (PIPE-snapshot-archiver),
  // except one whose page collect-local refuses (ruling R2): it is never loaded.
  const blockedSnapshots = (scope?.only ? [] : opts.snapshots).filter((entry) => {
    if (entry.blocked !== true) {
      return false;
    }
    const url = snapshotUrl(entry);
    if (url !== null && refuses(url)) {
      ctx.log.info('local_fetch.refused', {
        host: hostOfUrl(url),
        source: entry.source,
        reason: MANUAL_MODE,
      });
      return false;
    }
    return true;
  });
  if (blockedSnapshots.length > 0) {
    const outcomes = await runSnapshots(ctx, blockedSnapshots, {
      includeBlocked: true,
      states: opts.state === null ? 'all' : [opts.state],
      browser: opts.browser,
    });
    if (snapshotsExitCode(outcomes) === 1) {
      exitCode = 1;
    }
  }
  ctx.log.info('local_fetch.done', { hosts: hosts.length, fetched, left, exitCode });
  return { exitCode, fetched, left };
}
