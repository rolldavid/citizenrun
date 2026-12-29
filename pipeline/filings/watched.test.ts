import { describe, expect, it } from 'vitest';
import { writeChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import { NO_FETCHER } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  collectWatchedSnapshotPointers,
  readWatchedSnapshotPointers,
  resolvePublicPageChanges,
  resolvePublicPageChangesFromBucket,
  toPublicRegistrationPageChange,
  watchedRegistrationChanges,
  watchedRegistrationSnapshots,
  writeWatchedSnapshotPointers,
} from './watched.ts';

function event(overrides: Partial<ChangeEvent> = {}): ChangeEvent {
  return {
    url: 'https://www.zz-fixture.example.test/zz-candidates/list',
    host: 'www.zz-fixture.example.test',
    state: 'NC',
    site_key: 'election_authority:zz-nc-board',
    category: 'election_authority',
    page_kind: 'candidate_list_page',
    kind: 'changed',
    previous_change_sha256: 'a'.repeat(64),
    change_sha256: 'b'.repeat(64),
    previous_text_sha256: 'd'.repeat(64),
    text_sha256: 'c'.repeat(64),
    observed_at: '2026-12-02T04:30:00.000Z',
    previous_checked_at: '2026-12-01T04:30:00.000Z',
    ...overrides,
  };
}

function context() {
  const bucket = createMemoryBucket({ dryRun: false });
  const ctx = fixtureContext({
    bucket,
    fetcher: NO_FETCHER,
    now: new Date('2026-12-03T09:29:00.000Z'),
    runId: 'zz-run-1',
  });
  return ctx;
}

describe('watchedRegistrationChanges', () => {
  it('ignores events of other page kinds and the first check of a page', async () => {
    const ctx = context();
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-0', [
      event({ page_kind: 'notice', url: 'https://www.zz-fixture.example.test/zz-notice' }),
      event({ page_kind: 'roster', url: 'https://www.zz-fixture.example.test/zz-roster' }),
      event({ page_kind: 'site', url: 'https://www.zz-fixture.example.test/' }),
      event({
        kind: 'new',
        previous_change_sha256: null,
        url: 'https://www.zz-fixture.example.test/zz-candidates/new',
      }),
    ]);
    expect(await watchedRegistrationChanges(ctx, '2026-12-01')).toEqual([]);
  });

  it('counts two events of one page on one day once, keeping the earlier', async () => {
    const ctx = context();
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-0', [
      event({ observed_at: '2026-12-02T09:00:00.000Z' }),
    ]);
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-1', [
      event({ observed_at: '2026-12-02T04:30:00.000Z' }),
    ]);
    const changes = await watchedRegistrationChanges(ctx, '2026-12-01');
    expect(changes).toEqual([
      {
        state: 'NC',
        site_key: 'election_authority:zz-nc-board',
        category: 'election_authority',
        page_kind: 'candidate_list_page',
        host: 'www.zz-fixture.example.test',
        kind: 'changed',
        day: '2026-12-02',
        observed_at: '2026-12-02T04:30:00.000Z',
      },
    ]);
    // The report line carries the host and the day, never the page's path.
    expect(JSON.stringify(changes)).not.toContain('zz-candidates');
  });

  it('reports one page on two days, finance pages, gone pages and every state with US', async () => {
    const ctx = context();
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-0', [event()]);
    await writeChangeEvents(ctx, 'NC', '2026-12-03', 'NC-0', [
      event({ observed_at: '2026-12-03T04:30:00.000Z' }),
    ]);
    await writeChangeEvents(ctx, 'AR', '2026-12-03', 'AR-0', [
      event({
        state: 'AR',
        url: 'https://www.zz-finance.example.test/zz-ethics',
        host: 'www.zz-finance.example.test',
        site_key: 'finance_agency:finance-zz',
        category: 'finance_agency',
        page_kind: 'finance',
        kind: 'gone',
        change_sha256: null,
        text_sha256: null,
        observed_at: '2026-12-03T05:00:00.000Z',
      }),
    ]);
    await writeChangeEvents(ctx, 'US', '2026-12-03', 'US-0', [
      event({
        state: 'US',
        url: 'https://www.zz-national.example.test/zz-registration',
        host: 'www.zz-national.example.test',
        site_key: 'finance_agency:finance-zz-us',
        category: 'finance_agency',
        page_kind: 'finance',
        observed_at: '2026-12-03T06:00:00.000Z',
      }),
    ]);
    // Before `since`: not read.
    await writeChangeEvents(ctx, 'NC', '2026-11-30', 'NC-0', [
      event({ observed_at: '2026-11-30T04:30:00.000Z' }),
    ]);
    const changes = await watchedRegistrationChanges(ctx, '2026-12-01');
    expect(changes.map((c) => [c.state, c.day, c.page_kind, c.kind, c.host])).toEqual([
      ['AR', '2026-12-03', 'finance', 'gone', 'www.zz-finance.example.test'],
      ['NC', '2026-12-02', 'candidate_list_page', 'changed', 'www.zz-fixture.example.test'],
      ['NC', '2026-12-03', 'candidate_list_page', 'changed', 'www.zz-fixture.example.test'],
      ['US', '2026-12-03', 'finance', 'changed', 'www.zz-national.example.test'],
    ]);
  });

  it('returns nothing when no change file exists', async () => {
    expect(await watchedRegistrationChanges(context(), '2026-12-01')).toEqual([]);
  });
});

