import { BlockerSchema } from '@citizenrun/shared';
import type { Blocker } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { CrawlReport } from '../crawl/report.ts';
import { fixtureItem } from '../owner-saves/__fixtures__/zz-fixtures.ts';
import { buildBlockers } from './blockers.ts';
import type { BlockerCoverage } from './blockers.ts';
import {
  NEXT_CRAWL,
  emptyInputs,
  ownerSave,
  registryEntry,
  snapshotSource,
  sourceRow,
} from './__fixtures__/zz-inputs.ts';

function crawlReport(day: string, held: readonly string[]): CrawlReport {
  return {
    day,
    shard: 'TN-0',
    started_at: `${day}T04:17:00.000Z`,
    finished_at: `${day}T05:00:00.000Z`,
    elapsed_minutes: 43,
    budget_minutes: 60,
    requests: 10,
    pages_retried: 0,
    hosts: 3,
    held_hosts: [...held],
    states: {},
  };
}

function byKey(blockers: readonly Blocker[]): Map<string, Blocker> {
  return new Map(blockers.map((blocker) => [blocker.key, blocker] as const));
}

const COVERAGE: BlockerCoverage = {
  states: {
    TX: {
      filing_adapters: [
        { id: '', scope: 'county', status: 'none', reason: 'no_list', county_geoid: null },
        { id: 'fec', scope: 'federal', status: 'adapter', reason: null, county_geoid: null },
      ],
      results_export: {
        source: 'tx-results',
        status: 'none',
        dates: 0,
        mapped: 0,
        unmapped: 0,
      },
    },
  },
};

