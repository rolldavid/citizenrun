import { describe, expect, it } from 'vitest';
import { NO_FETCHER } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CRAWL_CATEGORIES,
  ChangeEventKeyError,
  ChangeEventSchema,
  ChangeEventStateError,
  WATCHED_PAGE_KINDS,
  changeEventKeys,
  readChangeEvents,
  writeChangeEvents,
} from './change-events.ts';
import type { ChangeEvent } from './change-events.ts';
import { CRAWL_CATEGORIES as SIZING_CATEGORIES } from './sizing.ts';

function event(overrides: Partial<ChangeEvent> = {}): ChangeEvent {
  return {
    url: 'https://www.zz-fixture.example.test/zz-filing',
    host: 'www.zz-fixture.example.test',
    state: 'NC',
    site_key: 'nc-zz-fixture-town',
    category: 'unit',
    page_kind: 'notice',
    kind: 'changed',
    previous_change_sha256: 'a'.repeat(64),
    change_sha256: 'b'.repeat(64),
    previous_text_sha256: 'd'.repeat(64),
    text_sha256: 'c'.repeat(64),
    observed_at: '2026-12-03T04:30:00.000Z',
    previous_checked_at: '2026-12-02T04:30:00.000Z',
    ...overrides,
  };
}

function context(opts: { dryRun?: boolean } = {}) {
  const bucket = createMemoryBucket({ dryRun: opts.dryRun ?? false });
  const ctx = fixtureContext({
    bucket,
    fetcher: NO_FETCHER,
    now: new Date('2026-12-03T09:00:00.000Z'),
    runId: 'zz-run-1',
  });
  return { ctx, bucket };
}

async function collect(iterable: AsyncIterable<ChangeEvent>): Promise<ChangeEvent[]> {
  const out: ChangeEvent[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
}

describe('ChangeEventSchema', () => {
  it('keeps the category list of the sizing model', () => {
    expect([...CRAWL_CATEGORIES]).toEqual([...SIZING_CATEGORIES]);
    expect(WATCHED_PAGE_KINDS).toContain('minutes');
  });

  it('takes a gone event with null hashes, defaults absent previous_text_sha256 to null, and refuses an unknown kind or an extra key', () => {
    expect(
      ChangeEventSchema.safeParse(event({ kind: 'gone', change_sha256: null, text_sha256: null }))
        .success,
    ).toBe(true);
    const legacyEvent: Record<string, unknown> = { ...event() };
    delete legacyEvent['previous_text_sha256'];
    expect(ChangeEventSchema.parse(legacyEvent).previous_text_sha256).toBeNull();
    expect(ChangeEventSchema.safeParse({ ...event(), kind: 'moved' }).success).toBe(false);
    expect(ChangeEventSchema.safeParse({ ...event(), body: 'x' }).success).toBe(false);
    expect(ChangeEventSchema.safeParse({ ...event(), observed_at: '2026-12-03' }).success).toBe(
      false,
    );
  });
});

describe('changeEventKeys', () => {
  it('builds the keys of the changes prefix and refuses a bad part', () => {
    expect(changeEventKeys.file('NC', '2026-12-03', 'NC-0')).toBe(
      'pipeline-state/changes/NC/2026-12-03/NC-0.ndjson.gz',
    );
    expect(changeEventKeys.dayPrefix('US', '2026-12-03')).toBe(
      'pipeline-state/changes/US/2026-12-03/',
    );
    expect(() => changeEventKeys.file('NC', '2026-12-03', 'www.host.example')).toThrow(
      ChangeEventKeyError,
    );
    expect(() => changeEventKeys.file('NC', '2026-02-30', 'NC-0')).toThrow(ChangeEventKeyError);
    expect(() => changeEventKeys.file('nc', '2026-12-03', 'NC-0')).toThrow(ChangeEventKeyError);
    expect(() => changeEventKeys.file('NC', '2026-12-03', 'NC-01')).toThrow(ChangeEventKeyError);
  });
});

describe('writeChangeEvents', () => {
  it('writes the final file and leaves no part', async () => {
    const { ctx, bucket } = context();
    const written = await writeChangeEvents(ctx, 'NC', '2026-12-03', 'NC-0', [event()]);
    expect(written.rows).toBe(1);
    expect(bucket.keys()).toEqual(['pipeline-state/changes/NC/2026-12-03/NC-0.ndjson.gz']);
    expect(await collect(readChangeEvents(ctx, 'NC', '2026-12-03'))).toEqual([event()]);
  });

  it('refuses an event of another state and writes nothing', async () => {
    const { ctx, bucket } = context();
    await expect(
      writeChangeEvents(ctx, 'NC', '2026-12-03', 'NC-0', [event({ state: 'VA' })]),
    ).rejects.toBeInstanceOf(ChangeEventStateError);
    expect(bucket.keys()).toEqual([]);
  });

  it('refuses an invalid event and writes nothing', async () => {
    const { ctx, bucket } = context();
    await expect(
      writeChangeEvents(ctx, 'NC', '2026-12-03', 'NC-0', [event({ url: 'http://zz.test/' })]),
    ).rejects.toThrow();
    expect(bucket.keys()).toEqual([]);
  });

  it('writes nothing in a dry run and counts the part', async () => {
    const { ctx, bucket } = context({ dryRun: true });
    const written = await writeChangeEvents(ctx, 'NC', '2026-12-03', 'NC-0', [event(), event()]);
    expect(written.rows).toBe(2);
    expect(bucket.keys()).toEqual([]);
    expect(bucket.dryRunCounts().get('pipeline-state')?.objects).toBe(1);
  });
});

describe('readChangeEvents', () => {
  it('skips parts and other objects, and days after the run day', async () => {
    const { ctx, bucket } = context();
    await writeChangeEvents(ctx, 'NC', '2026-12-03', 'NC-1', [event()]);
    await bucket.putBytes(
      `${changeEventKeys.file('NC', '2026-12-03', 'NC-0')}.part-zz-other`,
      new Uint8Array([1, 2, 3]),
      'application/gzip',
    );
    await writeChangeEvents({ ...ctx, today: '2026-12-04' }, 'NC', '2026-12-04', 'NC-0', [
      event({ kind: 'new', observed_at: '2026-12-04T04:30:00.000Z' }),
    ]);
    expect(await collect(readChangeEvents(ctx, 'NC', '2026-12-01'))).toEqual([event()]);
  });

  it('reads nothing when since is after the run day', async () => {
    const { ctx } = context();
    await writeChangeEvents(ctx, 'NC', '2026-12-03', 'NC-0', [event()]);
    expect(await collect(readChangeEvents(ctx, 'NC', '2026-12-04'))).toEqual([]);
  });

  it('refuses a since that is not a day', async () => {
    const { ctx } = context();
    await expect(collect(readChangeEvents(ctx, 'NC', 'yesterday'))).rejects.toBeInstanceOf(
      ChangeEventKeyError,
    );
  });
});
