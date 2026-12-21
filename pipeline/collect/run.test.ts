import { beforeEach, describe, expect, it } from 'vitest';
import { BrowserManifestRowSchema } from '../lib/fetch/browser-manifest.ts';
import type { CorpusLawClient } from '../lib/fetch/recipes/corpus-law.ts';
import type { BrowserPath, FetchRequest } from '../lib/fetch/types.ts';
import { resetRunCounts, runCounts } from '../lib/run-record.ts';
import type { RunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext, memoryBucket } from '../testing/filings.ts';
import type { CollectPlanEntry, DroppedSource } from './plan.ts';
import { fakeBrowserPath, fakeFetcher, keysUnder, memoryManifest } from './recipes/named/fakes.ts';
import type { Handler } from './recipes/named/fakes.ts';
import { collectSummaryLine, runCollect } from './run.ts';
import type { CollectRunDeps } from './run.ts';
import type { CollectContext, CollectOutcome, CollectRecipe } from './types.ts';

const AT = '2026-12-13T02:37:05.000Z';
const PAGE = '<!doctype html><html><body><table><tr><td>Fixture</td></tr></table></body></html>';

beforeEach(() => {
  resetRunCounts();
});

function recipe(id: string, run: (ctx: CollectContext) => Promise<CollectOutcome>): CollectRecipe {
  return {
    id,
    sourceId: id,
    state: 'NC',
    kind: 'postback',
    hosts: [`${id}.example.test`],
    sink: 'raw_filings',
    run,
  };
}

function recipeEntry(id: string): CollectPlanEntry {
  return {
    sourceId: id,
    state: 'NC',
    url: `https://${id}.example.test/`,
    action: { kind: 'recipe', recipe: id },
    hosts: [`${id}.example.test`],
    consumer: false,
  };
}

function renderEntry(id: string, consumer = false): CollectPlanEntry {
  return {
    sourceId: id,
    state: 'NC',
    url: `https://${id}.example.test/page`,
    action: { kind: 'render' },
    hosts: [`${id}.example.test`],
    consumer,
  };
}

function mirrorEntry(id: string, mirror: 'wayback' | 'corpus_law'): CollectPlanEntry {
  return {
    sourceId: id,
    state: 'HI',
    url: `https://${id}.example.test/code`,
    action: { kind: 'mirror', mirror },
    hosts: mirror === 'wayback' ? ['archive.org', 'web.archive.org'] : ['corpuslaw.us'],
    consumer: false,
  };
}

const NO_REQUEST: Handler = () => {
  throw new Error('no request was expected');
};

function setup(
  opts: {
    handler?: Handler;
    path?: BrowserPath | null;
    recipes?: readonly CollectRecipe[];
    corpusLaw?: CorpusLawClient;
    env?: Partial<RunContext['env']>;
  } = {},
) {
  const bucket = memoryBucket();
  const logged = captureLogger();
  const base = filingsRunContext({ bucket, now: AT, log: logged.log });
  const ctx: RunContext = { ...base, env: { ...base.env, ...opts.env } };
  const fetcher = fakeFetcher(bucket, opts.handler ?? NO_REQUEST);
  const manifest = memoryManifest();
  const path = opts.path ?? null;
  const deps: CollectRunDeps = {
    fetcher,
    rows: [],
    recipes: new Map((opts.recipes ?? []).map((entry) => [entry.id, entry] as const)),
    openBrowser: path === null ? null : () => Promise.resolve(path),
    manifest,
    ...(opts.corpusLaw === undefined ? {} : { corpusLaw: opts.corpusLaw }),
  };
  const events = (event: string) =>
    logged.lines.filter((line) => line.parsed.event === event).map((line) => line.parsed);
  return { ctx, bucket, fetcher, manifest, deps, events, lines: logged.lines };
}

function run(
  made: ReturnType<typeof setup>,
  entries: readonly CollectPlanEntry[],
  dropped: readonly DroppedSource[] = [],
) {
  return runCollect(made.ctx, { entries, dropped }, made.deps);
}