describe('buildBlockers', () => {
  it('R1 rows', () => {
    const { blockers, skipped } = buildBlockers(
      emptyInputs({
        termsDecisions: [
          {
            host: 'refused.example.gov',
            decision: 'refuse',
            sentence: 'No robots.',
            read_on: '2026-12-05',
          },
        ],
        crawlReports: [crawlReport('2026-12-06', ['held.example.gov'])],
        sources: [
          sourceRow({ id: 'lda-senate', url: 'https://lda.example.gov/', forbidden: true }),
          sourceRow({
            id: 'tn-terms',
            url: 'https://terms.example.gov/list',
            basis: 'Terms forbid automated collection.',
            state: 'TN',
          }),
          sourceRow({
            id: 'tn-blocked',
            url: 'https://walled.example.gov/list',
            adapter: 'none',
            reason: 'blocked',
            state: 'TN',
          }),
          sourceRow({
            id: 'tn-rendered',
            url: 'https://rendered.example.gov/list',
            adapter: 'none',
            reason: 'rendered_table',
            state: 'TN',
          }),
          sourceRow({ id: 'tn-archive', url: 'https://archive.example.gov/', state: 'TN' }),
        ],
        registry: [registryEntry('down-site', 'down.example.gov', 'TN')],
        hostRegistry: {
          'blocked.example.gov': {
            status: 'blocked_from_ci',
            since: '2026-12-01T00:00:00.000Z',
            last_status: 403,
            last_checked_at: '2026-12-01T00:00:00.000Z',
            reason: 'first_request_403',
          },
          'fine.example.gov': {
            status: 'ok',
            since: '2026-12-01T00:00:00.000Z',
            last_status: 200,
            last_checked_at: '2026-12-01T00:00:00.000Z',
            reason: null,
          },
        },
        fetchQueues: [{ host: 'queued.example.gov', urls: 2, oldest: '2026-12-02T00:00:00.000Z' }],
        crawlHosts: [
          { host: 'down.example.gov', state: 'TN', pages: 3, failing: 3, lastChecked: null },
          { host: 'flaky.example.gov', state: 'TN', pages: 3, failing: 2, lastChecked: null },
        ],
        snapshotSources: [
          snapshotSource({
            source: 'tn-archive',
            always: false,
            windows: [
              { from: '2026-10-01', to: '2026-11-15' },
              { from: '2027-02-01', to: '2027-03-01' },
            ],
          }),
          snapshotSource({ source: 'tn-walled-archive', blocked: true }),
          snapshotSource({
            source: 'tn-open-archive',
            always: false,
            windows: [{ from: '2026-12-01', to: '2026-12-31' }],
          }),
        ],
        coverage: COVERAGE,
        ownerItems: [
          fixtureItem({ id: 'tn-court-list', state: 'TN', url: 'https://courts.example.gov/' }),
        ],
      }),
    );
    expect(skipped).toBe(0);
    for (const blocker of blockers) {
      expect(BlockerSchema.safeParse(blocker).success, blocker.key).toBe(true);
      expect(JSON.stringify(blocker), blocker.key).not.toContain('/list?');
    }
    const found = byKey(blockers);
    const pick = (key: string) => {
      const blocker = found.get(key);
      expect(blocker, key).toBeDefined();
      return {
        action: blocker?.action,
        from: blocker?.evidence.from,
        count: blocker?.evidence.count,
        next: blocker?.next_retry_at,
      };
    };
    expect(pick('policy:refused.example.gov')).toEqual({
      action: 'permission_email',
      from: 'terms_decisions',
      count: null,
      next: null,
    });
    expect(pick('policy:held.example.gov')).toEqual({
      action: 'terms_decision',
      from: 'crawl_report',
      count: 1,
      next: null,
    });
    expect(pick('policy:lda.example.gov')).toMatchObject({
      action: 'permission_email',
      from: 'sources',
    });
    expect(pick('policy:terms.example.gov')).toMatchObject({
      action: 'permission_email',
      from: 'sources',
    });
    expect(found.get('policy:terms.example.gov')?.reason).toBe('terms_forbid');
    expect(pick('technical:blocked.example.gov')).toEqual({
      action: 'agency_email_or_save',
      from: 'host_registry',
      count: null,
      next: null,
    });
    expect(found.get('technical:blocked.example.gov')?.reason).toBe('first_request_403');
    expect(pick('technical:walled.example.gov')).toMatchObject({
      action: 'agency_email_or_save',
      from: 'sources',
    });
    expect(pick('technical:queued.example.gov')).toEqual({
      action: 'agency_email_or_save',
      from: 'fetch_queue',
      count: 2,
      next: null,
    });
    expect(pick('unreachable:down.example.gov')).toEqual({
      action: 'auto_retry',
      from: 'crawl_index',
      count: 3,
      next: NEXT_CRAWL,
    });
    expect(found.get('unreachable:down.example.gov')?.url).toBe('https://down.example.gov/');
    expect(found.has('unreachable:flaky.example.gov')).toBe(false);
    expect(pick('unreachable:tn-archive')).toEqual({
      action: 'auto_retry',
      from: 'snapshot_sources',
      count: null,
      next: '2027-02-01T00:00:00.000Z',
    });
    expect(found.get('unreachable:tn-archive')?.reason).toBe('parked');
    expect(found.get('unreachable:tn-walled-archive')?.reason).toBe('snapshot_blocked');
    expect(found.has('unreachable:tn-open-archive')).toBe(false);
    expect(pick('missing_reader:tn-rendered')).toMatchObject({
      action: 'follow_up_package',
      from: 'sources',
    });
    expect(found.get('missing_reader:tn-rendered')?.reason).toBe('rendered_table');
    expect(pick('missing_reader:tx-county')).toMatchObject({
      action: 'follow_up_package',
      from: 'coverage',
    });
    expect(found.get('missing_reader:tx-county')?.state).toBe('TX');
    expect(pick('missing_reader:tx-results')).toMatchObject({ from: 'coverage' });
    expect(found.has('missing_reader:fec')).toBe(false);
    expect(pick('owner_file:tn-court-list')).toEqual({
      action: 'owner_save',
      from: 'owner_saves',
      count: 0,
      next: null,
    });
    expect(found.get('owner_file:tn-court-list')).toMatchObject({
      item_id: 'tn-court-list',
      state: 'TN',
      url: 'https://courts.example.gov/',
      save: { folder: 'tn', save_as: 'tn-court-list.pdf', also_named: [] },
      auto_status: null,
    });
    // One blocker per key, in kind order: owner files first, unreachable last.
    expect(blockers.map((blocker) => blocker.kind)).toEqual([
      'owner_file',
      ...Array<string>(4).fill('policy'),
      ...Array<string>(3).fill('technical'),
      ...Array<string>(3).fill('missing_reader'),
      ...Array<string>(3).fill('unreachable'),
    ]);
  });

  it('aggregators are not gaps', () => {
    const { blockers } = buildBlockers(
      emptyInputs({
        sources: [
          sourceRow({
            id: 'ballotpedia',
            url: 'https://ballotpedia.example.gov/',
            forbidden: true,
          }),
          sourceRow({ id: 'lda-senate', url: 'https://lda.example.gov/', forbidden: true }),
        ],
      }),
    );
    expect(blockers.map((blocker) => blocker.key)).toEqual(['policy:lda.example.gov']);
    expect(blockers[0]?.source_id).toBe('lda-senate');
  });

  it('merged per host', () => {
    const host = 'walled.example.gov';
    const { blockers } = buildBlockers(
      emptyInputs({
        hostRegistry: {
          [host]: {
            status: 'blocked_from_ci',
            since: '2026-12-01T00:00:00.000Z',
            last_status: 403,
            last_checked_at: '2026-12-03T00:00:00.000Z',
            reason: 'challenge',
          },
        },
        fetchQueues: [{ host, urls: 3, oldest: '2026-11-20T00:00:00.000Z' }],
        sources: [
          sourceRow({
            id: 'tn-walled',
            url: `https://${host}/list`,
            adapter: 'none',
            reason: 'blocked',
            state: 'TN',
          }),
        ],
        registry: [registryEntry('walled-site', host, 'TN')],
      }),
    );
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toMatchObject({
      key: `technical:${host}`,
      kind: 'technical',
      state: 'TN',
      source_id: 'tn-walled',
      host,
      reason: 'challenge',
      action: 'agency_email_or_save',
      evidence: { from: 'host_registry', since: '2026-11-20T00:00:00.000Z', count: 3 },
      next_retry_at: NEXT_CRAWL,
      url: `https://${host}/list`,
    });
  });

  it('owner statuses', () => {
    const items = [
      fixtureItem({ id: 'tn-received', state: 'TN' }),
      fixtureItem({ id: 'tn-loaded', state: 'TN' }),
      fixtureItem({ id: 'tn-closed', state: 'TN', closed: true }),
      fixtureItem({
        id: 'tn-waiting',
        state: 'TN',
        consumer: { workflow: 'pipeline-base.yml', job: 'known' },
      }),
    ];
    const { blockers } = buildBlockers(
      emptyInputs({
        ownerItems: items,
        ownerSaves: {
          version: 1,
          generated_at: '2026-12-06T10:43:00.000Z',
          previous_generated_at: null,
          new_since_previous: 2,
          saves: [
            ownerSave({ save_id: `f-${'1'.repeat(24)}`, item_id: 'tn-received' }),
            ownerSave({
              save_id: `f-${'2'.repeat(24)}`,
              item_id: 'tn-loaded',
              seeded: { key: 'datasets/fixture/2026/file.csv', at: '2026-12-06T10:43:00.000Z' },
            }),
            ownerSave({ save_id: `f-${'3'.repeat(24)}`, item_id: null }),
          ],
          unmatched_local: [],
        },
      }),
    );
    const found = byKey(blockers);
    expect(found.get('owner_file:tn-received')?.auto_status).toBe('received');
    expect(found.get('owner_file:tn-received')?.evidence).toEqual({
      from: 'owner_saves',
      since: '2026-12-05T12:00:00.000Z',
      count: 1,
    });
    expect(found.get('owner_file:tn-loaded')?.auto_status).toBe('loaded');
    expect(found.get('owner_file:tn-closed')?.auto_status).toBe('closed');
    expect(found.get('owner_file:tn-waiting')?.auto_status).toBeNull();
    expect(found.get('owner_file:tn-waiting')?.consumer).toEqual({
      workflow: 'pipeline-base.yml',
      job: 'known',
    });
  });

  it('a held host the terms decisions allow is not a blocker, and a long title is cut', () => {
    const { blockers } = buildBlockers(
      emptyInputs({
        termsDecisions: [
          {
            host: 'allowed.example.gov',
            decision: 'allow',
            sentence: 'Reuse allowed.',
            read_on: '2026-12-05',
          },
        ],
        crawlReports: [crawlReport('2026-12-06', ['allowed.example.gov'])],
        ownerItems: [fixtureItem({ id: 'tn-long', state: 'TN', title: 'x'.repeat(160) })],
      }),
    );
    expect(blockers.map((blocker) => blocker.key)).toEqual(['owner_file:tn-long']);
    expect(blockers[0]?.title).toHaveLength(160);
  });
});
