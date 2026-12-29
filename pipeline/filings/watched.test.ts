import { describe, expect, it } from 'vitest';
import { writeChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import { NO_FETCHER } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { watchedRegistrationChanges } from './watched.ts';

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
