import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import type { StageId } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { groupByHost, hostsOf, stagesNotRun, templateHosts } from './stage-plan.ts';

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
