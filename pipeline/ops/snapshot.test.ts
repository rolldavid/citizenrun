import { OpsSnapshotSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import { fixtureContext } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  DOWN_HOST,
  QUEUED_HOST,
  WATCHED_PATH,
  writeCrawlAndFreshness,
} from './__fixtures__/zz-home.ts';
import { NEXT_CRAWL, NOW } from './__fixtures__/zz-inputs.ts';
import { buildOpsSnapshot, opsStamp, snapshotLines } from './snapshot.ts';

describe('the ops snapshot', () => {
  it('opsStamp is the UTC second of the instant', () => {
    expect(opsStamp(new Date('2026-12-07T10:43:05.123Z'))).toBe('20261207T104305Z');
  });

  it('reads the newest freshness report, counts the crawl index by host and never keeps a page', async () => {
    const bucket = createMemoryBucket();
    await writeCrawlAndFreshness(bucket);
    const { snapshot, bytes } = await buildOpsSnapshot(fixtureContext(bucket, { now: NOW }), {
      repoRoot: repoRoot(),
    });
    expect(OpsSnapshotSchema.parse(snapshot)).toEqual(snapshot);
    expect(bytes).toBe(Buffer.byteLength(JSON.stringify(snapshot)));
    // The newest report only; a fresh or unscheduled source is not listed.
    expect(snapshot.sources).toEqual([
      {
        id: 'new-a',
        status: 'never_fetched',
        last_fetch: null,
        schedule_key: 'pipeline-filings.yml#filings',
      },
      { id: 'new-b', status: 'stale', last_fetch: '2026-12-06T01:00:00.000Z', schedule_key: null },
    ]);
    const unreachable = snapshot.blockers.find((row) => row.key === `unreachable:${DOWN_HOST}`);
    expect(unreachable).toMatchObject({
      evidence: { from: 'crawl_index', count: 2 },
      next_retry_at: NEXT_CRAWL,
      state: 'TN',
    });
    expect(snapshot.blockers.some((row) => row.key === 'unreachable:up.example.gov')).toBe(false);
    expect(
      snapshot.blockers.find((row) => row.key === `technical:${QUEUED_HOST}`)?.evidence,
    ).toEqual({
      from: 'fetch_queue',
      since: '2026-12-01T00:00:00.000Z',
      count: 1,
    });
    expect(JSON.stringify(snapshot)).not.toContain(WATCHED_PATH);
    // Nothing else in the home: not known yet.
    expect(snapshot.coverage).toBeNull();
    expect(snapshot.owner_saves).toBeNull();
    expect(snapshot.schedules.some((row) => row.workflow === 'pipeline-ops.yml')).toBe(true);
    // Every item of data/owner-saves.yaml is an owner-file blocker.
    expect(snapshot.blockers.filter((row) => row.kind === 'owner_file').length).toBeGreaterThan(0);
    const lines = snapshotLines({
      snapshot,
      bytes,
      keys: { dated: '', latest: '' },
      skippedBlockers: 0,
    });
    expect(lines[1]).toBe('sources not fresh: 2');
    expect(lines[3]).toBe('coverage states: not known yet');
  });

  it('an empty home gives null parts and still lists the schedules', async () => {
    const bucket = createMemoryBucket();
    const { snapshot } = await buildOpsSnapshot(fixtureContext(bucket), { repoRoot: repoRoot() });
    expect(snapshot.sources).toBeNull();
    expect(snapshot.coverage).toBeNull();
    expect(snapshot.owner_saves).toBeNull();
    expect(snapshot.schedules.length).toBeGreaterThan(20);
  });
});
