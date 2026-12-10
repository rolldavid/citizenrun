import { beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { SourceEntrySchema, sourceHostRules } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { readManifest } from '../lib/fetch/browser-manifest.ts';
import { HostModesFileSchema, readHostModes } from '../lib/fetch/host-modes.ts';
import { NO_MODE_RULES } from '../lib/fetch/modes.ts';
import { resetRunCounts } from '../lib/run-record.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { getTestBucket, resetStorage } from '../testing/setup.ts';
import { entriesForIds, planCollect, readCollectPlan, writeCollectPlan } from './plan.ts';
import type { PlanInputs } from './plan.ts';
import { fakeBrowserPath, fakeFetcher } from './recipes/named/fakes.ts';
import { runCollect } from './run.ts';
import type { CollectRecipe } from './types.ts';

const AT = '2026-12-13T02:37:05.000Z';
const RUN_ID = 'fixture-collect-run';
const PAGE = '<!doctype html><html><body><p>Fixture board roster</p></body></html>';

function row(fields: Partial<SourceEntry> & { id: string; url: string }): SourceEntry {
  return SourceEntrySchema.parse({
    kind: 'adapter',
    name: `Fixture ${fields.id}`,
    publisher: 'Fixture publisher',
    terms_url: null,
    terms_read_on: null,
    basis: 'fixture row',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: null,
    ci_status: 'reachable',
    notes: null,
    ...fields,
  });
}

beforeEach(async () => {
  resetRunCounts();
  await resetStorage();
});

describe('one collect shard against a test bucket', () => {
  it('plans from the stored host modes, keeps the plan, and writes copies and the manifest', async () => {
    const { bucket } = await getTestBucket('data');
    // One strike on this host in an earlier run: its http row is collected through the browser.
    await bucket.putJson(
      bucketKeys.browserHostModes(),
      {
        'struck.example.test': {
          mode: 'browser',
          consecutive_challenges: 1,
          last_result: 'challenge',
          last_checked_at: '2026-12-06T02:40:00.000Z',
          since: '2026-12-06T02:40:00.000Z',
          strike_basis: 'challenge_page',
        },
      },
      HostModesFileSchema,
    );
    const rows = [
      // Both browser renders are of rows whose terms were read (ruling R2).
      row({
        id: 'zz-struck',
        url: 'https://struck.example.test/roster',
        state: 'NC',
        terms_read_on: '2026-12-09',
      }),
      row({
        id: 'zz-rendered',
        url: 'https://rendered.example.test/board',
        state: 'NC',
        terms_read_on: '2026-12-09',
        mode: 'browser',
        mode_reason: 'script_rendered',
        mode_checked_on: '2026-12-09',
      }),
      row({
        id: 'zz-list',
        url: 'https://list.example.test/',
        state: 'NC',
        recipe: 'zz-list-export',
      }),
    ];
    const listRecipe: CollectRecipe = {
      id: 'zz-list-export',
      sourceId: 'zz-list',
      state: 'NC',
      kind: 'postback',
      hosts: ['list.example.test'],
      sink: 'raw_filings',
      run: () => Promise.resolve({ result: 'unchanged', files: [], rows: null }),
    };
    const inputs: PlanInputs = {
      rows,
      rules: sourceHostRules(rows).modeRules ?? NO_MODE_RULES,
      hostModes: await readHostModes(bucket),
      recipes: new Map([[listRecipe.id, listRecipe]]),
    };
    const plan = planCollect(inputs, { states: 'all', source: null });
    expect(plan.shards).toHaveLength(3);
    await writeCollectPlan(bucket, {
      run_id: RUN_ID,
      made_at: AT,
      shards: plan.shards.map((s) => [...s]),
    });
    const stored = await readCollectPlan(bucket, RUN_ID);
    expect(stored?.shards).toEqual(plan.shards);

    const logged = captureLogger();
    const ctx = filingsRunContext({ bucket, now: AT, runId: RUN_ID, log: logged.log });
    const fetcher = fakeFetcher(bucket, () => {
      throw new Error('no plain request is made');
    });
    const path = fakeBrowserPath(bucket, () => ({ status: 200, body: PAGE }));
    const result = await runCollect(ctx, entriesForIds(plan.shards.flat(), inputs), {
      fetcher,
      rows,
      recipes: inputs.recipes,
      openBrowser: () => Promise.resolve(path),
    });
    expect(result.exitCode).toBe(0);
    expect(result.counts).toMatchObject({ collect_saved: 2, collect_unchanged: 1 });

    const keys: string[] = [];
    for await (const info of bucket.list('collected/')) {
      keys.push(info.key);
    }
    expect(keys.sort()).toEqual([
      'collected/zz-rendered/20261213T023705Z.html',
      'collected/zz-rendered/20261213T023705Z.meta.json',
      'collected/zz-struck/20261213T023705Z.html',
      'collected/zz-struck/20261213T023705Z.meta.json',
    ]);
    const manifest = await readManifest(bucket, RUN_ID);
    expect(manifest.map((entry) => [entry.source_id, entry.via, entry.run_id])).toEqual([
      ['zz-rendered', 'browser', RUN_ID],
      ['zz-struck', 'browser', RUN_ID],
    ]);
  });
});