describe('watchedRegistrationSnapshots and internal snapshot pointer resolution', () => {
  it('captures candidate lists, finance pages, election notices, and new baselines while preserving two distinct same-day host events and staying idempotent on replay', async () => {
    const ctx = context();
    const firstPage = event({
      url: 'https://www.zz-fixture.example.test/zz-candidates/primary-2027',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      change_sha256: 'b'.repeat(64),
      text_sha256: 'c'.repeat(64),
      observed_at: '2026-12-02T04:30:00.000Z',
    });
    const secondPageSameHostSameDay = event({
      url: 'https://www.zz-fixture.example.test/zz-candidates/municipal-2027',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      change_sha256: 'd'.repeat(64),
      text_sha256: 'e'.repeat(64),
      observed_at: '2026-12-02T08:15:00.000Z',
    });
    const secondRevisionSamePageSameDay = event({
      url: 'https://www.zz-fixture.example.test/zz-candidates/primary-2027',
      page_kind: 'candidate_list_page',
      kind: 'changed',
      previous_change_sha256: 'b'.repeat(64),
      change_sha256: 'f'.repeat(64),
      text_sha256: '1'.repeat(64),
      observed_at: '2026-12-02T14:00:00.000Z',
    });
    const noticeBaseline = event({
      url: 'https://www.zz-fixture.example.test/zz-notices/filing-period',
      page_kind: 'notice',
      kind: 'new',
      previous_change_sha256: null,
      change_sha256: '2'.repeat(64),
      text_sha256: '3'.repeat(64),
      observed_at: '2026-12-02T05:00:00.000Z',
    });
    const ignoredRoster = event({
      url: 'https://www.zz-fixture.example.test/zz-roster',
      page_kind: 'roster',
      kind: 'changed',
    });

    const collected = collectWatchedSnapshotPointers([
      firstPage,
      secondPageSameHostSameDay,
      secondRevisionSamePageSameDay,
      noticeBaseline,
      ignoredRoster,
    ]);
    expect(collected.added).toBe(4);
    expect(collected.duplicates).toBe(0);
    expect(collected.pointers).toHaveLength(4);
    expect(collected.pointers.find((p) => p.page_kind === 'notice')?.is_baseline).toBe(true);
    expect(
      collected.pointers.find(
        (p) => p.url.endsWith('primary-2027') && p.change_sha256 === 'b'.repeat(64),
      )?.text_cache_key,
    ).toBe(`cache/text/${'c'.repeat(64)}.txt.gz`);

    // Identical replay (even with later observed_at) is a strict no-op and keeps earliest observed_at.
    const replay = collectWatchedSnapshotPointers(
      [
        { ...firstPage, observed_at: '2026-12-02T19:00:00.000Z' },
        secondPageSameHostSameDay,
        secondRevisionSamePageSameDay,
        noticeBaseline,
      ],
      { existing: collected.pointers },
    );
    expect(replay.added).toBe(0);
    expect(replay.duplicates).toBe(4);
    expect(replay.pointers).toEqual(collected.pointers);

    // Public projection strips path and excludes new baselines and notices.
    const firstPointer = collected.pointers[0];
    if (firstPointer === undefined) {
      throw new Error('expected first snapshot pointer');
    }
    const publicFromFirst = toPublicRegistrationPageChange(firstPointer);
    expect(publicFromFirst).not.toBeNull();
    expect(JSON.stringify(publicFromFirst)).not.toContain('zz-candidates');
    const noticePtr = collected.pointers.find((p) => p.page_kind === 'notice');
    expect(noticePtr ? toPublicRegistrationPageChange(noticePtr) : 'missing').toBeNull();

    // Bucket read & write round-trip + idempotent merge.
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-0', [
      firstPage,
      secondPageSameHostSameDay,
      noticeBaseline,
    ]);
    const fromBucket = await watchedRegistrationSnapshots(ctx, '2026-12-01', { states: ['NC'] });
    expect(fromBucket).toHaveLength(3);

    const firstWrite = await writeWatchedSnapshotPointers(ctx.bucket, 'NC', '2026-12-02', [
      firstPointer,
    ]);
    expect(firstWrite.added).toBe(1);
    const secondWrite = await writeWatchedSnapshotPointers(
      ctx.bucket,
      'NC',
      '2026-12-02',
      collected.pointers,
    );
    expect(secondWrite.added).toBe(3);
    expect(secondWrite.total).toBe(4);
    const repeatWrite = await writeWatchedSnapshotPointers(
      ctx.bucket,
      'NC',
      '2026-12-02',
      collected.pointers,
    );
    expect(repeatWrite.added).toBe(0);
    expect(repeatWrite.total).toBe(4);

    const stored = await readWatchedSnapshotPointers(ctx.bucket, 'NC', '2026-12-02');
    expect(stored.pointers).toHaveLength(4);
  });

  it('resolves host-only public reports internally via stored snapshot pointers and retains missing-pointer reports as unresolved', async () => {
    const ctx = context();
    const pageA = event({
      url: 'https://www.zz-fixture.example.test/zz-candidates/county-east',
      change_sha256: 'b'.repeat(64),
      observed_at: '2026-12-02T04:30:00.000Z',
    });
    const pageB = event({
      url: 'https://www.zz-fixture.example.test/zz-candidates/county-west',
      change_sha256: 'd'.repeat(64),
      observed_at: '2026-12-02T06:00:00.000Z',
    });
    await writeChangeEvents(ctx, 'NC', '2026-12-02', 'NC-0', [pageA, pageB]);

    // Public report carries host only (never URL path).
    const publicReport = await watchedRegistrationChanges(ctx, '2026-12-01');
    expect(publicReport).toHaveLength(2);
    expect(JSON.stringify(publicReport)).not.toContain('county-east');
    expect(JSON.stringify(publicReport)).not.toContain('county-west');

    // Pure resolution against collected pointers resolves both exact document URLs.
    const firstPublic = publicReport[0];
    if (firstPublic === undefined) {
      throw new Error('expected public report entry');
    }
    const { pointers } = collectWatchedSnapshotPointers([pageA, pageB]);
    const pureResolved = resolvePublicPageChanges(
      [
        firstPublic,
        {
          state: 'NC',
          site_key: 'election_authority:zz-missing-board',
          category: 'election_authority',
          page_kind: 'candidate_list_page',
          host: 'www.zz-unindexed.example.test',
          kind: 'changed',
          day: '2026-12-02',
          observed_at: '2026-12-02T07:00:00.000Z',
        },
      ],
      pointers,
    );
    expect(pureResolved.resolved.map((p) => p.url)).toEqual([
      'https://www.zz-fixture.example.test/zz-candidates/county-east',
      'https://www.zz-fixture.example.test/zz-candidates/county-west',
    ]);
    expect(pureResolved.unresolved).toHaveLength(1);
    expect(pureResolved.unresolved[0]?.reason).toBe('snapshot_pointer_missing');

    // Bucket resolution falls back to raw crawl change events when pointer index is absent.
    const bucketResolved = await resolvePublicPageChangesFromBucket(ctx, publicReport);
    expect(bucketResolved.unresolved).toEqual([]);
    expect(bucketResolved.resolved.map((p) => p.url)).toEqual([
      'https://www.zz-fixture.example.test/zz-candidates/county-east',
      'https://www.zz-fixture.example.test/zz-candidates/county-west',
    ]);
  });
});
