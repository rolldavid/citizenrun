import { gzipSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { bucketKeys, versionMapKey } from '../lib/bucket.ts';
import { loadRecordsBodies } from '../lib/data-files-records.ts';
import { dataDir } from '../lib/paths.ts';
import { StageMetaSchema } from '../lib/runner.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { runDailyPlan } from './daily-plan.ts';
import { findingRebuilds, scopesWithFindings } from './finding-refresh.ts';

const now = new Date('2026-12-17T12:00:00Z');
const sha = 'a'.repeat(64);
const at = '2026-12-17T10:00:00.432Z';
const path = 'labels/findings/' + sha + '/LA.json';
const bodies = (loadRecordsBodies(dataDir()) ?? []).filter((b) => b.state === 'CO');
const row = {
  roll_call_key: 'house:119:1:17',
  measure_key: 'congress:119:hr:23',
  version_key: 'congress:119:hr:23@eh',
  text_basis: 'whole',
  text_sha256: sha,
  division_text_sha256: [],
  full_text_sha256: sha,
  raw_sha256: null,
  reason: null,
};
it('a late finding rebuilds a stored state once without scheduling a source pull', async () => {
  const bucket = createMemoryBucket({ now: () => now });
  const ctx = filingsRunContext({ bucket, now: now.toISOString() });
  await bucket.putBytes(
    versionMapKey('co-house'),
    gzipSync(JSON.stringify(row) + '\n'),
    'application/gzip',
  );
  await bucket.putBytes(path, new Uint8Array(), 'application/json');
  expect(await findingRebuilds(ctx, bodies, [])).toEqual([]);
  await bucket.putJson(
    bucketKeys.stageMeta('s13-records', 'CO'),
    {
      stage: 's13-records',
      state: 'CO',
      run_id: 'fixture',
      started_at: at,
      finished_at: at,
      git_sha: null,
      files: [],
      checks: [],
      datasets: {},
    },
    StageMetaSchema,
  );
  const plan = await runDailyPlan(ctx, new Map(), bodies);
  expect(plan.line).toBe('states=[]');
  expect(plan.build).toEqual(['CO']);
  expect(await findingRebuilds(ctx, bodies, ['CO'])).toEqual([]);
  await bucket.putBytes(versionMapKey('co-senate'), new Uint8Array([1, 2, 3]), 'application/gzip');
  expect(await findingRebuilds(ctx, bodies, [])).toEqual([]);
});
it('matches exact hashes and pass files after each state started, including the boundary second', async () => {
  const t = Date.parse(at);
  const ties = new Map([
    [
      sha,
      new Map([
        ['CO', t],
        ['IN', t + 1000],
      ]),
    ],
  ]);
  const find = async (key: string, ms: number) => {
    const bucket = createMemoryBucket({ now: () => new Date(ms) });
    await bucket.putBytes(key, new Uint8Array(), 'application/json');
    return scopesWithFindings(ties, bucket.list('labels/findings/'), now);
  };
  for (const pass of ['LA', 'LB', 'S'])
    expect(await find(path.replace('LA', pass), t - 432)).toEqual(new Set(['CO']));
  expect(await find(path, t - 433)).toEqual(new Set());
  expect(await find(path, now.getTime() + 1)).toEqual(new Set());
  expect(await find(path, t + 1000)).toEqual(new Set(['CO', 'IN']));
  for (const bad of [path + '.bak', path.replace(sha, 'b'.repeat(64)), path.replace('LA', 'xx')])
    expect(await find(bad, t)).toEqual(new Set());
});
