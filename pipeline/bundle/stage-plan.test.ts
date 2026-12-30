import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import type { StageId } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { calendarInput } from '../stages/shared/calendar-input.ts';
import { stageMeta } from './testing/rows.ts';
import {
  calendarPlan,
  groupByHost,
  hostsOf,
  resultsOfficesInput,
  staleCalendar,
  staleResults,
  staleResultsStates,
  stagesNotRun,
  templateHosts,
} from './stage-plan.ts';

function hosts(entries: Record<string, string[]>): Map<string, Set<string>> {
  return new Map(Object.entries(entries).map(([state, list]) => [state, new Set(list)]));
}

describe('the bundle stage plan', () => {
  it('reads the hosts of every http(s) URL, lower-cased', () => {
    const text =
      "url: 'https://Law.Example.gov/a/b'\nsource: http://www.zz.example.org/x?y=1\nnote: not-a-url.example";
    expect([...hostsOf(text)].sort()).toEqual(['law.example.gov', 'www.zz.example.org']);
  });

  it('keeps states apart unless they name a common host, transitively', () => {
    const groups = groupByHost(
      hosts({
        VT: ['legislature.vermont.example'],
        DE: ['delcode.example', 'shared.example'],
        CA: ['leginfo.example'],
        NE: ['shared.example', 'nebraska.example'],
        AK: ['nebraska.example'],
      }),
    );
    expect(groups).toEqual([['AK', 'DE', 'NE'], ['CA'], ['VT']]);
  });

  it('a state with no host is a group of its own', () => {
    expect(groupByHost(hosts({ WY: [], WV: [] }))).toEqual([['WV'], ['WY']]);
  });

  it('reads a template file and every yaml file of a template folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'stage-plan-'));
    writeFileSync(join(dir, 'de.yaml'), 'url: https://delcode.example/t15\n');
    mkdirSync(join(dir, 'ca', 'parts'), { recursive: true });
    writeFileSync(join(dir, 'ca', 'state.yaml'), 'url: https://leginfo.example/a\n');
    writeFileSync(join(dir, 'ca', 'parts', 'county.yaml'), 'url: https://shared.example/b\n');
    writeFileSync(join(dir, 'ca', 'notes.txt'), 'https://ignored.example/\n');
    const out = await templateHosts([
      { state: 'DE', path: join(dir, 'de.yaml') },
      { state: 'CA', path: join(dir, 'ca') },
    ]);
    expect([...(out.get('DE') ?? [])]).toEqual(['delcode.example']);
    expect([...(out.get('CA') ?? [])].sort()).toEqual(['leginfo.example', 'shared.example']);
  });

  it("names every stage and state whose _meta.json is missing or another run's", async () => {
    const bucket = createMemoryBucket();
    const meta = (stage: StageId, state: string, runId: string) =>
      bucket.putJson(
        bucketKeys.stageMeta(stage, state),
        {
          stage,
          state,
          run_id: runId,
          started_at: '2026-12-09T09:00:00.000Z',
          finished_at: '2026-12-09T09:01:00.000Z',
          git_sha: null,
          files: [],
          checks: [],
          datasets: {},
        },
        StageMetaSchema,
      );
    for (const stage of ['s03-templates', 's04-expand', 's05-deadlines'] as const) {
      await meta(stage, 'DE', '4242-1');
    }
    await meta('s03-templates', 'VT', '4242-2');
    await meta('s04-expand', 'VT', '4241-1');
    expect(await stagesNotRun(bucket, ['VT', 'DE'], '4242')).toEqual([
      's04-expand:VT',
      's05-deadlines:VT',
    ]);
    expect(await stagesNotRun(bucket, ['DE'], '4242')).toEqual([]);
    // A run id is matched whole, never as a prefix of a longer one.
    expect(await stagesNotRun(bucket, ['DE'], '424')).toHaveLength(3);
  });
});

