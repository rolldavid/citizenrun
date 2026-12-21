// The collect run (PIPE-collect, D-1005): one shard's sources, one at a time, over one browser
// path per process. A source with a recipe runs the recipe; a `browser` source without one is
// rendered, and its copy goes to `collected/` when no automatic reader reads it (D-1005); a mirror
// source runs its mirror (Wayback, or Corpus Law when CORPUS_LAW_KEY is set). Every outcome goes
// to the run record's counts and a `collect.source` line, and every copy to the run's manifest. A
// challenge is an outcome, not a failure: the run exits 1 only when a recipe threw.
import type { Logger } from '@citizenrun/shared';
import type { SourceEntry } from '../lib/data-files.ts';
import { createManifestWriter } from '../lib/fetch/browser-manifest.ts';
import type { PipelineFetcher } from '../lib/fetch/fetcher.ts';
import { CORPUS_LAW_MCP_URL, createCorpusLawClient } from '../lib/fetch/recipes/corpus-law.ts';
import type { CorpusLawClient } from '../lib/fetch/recipes/corpus-law.ts';
import {
  MirrorRefusedError,
  WaybackIndexError,
  assertMirrorAllowed,
  fetchCapture,
  findCapture,
} from '../lib/fetch/recipes/wayback.ts';
import type { BrowserPath, ManifestWriter } from '../lib/fetch/types.ts';
import { addRunCounts } from '../lib/run-record.ts';
import type { RunContext } from '../lib/runner.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { NeedsBrowserError, collectStamp, outcomeOfResult, writeCopy } from './copies.ts';
import type { CopyInput } from './copies.ts';
import type { CollectPlanEntry, DroppedSource } from './plan.ts';
import type { CollectContext, CollectOutcome, CollectRecipe } from './types.ts';

/** The run record's counts of a collect run (PIPE-run-records). */
export const COLLECT_COUNT_KEYS = [
  'collect_saved',
  'collect_unchanged',
  'collect_challenge',
  'collect_disallowed',
  'collect_not_enabled',
  'collect_error',
] as const;
export type CollectCountKey = (typeof COLLECT_COUNT_KEYS)[number];

/** How many search results a Corpus Law mirror read keeps for a source. */
export const CORPUS_LAW_SEARCH_LIMIT = 10;

export type CollectRunDeps = {
  readonly fetcher: PipelineFetcher;
  readonly rows: readonly SourceEntry[];
  readonly recipes: ReadonlyMap<string, CollectRecipe>;
  /** Opens the process's browser path over the run's manifest; null in a job with no browser. */
  readonly openBrowser: ((manifest: ManifestWriter) => Promise<BrowserPath>) | null;
  /** The run's manifest writer; one for the run's id when absent. */
  readonly manifest?: ManifestWriter;
  /** The Corpus Law client; one over the fetcher when absent and CORPUS_LAW_KEY is set. */
  readonly corpusLaw?: CorpusLawClient;
};

export type EntryOutcome = {
  readonly sourceId: string;
  readonly state: string | null;
  readonly action: CollectPlanEntry['action']['kind'] | 'none';
  readonly outcome: CollectOutcome;
  /** The recipe threw; the outcome records it as an `error`. */
  readonly threw: boolean;
};

export type CollectRunResult = {
  readonly exitCode: 0 | 1;
  readonly outcomes: readonly EntryOutcome[];
  readonly counts: Readonly<Record<CollectCountKey, number>>;
};

/** What every entry of one run shares. */
type RunState = {
  readonly ctx: RunContext;
  readonly deps: CollectRunDeps;
  readonly rows: ReadonlyMap<string, SourceEntry>;
  readonly manifest: ManifestWriter;
  readonly browser: () => Promise<BrowserPath>;
  readonly corpusLaw: () => CorpusLawClient;
};

function countKeyOf(outcome: CollectOutcome): CollectCountKey {
  return `collect_${outcome.result}`;
}

function totalBytes(outcome: CollectOutcome): number | null {
  if (outcome.result !== 'saved' && outcome.result !== 'unchanged') {
    return null;
  }
  return outcome.files.reduce((sum, file) => sum + file.bytes, 0);
}

