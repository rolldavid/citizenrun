import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { SnapshotSource } from '../lib/data-files.ts';
import type { BrowserSession } from '../lib/fetch/browser.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { createRunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { SnapshotSidecarSchema, runSnapshots } from './archiver.ts';
import {
  buildSnapshotInventory,
  classifySnapshotOutcome,
  reconcileSnapshotRun,
  recordSnapshotOutcomes,
  writeSnapshotInventoryPlan,
} from './snapshot-plan.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'debug',
  PIPELINE_RUN_ID: null,
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

const UNUSED_BROWSER = (): Promise<BrowserSession> =>
  Promise.reject(new Error('browser_not_installed'));

describe('split snapshot archive inventory, acquisition, disposition and taxonomy', () => {
  it('exercises an archive-only source, a blocked source, and a failed source together in one fixture while preserving prior archives and reconciling hourly overlap', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();

    const archiveOnlyUrl = 'https://archive-only.example.invalid/candidates.csv';
    const blockedUrl = 'https://blocked.example.invalid/candidates.csv';
    const failingParserPage = 'https://broken-parser.example.invalid/index.html';
    const missingBrowserUrl = 'https://browser-dep.example.invalid/export';
    const unchangedUrl = 'https://steady.example.invalid/list.csv';

    const sources: readonly SnapshotSource[] = [
      {
        source: 'zz-archive-only',
        state: 'AL',
        always: true,
        recipe: { kind: 'get', url: archiveOnlyUrl },
      },
      {
        source: 'zz-blocked-src',
        state: 'TX',
        always: true,
        blocked: true,
        recipe: { kind: 'get', url: blockedUrl },
      },
      {
        source: 'zz-failed-src',
        state: 'NJ',
        always: true,
        recipe: { kind: 'discover_get', page: failingParserPage, link_pattern: '[invalid-regex(' },
      },
      {
        source: 'zz-missing-dep',
        state: 'WA',
        always: true,
        recipe: {
          kind: 'playwright_export',
          url: missingBrowserUrl,
          export_button_text: 'Export CSV',
        },
      },
      {
        source: 'zz-unchanged-src',
        state: 'MA',
        always: true,
        recipe: { kind: 'get', url: unchangedUrl },
      },
    ];

    // Seed valid prior archived files for BOTH the failing source and the unchanged source.
    const priorFailedBody = new TextEncoder().encode('office,candidate\nMayor,Alex Example\n');
    const priorFailedSha = createHash('sha256').update(priorFailedBody).digest('hex');
    const priorFailedKey = bucketKeys.rawFilings(
      'NJ',
      '2026-12-28',
      'zz-failed-src',
      '055300',
      'csv',
    );
    await bucket.putBytes(priorFailedKey, priorFailedBody, 'text/csv');
    await bucket.putJson(
      bucketKeys.rawFilingsSidecar('NJ', '2026-12-28', 'zz-failed-src', '055300'),
      {
        url: 'https://broken-parser.example.invalid/prior.csv',
        fetched_at: '2026-12-28T05:53:00.000Z',
        status: 200,
        etag: null,
        last_modified: null,
        sha256: priorFailedSha,
        bytes: priorFailedBody.byteLength,
      },
      SnapshotSidecarSchema,
    );

    const steadyBody = new TextEncoder().encode('office,candidate\nCouncil,Jordan Sample\n');
    const steadySha = createHash('sha256').update(steadyBody).digest('hex');
    const priorSteadyKey = bucketKeys.rawFilings(
      'MA',
      '2026-12-28',
      'zz-unchanged-src',
      '055300',
      'csv',
    );
    await bucket.putBytes(priorSteadyKey, steadyBody, 'text/csv');
    await bucket.putJson(
      bucketKeys.rawFilingsSidecar('MA', '2026-12-28', 'zz-unchanged-src', '055300'),
      {
        url: unchangedUrl,
        fetched_at: '2026-12-28T05:53:00.000Z',
        status: 200,
        etag: '"v1"',
        last_modified: null,
        sha256: steadySha,
        bytes: steadyBody.byteLength,
      },
      SnapshotSidecarSchema,
    );

    const freshArchiveBody = new TextEncoder().encode(
      'office,candidate\nTreasurer,Casey Fixture\n',
    );
    const fetcher: Fetcher = {
      async fetch(req) {
        if (req.url === failingParserPage) {
          const html = new TextEncoder().encode('<html><a href="list.csv">List</a></html>');
          const sha = createHash('sha256').update(html).digest('hex');
          const cacheKey = bucketKeys.rawCache(sha, 'html');
          await bucket.putBytes(cacheKey, html, 'text/html');
          return {
            kind: 'ok',
            finalUrl: req.url,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: sha,
            bytes: html.byteLength,
            cacheKey,
          };
        }
        throw new Error(`unexpected fetch ${req.url}`);
      },
      async download(req, targetKey) {
        const bytes = req.url === archiveOnlyUrl ? freshArchiveBody : steadyBody;
        const written = await bucket.putBytes(targetKey, bytes, 'text/csv');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/csv',
          etag: '"v1"',
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: targetKey,
        };
      },
      stream: () => Promise.reject(new Error('unused')),
    };

    const now = new Date('2026-12-29T05:53:00.000Z');
    const planId = 'snapshots-fixture-1';
    const ctx = createRunContext({
      env: { ...ENV, PIPELINE_RUN_ID: planId },
      now,
      bucket,
      fetcher,
      log,
    });

    // Phase 1: Inventory splits blocked/restricted from eligible shards.
    const plan = buildSnapshotInventory(sources, {
      planId,
      today: '2026-12-29',
      now,
      states: 'all',
      maxShards: 4,
    });
    await writeSnapshotInventoryPlan(bucket, plan);
    expect(plan.restricted).toEqual([
      { source: 'zz-blocked-src', state: 'TX', category: 'restriction', reason: 'blocked' },
    ]);
    expect(plan.eligible_sources).toEqual([
      'zz-archive-only',
      'zz-failed-src',
      'zz-missing-dep',
      'zz-unchanged-src',
    ]);

    // Phase 2: Acquisition runs each shard independently and records sanitized outcomes.
    for (const shard of plan.shards) {
      const outcomes = await runSnapshots(ctx, sources, {
        includeBlocked: false,
        states: 'all',
        sources: shard.sources,
        browser: UNUSED_BROWSER,
      });
      await recordSnapshotOutcomes(ctx, planId, outcomes);
    }

    // Phase 3: Disposition reconciles all sources + overlapping hourly route with distinct taxonomy.
    const summary = await reconcileSnapshotRun(bucket, plan, {
      hourlyExpectedSourceIds: ['zz-archive-only', 'zz-failed-src'],
    });

    expect(summary.ok).toBe(false);
    expect(summary.countsByCategory).toEqual({
      saved: 1,
      unchanged: 1,
      restriction: 1,
      missing_dependency: 1,
      parser_error: 1,
      transport_error: 0,
    });
    expect(summary.missingEligibleSources).toEqual([]);
    expect(summary.failedSources).toEqual([
      {
        source: 'zz-failed-src',
        state: 'NJ',
        category: 'parser_error',
        reason: 'parser_error',
        priorPreserved: true,
      },
      {
        source: 'zz-missing-dep',
        state: 'WA',
        category: 'missing_dependency',
        reason: 'browser',
        priorPreserved: false,
      },
    ]);
    // Overlapping hourly route reconciled against the exact same expected source IDs.
    expect(summary.hourlyOverlap).toEqual({
      expectedHourlyIds: ['zz-archive-only', 'zz-failed-src'],
      coveredByDailyInventory: ['zz-archive-only', 'zz-failed-src'],
      missingFromDailyInventory: [],
      hourlyIdsWithFailedAcquisition: ['zz-failed-src'],
    });

    // Valid prior archived files remain completely intact!
    expect(await bucket.getBytes(priorFailedKey)).toEqual(priorFailedBody);
    expect(await bucket.getBytes(priorSteadyKey)).toEqual(steadyBody);

    // Verify distinct taxonomy classification helper directly.
    expect(
      classifySnapshotOutcome({
        source: 'a',
        state: 'NJ',
        result: 'error',
        reason: 'timeout',
        bytes: null,
      }),
    ).toBe('transport_error');
    expect(
      classifySnapshotOutcome({
        source: 'b',
        state: 'NJ',
        result: 'disallowed',
        reason: 'robots',
        bytes: null,
      }),
    ).toBe('restriction');
  });
});