describe('the collect run', () => {
  it("a recipe's challenge is recorded and the run goes on", async () => {
    const saved: CollectOutcome = { result: 'saved', files: [], rows: 3 };
    const made = setup({
      recipes: [
        recipe('zz-a', () =>
          Promise.resolve({ result: 'challenge', host: 'zz-a.example.test', marker: 'incapsula' }),
        ),
        recipe('zz-b', () => Promise.resolve(saved)),
      ],
    });
    const result = await run(made, [recipeEntry('zz-a'), recipeEntry('zz-b')]);
    expect(result.exitCode).toBe(0);
    expect(result.outcomes.map((entry) => [entry.sourceId, entry.outcome.result])).toEqual([
      ['zz-a', 'challenge'],
      ['zz-b', 'saved'],
    ]);
    expect(result.counts).toMatchObject({ collect_challenge: 1, collect_saved: 1 });
    expect(runCounts()).toMatchObject({ collect_challenge: 1, collect_saved: 1, collect_error: 0 });
    expect(made.events('collect.source_start')).toEqual([
      expect.objectContaining({ source: 'zz-a', action: 'recipe', remaining: 1 }),
      expect.objectContaining({ source: 'zz-b', action: 'recipe', remaining: 0 }),
    ]);
    expect(made.events('collect.source')).toEqual([
      expect.objectContaining({
        source: 'zz-a',
        action: 'recipe',
        result: 'challenge',
        durationMs: expect.any(Number),
        host: 'zz-a.example.test',
        marker: 'incapsula',
      }),
      expect.objectContaining({ source: 'zz-b', result: 'saved', host: 'zz-b.example.test' }),
    ]);
    expect(collectSummaryLine(result)).toBe(
      'collect: sources=2 saved=1 unchanged=0 challenge=1 disallowed=0 not_enabled=0 error=0',
    );
  });

  it('a recipe that throws is an error, the others still run, and the run exits 1', async () => {
    const made = setup({
      recipes: [
        recipe('zz-a', () => Promise.reject(new Error('https://zz-a.example.test/secret-path'))),
        recipe('zz-b', () => Promise.resolve({ result: 'not_enabled', reason: 'flag_off' })),
      ],
    });
    const result = await run(made, [recipeEntry('zz-a'), recipeEntry('zz-b')]);
    expect(result.exitCode).toBe(1);
    expect(result.outcomes.map((entry) => entry.outcome)).toEqual([
      { result: 'error', reason: 'exception' },
      { result: 'not_enabled', reason: 'flag_off' },
    ]);
    expect(made.events('collect.source')[0]).toMatchObject({ durationMs: expect.any(Number) });
    // The error's message can hold a URL: no line carries it.
    expect(made.lines.some((line) => line.raw.includes('secret-path'))).toBe(false);
  });

  it('each recipe runs with the run, the fetcher, the manifest and its own state', async () => {
    const seen: CollectContext[] = [];
    const made = setup({
      recipes: [
        recipe('zz-a', (cctx) => {
          seen.push(cctx);
          return Promise.resolve({ result: 'unchanged', files: [], rows: null });
        }),
      ],
    });
    await run(made, [recipeEntry('zz-a')]);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.fetcher).toBe(made.fetcher);
    expect(seen[0]?.manifest).toBe(made.manifest);
    expect(seen[0]?.state).toBe('NC');
    expect(seen[0]?.local).toBe(false);
    expect(seen[0]?.run.runId).toBe('fixture-run');
  });

  it('a render with no reader keeps a copy in collected/ with its sidecar', async () => {
    const made = setup();
    // The path stores its page in the run's bucket, as the real one does.
    const shared = fakeBrowserPath(made.bucket, () => ({ status: 200, body: PAGE }));
    made.deps = { ...made.deps, openBrowser: () => Promise.resolve(shared) };
    const result = await run(made, [renderEntry('zz-page')]);
    expect(result.outcomes[0]?.outcome).toMatchObject({
      result: 'saved',
      files: [{ key: 'collected/zz-page/20261213T023705Z.html', via: 'browser' }],
    });
    expect(shared.calls).toEqual([{ op: 'render', url: 'https://zz-page.example.test/page' }]);
    expect(await keysUnder(made.bucket, 'collected/')).toEqual([
      'collected/zz-page/20261213T023705Z.html',
      'collected/zz-page/20261213T023705Z.meta.json',
    ]);
    const sidecar = await made.bucket.getJson(
      'collected/zz-page/20261213T023705Z.meta.json',
      BrowserManifestRowSchema,
    );
    expect(sidecar).toMatchObject({ source_id: 'zz-page', via: 'browser', run_id: 'fixture-run' });
    expect(made.manifest.rows).toEqual([sidecar]);
  });

  it('a render a reader reads leaves the page in the cache and keeps no copy', async () => {
    const made = setup();
    const path = fakeBrowserPath(made.bucket, () => ({ status: 200, body: PAGE }));
    made.deps = { ...made.deps, openBrowser: () => Promise.resolve(path) };
    const result = await run(made, [renderEntry('zz-page', true)]);
    expect(result.outcomes[0]?.outcome).toEqual({ result: 'saved', files: [], rows: null });
    expect(await keysUnder(made.bucket, 'collected/')).toEqual([]);
  });

  it("a challenged render is the source's challenge, with the host and marker", async () => {
    const made = setup();
    const path = fakeBrowserPath(made.bucket, () => ({
      kind: 'challenge',
      status: 403,
      marker: 'cloudflare',
    }));
    made.deps = { ...made.deps, openBrowser: () => Promise.resolve(path) };
    const result = await run(made, [renderEntry('zz-page')]);
    expect(result.exitCode).toBe(0);
    expect(result.outcomes[0]?.outcome).toEqual({
      result: 'challenge',
      host: 'zz-page.example.test',
      marker: 'cloudflare',
    });
  });

  it('a job with no browser refuses a render with needs_browser', async () => {
    const made = setup();
    const result = await run(made, [renderEntry('zz-page')]);
    expect(result.outcomes[0]?.outcome).toEqual({ result: 'disallowed', reason: 'needs_browser' });
    expect(made.events('collect.needs_browser')).toHaveLength(1);
  });

  it('a Corpus Law mirror without the key is corpus_law.no_key and makes no request', async () => {
    const requests: FetchRequest[] = [];
    const made = setup({
      handler: (req) => {
        requests.push(req);
        throw new Error('no request was expected');
      },
    });
    const result = await run(made, [mirrorEntry('zz-code', 'corpus_law')]);
    expect(result.outcomes[0]?.outcome).toEqual({
      result: 'not_enabled',
      reason: 'corpus_law.no_key',
    });
    expect(requests).toEqual([]);
    expect(made.events('corpus_law.no_key')).toEqual([
      expect.objectContaining({ source: 'zz-code' }),
    ]);
    expect(result.counts.collect_not_enabled).toBe(1);
  });

  it("with the key, Corpus Law's search for the code is kept as a mirror copy", async () => {
    const searches: unknown[] = [];
    const client: CorpusLawClient = {
      listCoverage: () => Promise.reject(new Error('not used')),
      getNode: () => Promise.reject(new Error('not used')),
      search(args) {
        searches.push(args);
        return Promise.resolve({
          kind: 'ok',
          value: { text: '[{"node_id":"fixture-node"}]', json: [{ node_id: 'fixture-node' }] },
          readAt: '2026-12-13T02:40:00.000Z',
        });
      },
    };
    const made = setup({ corpusLaw: client, env: { CORPUS_LAW_KEY: 'fixture-key' } });
    const result = await run(made, [mirrorEntry('zz-code', 'corpus_law')]);
    expect(searches).toEqual([{ query: 'zz-code', jurisdiction: 'HI', limit: 10 }]);
    expect(result.outcomes[0]?.outcome).toMatchObject({
      result: 'saved',
      files: [{ key: 'collected/zz-code/20261213T023705Z.json', via: 'corpus_law' }],
    });
    expect(made.manifest.rows[0]).toMatchObject({
      url: 'https://zz-code.example.test/code',
      final_url: 'https://corpuslaw.us/api/mcp',
      fetched_at: '2026-12-13T02:40:00.000Z',
      via: 'corpus_law',
      capture: null,
    });
    // The key is never written anywhere.
    for (const key of await keysUnder(made.bucket, '')) {
      const body = await made.bucket.getBytes(key);
      expect(Buffer.from(body ?? new Uint8Array()).toString('utf8')).not.toContain('fixture-key');
    }
  });

  it('a Wayback mirror keeps the capture, citing the original URL with the capture time', async () => {
    const original = 'https://zz-gone.example.test/code';
    const captureUrl = `https://web.archive.org/web/20240102030405id_/${original}`;
    const made = setup({
      handler: (req) => {
        if (req.url.startsWith('https://archive.org/wayback/available')) {
          return {
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              archived_snapshots: {
                closest: {
                  available: true,
                  url: `http://web.archive.org/web/20240102030405/${original}`,
                  timestamp: '20240102030405',
                  status: '200',
                },
              },
            }),
          };
        }
        if (req.url === captureUrl) {
          return { status: 200, contentType: 'text/html', body: PAGE };
        }
        throw new Error(`unexpected request ${req.url}`);
      },
    });
    const result = await run(made, [mirrorEntry('zz-gone', 'wayback')]);
    expect(result.outcomes[0]?.outcome).toMatchObject({
      result: 'saved',
      files: [
        {
          key: 'collected/zz-gone/20261213T023705Z.html',
          url: original,
          via: 'wayback',
          capture: { url: captureUrl, capturedAt: '2024-01-02T03:04:05.000Z' },
        },
      ],
    });
    // The holding copy is gone; only the copy and its sidecar stay.
    expect(await keysUnder(made.bucket, 'collected/')).toEqual([
      'collected/zz-gone/20261213T023705Z.html',
      'collected/zz-gone/20261213T023705Z.meta.json',
    ]);
  });

  it('a source dropped since the plan, and an unknown recipe, are recorded without a request', async () => {
    const made = setup();
    const result = await run(
      made,
      [recipeEntry('zz-missing')],
      [{ sourceId: 'zz-local', reason: 'local_only' }],
    );
    expect(result.exitCode).toBe(0);
    expect(result.outcomes.map((entry) => [entry.sourceId, entry.outcome])).toEqual([
      ['zz-local', { result: 'disallowed', reason: 'local_only' }],
      ['zz-missing', { result: 'error', reason: 'unknown_recipe' }],
    ]);
    expect(made.events('collect.source_start')).toEqual([
      expect.objectContaining({ source: 'zz-missing', remaining: 0 }),
    ]);
    expect(made.events('collect.source')[0]).toMatchObject({ source: 'zz-local', durationMs: 0 });
    expect(made.fetcher.requests).toEqual([]);
  });

  it('opens the browser path once for the run and closes it at the end', async () => {
    const made = setup();
    let opened = 0;
    let closed = 0;
    const path = fakeBrowserPath(made.bucket, () => ({ status: 200, body: PAGE }));
    made.deps = {
      ...made.deps,
      openBrowser: () => {
        opened += 1;
        return Promise.resolve({
          ...path,
          close: () => {
            closed += 1;
            return Promise.resolve();
          },
        });
      },
    };
    await run(made, [renderEntry('zz-one', true), renderEntry('zz-two', true)]);
    expect([opened, closed]).toEqual([1, 1]);
    await run(made, [recipeEntry('zz-none')]);
    expect([opened, closed]).toEqual([1, 1]);
  });
});