function contextFor(run: RunState, state: string | null): CollectContext {
  return {
    run: run.ctx,
    fetcher: run.deps.fetcher,
    browser: run.browser,
    manifest: run.manifest,
    state: state ?? 'US',
    local: false,
  };
}

/** A copy's result as the source's outcome. */
function fromCopy(copy: Awaited<ReturnType<typeof writeCopy>>): CollectOutcome {
  if (copy.result === 'refused') {
    return { result: 'disallowed', reason: copy.reason };
  }
  return { result: copy.result, files: [copy.file], rows: null };
}

async function keepCopy(cctx: CollectContext, input: CopyInput): Promise<CollectOutcome> {
  return fromCopy(await writeCopy(cctx, input));
}

/** Renders the source's page; the copy goes to `collected/` when no reader reads it (D-1005). */
async function render(run: RunState, entry: CollectPlanEntry): Promise<CollectOutcome> {
  const host = entry.hosts[0] ?? '';
  let path: BrowserPath;
  try {
    path = await run.browser();
  } catch (error) {
    if (error instanceof NeedsBrowserError) {
      run.ctx.log.warn('collect.needs_browser', { source: entry.sourceId, host });
      return { result: 'disallowed', reason: 'needs_browser' };
    }
    return { result: 'error', reason: 'browser' };
  }
  const rendered = await path.render({
    url: entry.url,
    class: 'crawl',
    ...(entry.state === null ? {} : { state: entry.state }),
  });
  if (rendered.kind !== 'ok') {
    return outcomeOfResult(rendered, host);
  }
  if (entry.consumer) {
    // The page is in the cache for its reader's next run; no copy is kept.
    return { result: 'saved', files: [], rows: null };
  }
  const bytes = await run.ctx.bucket.getBytes(rendered.cacheKey);
  if (bytes === null) {
    return { result: 'error', reason: 'cache_missing' };
  }
  return keepCopy(contextFor(run, entry.state), {
    sourceId: entry.sourceId,
    url: entry.url,
    finalUrl: rendered.finalUrl,
    status: rendered.status,
    bytes,
    contentType: rendered.contentType,
    via: 'browser',
    capture: null,
    fetchedAt: run.ctx.now.toISOString(),
  });
}

/** The newest Wayback capture of the source's URL, kept as its copy (its as-of date is the capture's time, D-1005). */
async function wayback(run: RunState, entry: CollectPlanEntry): Promise<CollectOutcome> {
  const { ctx, deps } = run;
  const row = run.rows.get(entry.sourceId);
  try {
    assertMirrorAllowed({
      id: entry.sourceId,
      mode_reason: row?.mode_reason,
      forbidden: row?.forbidden,
      link_only: row?.link_only,
    });
  } catch (error) {
    if (error instanceof MirrorRefusedError) {
      return { result: 'disallowed', reason: 'terms_forbid' };
    }
    throw error;
  }
  let capture;
  try {
    capture = await findCapture(deps.fetcher, entry.url, { log: ctx.log });
  } catch (error) {
    if (error instanceof WaybackIndexError) {
      return error.result.kind === 'invalid'
        ? { result: 'error', reason: 'wayback_index' }
        : outcomeOfResult(error.result, 'archive.org');
    }
    throw error;
  }
  if (capture === null) {
    return { result: 'error', reason: 'no_capture' };
  }
  // The capture is read into a holding key, checked as untrusted bytes, then kept as the copy.
  const holdKey = bucketKeys.collected(entry.sourceId, collectStamp(ctx.now), 'hold');
  const { result } = await fetchCapture(deps.fetcher, capture, holdKey, {
    bucket: ctx.bucket,
    log: ctx.log,
  });
  const bytes = result.kind === 'ok' ? await ctx.bucket.getBytes(holdKey) : null;
  await ctx.bucket.delete([holdKey]);
  if (result.kind !== 'ok') {
    return outcomeOfResult(result, 'web.archive.org');
  }
  if (bytes === null) {
    return { result: 'error', reason: 'capture_missing' };
  }
  return keepCopy(contextFor(run, entry.state), {
    sourceId: entry.sourceId,
    url: entry.url,
    finalUrl: result.finalUrl,
    status: result.status,
    bytes,
    contentType: result.contentType,
    via: 'wayback',
    capture: { url: capture.captureUrl, capturedAt: capture.capturedAt },
    fetchedAt: ctx.now.toISOString(),
  });
}

