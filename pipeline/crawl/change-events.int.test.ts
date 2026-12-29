import { beforeEach, describe, expect, it } from 'vitest';
import { NO_FETCHER } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { getTestBucket, resetStorage, testRunId } from '../testing/setup.ts';
import { changeEventKeys, readChangeEvents, writeChangeEvents } from './change-events.ts';
import type { ChangeEvent } from './change-events.ts';

async function context(now: string): Promise<RunContext> {
  const { bucket } = await getTestBucket('data');
  return fixtureContext({ bucket, fetcher: NO_FETCHER, now: new Date(now), runId: testRunId() });
}

function event(path: string, observedAt: string, kind: ChangeEvent['kind']): ChangeEvent {
  return {
    url: `https://www.zz-fixture.example.test/${path}`,
    host: 'www.zz-fixture.example.test',
    state: 'NC',
    site_key: 'nc-zz-fixture-town',
    category: 'unit',
    page_kind: 'site',
    kind,
    previous_change_sha256: kind === 'new' ? null : 'a'.repeat(64),
    change_sha256: kind === 'gone' ? null : 'b'.repeat(64),
    previous_text_sha256: kind === 'new' ? null : 'd'.repeat(64),
    text_sha256: kind === 'gone' ? null : 'c'.repeat(64),
    observed_at: observedAt,
    previous_checked_at: kind === 'new' ? null : '2026-12-01T04:30:00.000Z',
  };
}

async function collect(iterable: AsyncIterable<ChangeEvent>): Promise<ChangeEvent[]> {
  const out: ChangeEvent[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
}

beforeEach(async () => {
  await resetStorage();
});

describe('change events in the store', () => {
  it('round trip', async () => {
    const day1 = await context('2026-12-02T09:00:00.000Z');
    const day2 = await context('2026-12-03T09:00:00.000Z');
    const before = event('zz-old', '2026-12-01T04:30:00.000Z', 'changed');
    const a1 = event('zz-a1', '2026-12-02T04:30:00.000Z', 'new');
    const a2 = event('zz-a2', '2026-12-02T04:31:00.000Z', 'changed');
    const b1 = event('zz-b1', '2026-12-02T05:00:00.000Z', 'gone');
    const c1 = event('zz-c1', '2026-12-03T04:30:00.000Z', 'changed');
    const d1 = event('zz-d1', '2026-12-03T06:00:00.000Z', 'new');

    const dayBefore = await context('2026-12-01T09:00:00.000Z');
    await writeChangeEvents(dayBefore, 'NC', '2026-12-01', 'NC-0', [before]);
    // Shards written out of key order: the reader orders them.
    await writeChangeEvents(day1, 'NC', '2026-12-02', 'NC-1', [b1]);
    await writeChangeEvents(day1, 'NC', '2026-12-02', 'NC-0', [a1, a2]);
    await writeChangeEvents(day2, 'NC', '2026-12-03', 'NC-1', [d1]);
    await writeChangeEvents(day2, 'NC', '2026-12-03', 'NC-0', [c1]);
    await writeChangeEvents(day2, 'NC', '2026-12-03', 'NC-2', []);

    expect(await collect(readChangeEvents(day2, 'NC', '2026-12-02'))).toEqual([a1, a2, b1, c1, d1]);
    expect(await collect(readChangeEvents(day2, 'NC', '2026-12-03'))).toEqual([c1, d1]);
    expect(await collect(readChangeEvents(day1, 'NC', '2026-12-01'))).toEqual([before, a1, a2, b1]);
    expect(await collect(readChangeEvents(day2, 'VA', '2026-12-01'))).toEqual([]);

    const keys: string[] = [];
    for await (const object of day2.bucket.list(changeEventKeys.statePrefix('NC'))) {
      keys.push(object.key);
    }
    expect(keys.sort()).toEqual([
      'pipeline-state/changes/NC/2026-12-01/NC-0.ndjson.gz',
      'pipeline-state/changes/NC/2026-12-02/NC-0.ndjson.gz',
      'pipeline-state/changes/NC/2026-12-02/NC-1.ndjson.gz',
      'pipeline-state/changes/NC/2026-12-03/NC-0.ndjson.gz',
      'pipeline-state/changes/NC/2026-12-03/NC-1.ndjson.gz',
      'pipeline-state/changes/NC/2026-12-03/NC-2.ndjson.gz',
    ]);
  });

  it('a rewrite of a shard replaces its file', async () => {
    const ctx = await context('2026-12-03T09:00:00.000Z');
    const first = event('zz-a', '2026-12-03T04:30:00.000Z', 'new');
    const second = event('zz-b', '2026-12-03T04:40:00.000Z', 'changed');
    await writeChangeEvents(ctx, 'NC', '2026-12-03', 'NC-0', [first]);
    await writeChangeEvents(ctx, 'NC', '2026-12-03', 'NC-0', [second]);
    expect(await collect(readChangeEvents(ctx, 'NC', '2026-12-03'))).toEqual([second]);
  });
});
