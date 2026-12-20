import { describe, expect, it } from 'vitest';
import { fixtureContext } from '../../extract/queue.fixtures.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { runStage, type RunContext, type StageId } from '../../lib/runner.ts';
import {
  EDITION_RECORD_FILE,
  EditionRecordSchema,
  type EditionRecord,
} from '../../sources/dataset.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  DISTRICT_HISTORY,
  districtHistory,
  districtMatches,
  geometryDigest,
} from './district-history.ts';

const file = 'tl_2022_12_sldl.zip';
const edition = '2022',
  dataset = 'tiger-sld-past';
const receipt = bucketKeys.dataset(dataset, edition, EDITION_RECORD_FILE);
const layer = { year: 2022, layer: 'sldl', file, pastSha256: 'a'.repeat(64) } as const;
const current = 'tiger:sldl:12007';
async function seed(
  ctx: RunContext,
  id: StageId,
  name: string,
  rows: readonly Record<string, unknown>[],
) {
  const result = await runStage(
    {
      id,
      milestone: 2,
      blockingChecks: [],
      states: () => Promise.resolve(['FL']),
      async run(_ctx, _state, opts) {
        return { files: [await opts.out.writeRows(name, rows)], checks: [], datasets: {} };
      },
    },
    ctx,
    ['FL'],
    { dryRun: false },
  );
  expect(result.exitCode).toBe(0);
}
function archive(sha: string): EditionRecord {
  return {
    edition,
    dataset,
    downloaded_on: '2026-11-01',
    source_url: 'https://example.test/maps',
    seeded: false,
    files: [
      { name: file, sha256: sha.repeat(64), bytes: 22, url: null, etag: null, last_modified: null },
    ],
  };
}
async function setup() {
  const ctx = fixtureContext(createMemoryBucket(), { runId: 'district-history-1' });
  await seed(ctx, 's01-base', 'geometry', [{ id: 'current' }]);
  await ctx.bucket.putJson(receipt, archive('a'), EditionRecordSchema);
  const fresh = {
    stateFips: '12',
    geometrySha256: await geometryDigest(ctx, 'FL'),
    layers: [layer],
    overlap: new Map([['2022|sldl|12009', current]]),
  };
  const saved = await districtHistory(ctx, 'FL', fresh);
  await seed(ctx, 's07-results', DISTRICT_HISTORY, saved);
  return { ctx, fresh, saved };
}
describe('the district overlap receipt', () => {
  it('keeps a proved renumbering across retries, including a skipped MEDSL layer, without duplicating it', async () => {
    const { ctx, fresh, saved } = await setup();
    expect(districtMatches(saved, '12')).toEqual({ overlap: fresh.overlap, overlapYears: [2022] });
    expect(await districtHistory(ctx, 'FL')).toEqual(saved);
    expect(await districtHistory(ctx, 'FL', fresh)).toEqual(saved);
    expect(await districtHistory(ctx, 'FL', { ...fresh, layers: [] })).toEqual(saved);
    const redrawn = await districtHistory(ctx, 'FL', { ...fresh, overlap: new Map() });
    expect(districtMatches(redrawn, '12').overlap.size).toBe(0);
  });
  it('does not carry old matches across a change of either map or a concurrent base rebuild', async () => {
    const { ctx, fresh } = await setup();
    await ctx.bucket.putJson(receipt, archive('b'), EditionRecordSchema);
    expect(await districtHistory(ctx, 'FL')).toEqual([]);
    await expect(districtHistory(ctx, 'FL', fresh)).rejects.toThrow('Past geometry changed');
    await ctx.bucket.putJson(receipt, archive('a'), EditionRecordSchema);
    await seed(ctx, 's01-base', 'geometry', [{ id: 'new' }]);
    expect(await districtHistory(ctx, 'FL')).toEqual([]);
    await expect(districtHistory(ctx, 'FL', fresh)).rejects.toThrow('Geometry changed');
  });
  it('stops before writing when the receipt is unreadable, and rejects duplicates and cross-state matches', async () => {
    const { ctx, fresh, saved } = await setup();
    expect(() => districtMatches(saved, '13')).toThrow('state mismatch');
    expect(() => districtMatches([...saved, ...saved], '12')).toThrow('Repeated');
    for (const entry of [
      ['2022|sldl|12010', current],
      ['2022|sldl|12010', 'tiger:sldu:12010'],
      ['2022|sldl|13001', 'tiger:sldl:12001'],
    ] as const) {
      const overlap = new Map(fresh.overlap);
      overlap.set(entry[0], entry[1]);
      await expect(districtHistory(ctx, 'FL', { ...fresh, overlap })).rejects.toThrow('Ambiguous');
    }
    await ctx.bucket.delete([receipt]);
    await expect(districtHistory(ctx, 'FL')).rejects.toThrow('Missing past');
  });
});