/**
 * Corpus Law's search for the source's code in its jurisdiction, kept as its copy: the nodes it
 * names, for the authoring stage to read with their provenance (D-1005). Without CORPUS_LAW_KEY no
 * request is made (OI-corpus-key-ci).
 */
async function corpusLaw(run: RunState, entry: CollectPlanEntry): Promise<CollectOutcome> {
  const { ctx } = run;
  const key = ctx.env.CORPUS_LAW_KEY;
  if (key === undefined || key === '') {
    ctx.log.info('corpus_law.no_key', { source: entry.sourceId });
    return { result: 'not_enabled', reason: 'corpus_law.no_key' };
  }
  const row = run.rows.get(entry.sourceId);
  const query = row?.name ?? entry.sourceId;
  const jurisdiction = entry.state === null || entry.state === 'US' ? undefined : entry.state;
  const answer = await run.corpusLaw().search({
    query,
    ...(jurisdiction === undefined ? {} : { jurisdiction }),
    limit: CORPUS_LAW_SEARCH_LIMIT,
  });
  switch (answer.kind) {
    case 'ok': {
      const body = {
        source_id: entry.sourceId,
        url: entry.url,
        query,
        jurisdiction: jurisdiction ?? null,
        read_at: answer.readAt,
        text: answer.value.text,
      };
      return keepCopy(contextFor(run, entry.state), {
        sourceId: entry.sourceId,
        url: entry.url,
        finalUrl: CORPUS_LAW_MCP_URL,
        status: 200,
        bytes: new Uint8Array(Buffer.from(`${JSON.stringify(body)}\n`, 'utf8')),
        contentType: 'application/json',
        via: 'corpus_law',
        capture: null,
        fetchedAt: answer.readAt,
      });
    }
    case 'no_key':
      return { result: 'not_enabled', reason: 'corpus_law.no_key' };
    case 'cap':
      return { result: 'disallowed', reason: 'corpus_law.cap' };
    case 'stopped':
      return { result: 'disallowed', reason: `corpus_law.${answer.reason}` };
    case 'refused':
      return { result: 'error', reason: 'corpus_law.refused' };
    case 'invalid':
      return { result: 'error', reason: 'corpus_law.invalid' };
    case 'failed':
      return answer.result.kind === 'challenge'
        ? { result: 'challenge', host: 'corpuslaw.us', marker: answer.result.marker ?? null }
        : outcomeOfResult(answer.result, 'corpuslaw.us');
  }
}

async function runRecipe(run: RunState, id: string): Promise<CollectOutcome> {
  const recipe = run.deps.recipes.get(id);
  if (recipe === undefined) {
    return { result: 'error', reason: 'unknown_recipe' };
  }
  return recipe.run(contextFor(run, recipe.state));
}

async function runEntry(run: RunState, entry: CollectPlanEntry): Promise<CollectOutcome> {
  const { action } = entry;
  switch (action.kind) {
    case 'recipe':
      return runRecipe(run, action.recipe);
    case 'render':
      return render(run, entry);
    case 'mirror':
      return action.mirror === 'wayback' ? wayback(run, entry) : corpusLaw(run, entry);
  }
}

function logOutcome(
  log: Logger,
  outcome: EntryOutcome,
  host: string | null,
  durationMs: number,
): void {
  const { outcome: result } = outcome;
  log.info('collect.source', {
    source: outcome.sourceId,
    durationMs,
    state: outcome.state,
    action: outcome.action,
    host: result.result === 'challenge' ? result.host : host,
    result: result.result,
    reason: 'reason' in result ? result.reason : null,
    marker: result.result === 'challenge' ? result.marker : null,
    files: result.result === 'saved' || result.result === 'unchanged' ? result.files.length : 0,
    bytes: totalBytes(result),
  });
}