describe('office calendar dependencies', () => {
  const later = '2026-11-01T01:00:00.000Z';
  const known = stageMeta('s02-known', 'NH', {
    finished_at: later,
    files: [
      { name: 'office_refs', rows: 1, sha256: 'a'.repeat(64) },
      { name: 'offices', rows: 1, sha256: 'b'.repeat(64) },
    ],
  });
  const templates = stageMeta('s03-templates', 'NH');
  const expand = stageMeta('s04-expand', 'NH');
  const deadlines = stageMeta('s05-deadlines', 'NH');

  it('rebuilds only stale states alongside the requested states and preserves host grouping', async () => {
    const bucket = createMemoryBucket();
    const dir = mkdtempSync(join(tmpdir(), 'stage-plan-'));
    const files = ['VT', 'NH', 'DE', 'RI'].map((state) => {
      const path = join(dir, state + '.yaml');
      writeFileSync(path, 'url: https://shared.example/rules');
      return { state, path };
    });
    for (const meta of [
      ...files.map(({ state }) => stageMeta('s01-base', state)),
      known,
      templates,
      expand,
      deadlines,
      stageMeta('s02-known', 'RI'),
      stageMeta('s04-expand', 'DE'),
      stageMeta('s05-deadlines', 'DE'),
    ])
      await bucket.putJson(bucketKeys.stageMeta(meta.stage, meta.state), meta, StageMetaSchema);
    const keys = bucket.keys();
    expect(await calendarPlan(bucket, files, ['VT'])).toEqual({
      groups: ['NH,VT'],
      coverage: { base: 4, known: 2, expanded: 2, deadlines: 2 },
      stale: ['NH (s02-known/s04-expand, s02-known/s05-deadlines)'],
      staleResults: [],
    });
    expect((await calendarPlan(bucket, files, 'all')).groups).toEqual(['DE,NH,RI,VT']);
    expect(bucket.keys()).toEqual(keys);
  });

  it('skips states/territories without s01-base output when wanted is all, while including those with s01-base', async () => {
    const bucket = createMemoryBucket();
    const dir = mkdtempSync(join(tmpdir(), 'stage-plan-territory-'));
    const files = ['PR', 'GU', 'DE'].map((state) => {
      const path = join(dir, state + '.yaml');
      writeFileSync(path, `url: https://${state.toLowerCase()}.example/rules`);
      return { state, path };
    });
    // DE and GU have s01-base output; PR has a template file but no s01-base metadata yet.
    for (const state of ['DE', 'GU']) {
      await bucket.putJson(
        bucketKeys.stageMeta('s01-base', state),
        stageMeta('s01-base', state),
        StageMetaSchema,
      );
    }
    const allPlan = await calendarPlan(bucket, files, 'all');
    expect(allPlan.groups).toEqual(['DE', 'GU']);
    expect(allPlan.coverage.base).toBe(2);

    // Explicit state requests continue to schedule the requested state.
    const explicitPlan = await calendarPlan(bucket, files, ['PR']);
    expect(explicitPlan.groups).toEqual(['PR']);
  });

  it('uses the exact file hashes when present and ignores unrelated updates', () => {
    const stages = {
      templates,
      known,
      expand: { ...expand, checks: [calendarInput(known, 's04-expand')] },
      deadlines: { ...deadlines, checks: [calendarInput(known, 's05-deadlines')] },
    };
    expect(staleCalendar(stages)).toEqual([]);
    const changed = { ...known, files: known.files.filter((f) => f.name !== 'offices') };
    expect(staleCalendar({ ...stages, known: changed })).toEqual(['s02-known/s05-deadlines']);
  });

  it('detects overlap with an upstream refresh and skips absent optional inputs', () => {
    expect(staleCalendar({ known: null, templates, expand, deadlines })).toEqual([]);
    expect(staleCalendar({ known, templates, expand: null, deadlines: null })).toEqual([]);
    expect(
      staleCalendar({
        known: null,
        templates: { ...templates, finished_at: later },
        expand: { ...expand, finished_at: later },
        deadlines,
      }),
    ).toEqual(['s03-templates/s04-expand', 's04-expand/s05-deadlines']);
    expect(staleCalendar({ known: null, templates, expand: null, deadlines })).toEqual([
      's04-expand/s05-deadlines',
    ]);
  });

  it('marks s07-results stale when s04-expand is updated in one state', async () => {
    const earlier = '2026-11-01T00:00:00.000Z';
    const updated = '2026-11-01T02:00:00.000Z';
    const nhExpand = stageMeta('s04-expand', 'NH', {
      started_at: updated,
      finished_at: updated,
      files: [
        { name: 'office_refs', rows: 10, sha256: 'c'.repeat(64) },
        { name: 'offices', rows: 10, sha256: 'd'.repeat(64) },
      ],
    });
    const nhResults = stageMeta('s07-results', 'NH', {
      started_at: earlier,
      finished_at: earlier,
    });
    const deExpand = stageMeta('s04-expand', 'DE', {
      started_at: earlier,
      finished_at: earlier,
    });
    const deResults = stageMeta('s07-results', 'DE', {
      started_at: updated,
      finished_at: updated,
    });

    expect(staleResults({ expand: nhExpand, results: nhResults })).toEqual([
      's04-expand/s07-results',
    ]);
    expect(staleResults({ expand: deExpand, results: deResults })).toEqual([]);
    expect(staleResults({ expand: null, results: nhResults })).toEqual([]);
    expect(staleResults({ expand: nhExpand, results: null })).toEqual([]);

    // When results records exact expanded office hashes, an unchanged rebuild is not stale,
    // while a change to offices marks results stale.
    const nhResultsWithHash = { ...nhResults, checks: [resultsOfficesInput(nhExpand)] };
    expect(staleResults({ expand: nhExpand, results: nhResultsWithHash })).toEqual([]);
    const nhExpandChanged = {
      ...nhExpand,
      files: [
        { name: 'office_refs', rows: 12, sha256: 'c'.repeat(64) },
        { name: 'offices', rows: 12, sha256: 'e'.repeat(64) },
      ],
    };
    expect(staleResults({ expand: nhExpandChanged, results: nhResultsWithHash })).toEqual([
      's04-expand/s07-results',
    ]);

    const bucket = createMemoryBucket();
    const dir = mkdtempSync(join(tmpdir(), 'stage-plan-results-'));
    const files = ['NH', 'DE'].map((state) => {
      const path = join(dir, state + '.yaml');
      writeFileSync(path, 'url: https://example.test/rules');
      return { state, path };
    });
    for (const meta of [
      stageMeta('s01-base', 'NH'),
      stageMeta('s01-base', 'DE'),
      nhExpand,
      nhResults,
      deExpand,
      deResults,
    ]) {
      await bucket.putJson(bucketKeys.stageMeta(meta.stage, meta.state), meta, StageMetaSchema);
    }

    expect(await staleResultsStates(bucket, ['NH', 'DE'])).toEqual(['NH']);
    const plan = await calendarPlan(bucket, files, ['DE']);
    expect(plan.staleResults).toEqual(['NH']);
    // Calendar staleness remains separate so full bundle publishing is not blocked by results lag.
    expect(plan.stale).toEqual([]);
  });
});
