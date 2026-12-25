import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordsStateKey } from '../../lib/bucket.ts';
import { makeFetcher, removeStateDirs } from '../../lib/fetch/test-fakes.ts';
import { runStage } from '../../lib/runner.ts';
import { createRecordsOpenstatesStage } from '../../records/openstates.ts';
import { FIXTURE_BODIES, stubRecordsMethod } from '../../records/openstates.fixtures.ts';
import type * as DataFilesModule from '../../lib/data-files.ts';
import { DumpCursorSchema } from '../../records/rows.ts';
import type { DumpCursor } from '../../records/rows.ts';
import type { MemoryBucket } from '../../testing/memory-bucket.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { DumpNotFound, locateDump, previousMonth } from './locate.ts';
import { dumpUrl } from './range.ts';
import { buildDump, rangeHandler } from './testing-dump.ts';

vi.mock('../../lib/data-files', async (importOriginal) => {
  const real = await importOriginal<typeof DataFilesModule>();
  const fixtures = await import('../../records/openstates.fixtures.ts');
  const emptyDir = mkdtempSync(join(tmpdir(), 'records-bodies-'));
  return {
    ...real,
    loadRecordsFiles: () => ({
      ...real.loadRecordsFiles(emptyDir),
      bodies: fixtures.FIXTURE_BODIES,
    }),
  };
});

const NOW = new Date('2026-12-03T12:00:00.000Z');
const LAST_MODIFIED = 'Sun, 01 Nov 2026 01:37:31 GMT';
const DUMP = buildDump([{ name: 'opencivicdata_jurisdiction', columns: ['id'], rows: [] }]);

afterEach(async () => {
  await removeStateDirs();
});

async function context(months: readonly string[]) {
  const files = Object.fromEntries(months.map((month) => [dumpUrl(month), DUMP]));
  const made = await makeFetcher({ handler: rangeHandler(files) });
  return {
    ...made,
    ctx: fixtureContext({ bucket: made.bucket, fetcher: made.fetcher, now: NOW }),
  };
}

describe('the new dump and the cursor', () => {
  it('current month, then the month before', async () => {
    const previous = await context(['2026-11']);
    expect(await locateDump(previous.ctx)).toEqual({
      month: '2026-11',
      url: dumpUrl('2026-11'),
      lastModified: LAST_MODIFIED,
      bytes: DUMP.byteLength,
    });
    expect(previous.transport.pages().map((page) => [page.url, page.headers['Range']])).toEqual([
      [dumpUrl('2026-12'), 'bytes=0-0'],
      [dumpUrl('2026-11'), 'bytes=0-0'],
    ]);

    const current = await context(['2026-11', '2026-12']);
    expect((await locateDump(current.ctx)).month).toBe('2026-12');
    expect(current.transport.pages()).toHaveLength(1);

    const none = await context([]);
    await expect(locateDump(none.ctx)).rejects.toThrow(DumpNotFound);
    expect(previousMonth('2027-01')).toBe('2026-12');
  });

  it('cursor not newer means nothing to do', async () => {
    const { ctx, transport, bucket } = await context(['2026-11']);
    const cursor: DumpCursor = {
      states: {
        NC: {
          dump_month: '2026-11',
          last_modified: LAST_MODIFIED,
          finished_at: '2026-11-02T00:00:00.000Z',
        },
        TX: {
          dump_month: '2026-11',
          last_modified: LAST_MODIFIED,
          finished_at: '2026-11-02T00:00:00.000Z',
        },
      },
    };
    await bucket.putJson(recordsStateKey('dump-cursor.json'), cursor, DumpCursorSchema);
    const before = (bucket as MemoryBucket).keys();
    const stage = createRecordsOpenstatesStage(stubRecordsMethod(), { states: ['NC', 'TX'] });
    const result = await runStage(stage, ctx, ['NC', 'TX'], { dryRun: false });
    expect(result.exitCode).toBe(0);
    expect(result.summaries.map((s) => s.status)).toEqual(['skipped', 'skipped']);
    // Only the one-byte probes of the two months: no table of contents and no table.
    expect(transport.pages().map((page) => page.headers['Range'])).toEqual([
      'bytes=0-0',
      'bytes=0-0',
    ]);
    // Nothing is written but the fetcher's robots cache.
    const written = (bucket as MemoryBucket).keys().filter((key) => !before.includes(key));
    expect(written.filter((key) => !key.startsWith('cache/robots/'))).toEqual([]);
    expect(FIXTURE_BODIES.map((b) => b.state)).toContain('TX');
  });
});