/** The browser path, opened on first use; a job with no browser refuses with NeedsBrowserError. */
function lazyPath(
  open: CollectRunDeps['openBrowser'],
  manifest: ManifestWriter,
): { get: () => Promise<BrowserPath>; close: () => Promise<void> } {
  let opened: Promise<BrowserPath> | null = null;
  return {
    get() {
      if (open === null) {
        return Promise.reject(new NeedsBrowserError());
      }
      opened ??= open(manifest);
      return opened;
    },
    async close() {
      const path = opened;
      opened = null;
      if (path === null) {
        return;
      }
      try {
        await (await path).close();
      } catch {
        // A path that failed to open holds nothing.
      }
    },
  };
}

/**
 * Runs the entries one at a time, in order, and records each; a dropped source (its mode changed
 * since the plan, or it left the register) is recorded as `disallowed` with its reason. Exits 1
 * only when a recipe threw.
 */
export async function runCollect(
  ctx: RunContext,
  plan: {
    readonly entries: readonly CollectPlanEntry[];
    readonly dropped: readonly DroppedSource[];
  },
  deps: CollectRunDeps,
): Promise<CollectRunResult> {
  const manifest = deps.manifest ?? createManifestWriter(ctx.bucket, ctx.runId);
  const path = lazyPath(deps.openBrowser, manifest);
  let client: CorpusLawClient | null = deps.corpusLaw ?? null;
  const run: RunState = {
    ctx,
    deps,
    rows: new Map(deps.rows.map((row) => [row.id, row] as const)),
    manifest,
    browser: path.get,
    corpusLaw: () => {
      client ??= createCorpusLawClient({
        fetcher: deps.fetcher,
        bucket: ctx.bucket,
        env: ctx.env,
        log: ctx.log,
      });
      return client;
    },
  };
  const counts: Record<CollectCountKey, number> = {
    collect_saved: 0,
    collect_unchanged: 0,
    collect_challenge: 0,
    collect_disallowed: 0,
    collect_not_enabled: 0,
    collect_error: 0,
  };
  const outcomes: EntryOutcome[] = [];
  const record = (entry: EntryOutcome, host: string | null, durationMs = 0): void => {
    counts[countKeyOf(entry.outcome)] += 1;
    outcomes.push(entry);
    logOutcome(ctx.log, entry, host, durationMs);
  };
  ctx.log.info('collect.start', { sources: plan.entries.length, dropped: plan.dropped.length });
  try {
    for (const dropped of plan.dropped) {
      record(
        {
          sourceId: dropped.sourceId,
          state: null,
          action: 'none',
          outcome: { result: 'disallowed', reason: dropped.reason },
          threw: false,
        },
        null,
      );
    }
    for (const [index, entry] of plan.entries.entries()) {
      // A timed-out shard has no final outcome. Identify the pending source without logging its URL.
      ctx.log.info('collect.source_start', {
        source: entry.sourceId,
        state: entry.state,
        action: entry.action.kind,
        remaining: plan.entries.length - index - 1,
      });
      const started = performance.now();
      let outcome: CollectOutcome;
      let threw = false;
      try {
        outcome = await runEntry(run, entry);
      } catch (error) {
        // One source's failure never stops the others; its message is not logged (it can hold a URL).
        threw = true;
        outcome = { result: 'error', reason: 'exception' };
        ctx.log.error('collect.threw', {
          source: entry.sourceId,
          error: error instanceof Error ? error.name : 'Error',
        });
      }
      record(
        { sourceId: entry.sourceId, state: entry.state, action: entry.action.kind, outcome, threw },
        entry.hosts[0] ?? null,
        Math.round(performance.now() - started),
      );
    }
  } finally {
    await path.close();
    await manifest.flush();
  }
  addRunCounts(counts);
  const exitCode = outcomes.some((outcome) => outcome.threw) ? 1 : 0;
  ctx.log.info('collect.done', { ...counts, exitCode });
  return { exitCode, outcomes, counts };
}

/** The one line `collect` prints: counts only. */
export function collectSummaryLine(result: CollectRunResult): string {
  const { counts } = result;
  return [
    `collect: sources=${String(result.outcomes.length)}`,
    `saved=${String(counts.collect_saved)}`,
    `unchanged=${String(counts.collect_unchanged)}`,
    `challenge=${String(counts.collect_challenge)}`,
    `disallowed=${String(counts.collect_disallowed)}`,
    `not_enabled=${String(counts.collect_not_enabled)}`,
    `error=${String(counts.collect_error)}`,
  ].join(' ');
}
