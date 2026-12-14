import { BlockerSchema } from '@citizenrun/shared';
import type { Blocker } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { CrawlReport } from '../crawl/report.ts';
import { SourcesFileSchema } from '../lib/data-files.ts';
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

describe('buildBlockers: source modes (D-1005)', () => {
  const CHECKED = '2026-12-05';
  const itemRow = (id: string, host: string) =>
    fixtureItem({ id, state: 'TN', url: `https://${host}/official-page` });
  const FLIPPED = {
    mode: 'browser-local',
    consecutive_challenges: 2,
    last_result: 'challenge',
    last_checked_at: '2026-12-06T02:37:00.000Z',
    since: '2026-12-06T02:37:00.000Z',
  } as const;

  it('a browser-local row with an owner item is the owner saving it, through collect-local', () => {
    const { blockers, skipped } = buildBlockers(
      emptyInputs({
        sources: [
          sourceRow({
            id: 'tn-app',
            url: 'https://app.example.gov/search',
            state: 'TN',
            mode: 'browser-local',
            mode_reason: 'challenge_honest_browser',
            mode_checked_on: CHECKED,
            owner_item: 'tn-app-save',
          }),
        ],
        ownerItems: [itemRow('tn-app-save', 'app.example.gov')],
      }),
    );
    expect(skipped).toBe(0);
    const blocker = byKey(blockers).get('technical:app.example.gov');
    expect(blocker).toMatchObject({
      kind: 'technical',
      action: 'owner_save',
      reason: 'challenge_honest_browser',
      evidence: { from: 'sources', since: `${CHECKED}T00:00:00.000Z`, count: null },
      state: 'TN',
      source_id: 'tn-app',
      item_id: 'tn-app-save',
      host: 'app.example.gov',
      url: 'https://app.example.gov/official-page',
      save: { folder: 'tn', save_as: 'tn-app-save.pdf', also_named: [] },
      next_retry_at: null,
    });
    expect(blocker?.title).toContain(
      'run pnpm pipeline collect-local --item tn-app-save, or save the page by hand',
    );
    // The item stays an owner file of its own.
    expect(byKey(blockers).get('owner_file:tn-app-save')?.action).toBe('owner_save');
  });

  it('a long publisher is cut, never the instruction', () => {
    const { blockers } = buildBlockers(
      emptyInputs({
        sources: [
          sourceRow({
            id: 'tn-long',
            url: 'https://long.example.gov/',
            publisher: 'P'.repeat(150),
            mode: 'browser-local',
            mode_reason: 'challenge_honest_browser',
            mode_checked_on: CHECKED,
            owner_item: 'tn-long-save',
          }),
        ],
      }),
    );
    const title = byKey(blockers).get('technical:long.example.gov')?.title ?? '';
    expect(title.length).toBeLessThanOrEqual(160);
    expect(title.endsWith('collect-local --item tn-long-save, or save the page by hand')).toBe(
      true,
    );
  });

  it('a browser-local row without an item never reaches here: the register refuses it', () => {
    const row = sourceRow({
      id: 'tn-no-item',
      url: 'https://noitem.example.gov/',
      mode: 'browser-local',
      mode_reason: 'challenge_honest_browser',
      mode_checked_on: CHECKED,
    });
    const parsed = SourcesFileSchema.safeParse([row]);
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toContain(
      'a browser-local or manual row needs owner_item and mode_reason',
    );
  });

  it('a manual row whose terms forbid asks permission when the refusal is on record, else a terms decision', () => {
    const manual = (id: string, host: string) =>
      sourceRow({
        id,
        url: `https://${host}/`,
        state: 'TN',
        mode: 'manual',
        mode_reason: 'terms_forbid',
        mode_checked_on: CHECKED,
        owner_item: `${id}-save`,
      });
    const { blockers } = buildBlockers(
      emptyInputs({
        termsDecisions: [
          {
            host: 'refused.example.gov',
            decision: 'refuse',
            sentence: 'No robots.',
            read_on: '2026-12-01',
          },
        ],
        sources: [
          manual('tn-refused', 'refused.example.gov'),
          manual('tn-unread', 'unread.example.gov'),
        ],
        ownerItems: [itemRow('tn-unread-save', 'unread.example.gov')],
      }),
    );
    const found = byKey(blockers);
    expect(found.get('policy:refused.example.gov')).toMatchObject({
      kind: 'policy',
      action: 'permission_email',
      source_id: 'tn-refused',
      item_id: 'tn-refused-save',
    });
    expect(found.get('policy:unread.example.gov')).toMatchObject({
      kind: 'policy',
      action: 'terms_decision',
      reason: 'terms_forbid',
      evidence: { from: 'sources', since: `${CHECKED}T00:00:00.000Z`, count: null },
      item_id: 'tn-unread-save',
      url: 'https://unread.example.gov/official-page',
      save: { folder: 'tn', save_as: 'tn-unread-save.pdf', also_named: [] },
    });
    expect(found.get('policy:unread.example.gov')?.title).toContain('save the page by hand');
  });

  it('a manual row behind a login or a check is technical: an agency email or a save', () => {
    const { blockers } = buildBlockers(
      emptyInputs({
        sources: [
          sourceRow({
            id: 'tn-login',
            url: 'https://login.example.gov/portal',
            state: 'TN',
            mode: 'manual',
            mode_reason: 'login_or_captcha',
            mode_checked_on: CHECKED,
            owner_item: 'tn-login-save',
          }),
        ],
      }),
    );
    expect(byKey(blockers).get('technical:login.example.gov')).toMatchObject({
      action: 'agency_email_or_save',
      reason: 'login_or_captcha',
      evidence: { from: 'sources' },
      item_id: 'tn-login-save',
      url: 'https://login.example.gov/portal',
    });
    expect(blockers.some((blocker) => blocker.kind === 'policy')).toBe(false);
  });

  it('an http row with a gap reason retries on its schedule', () => {
    const gap = (id: string, reason: string, schedule?: unknown) =>
      sourceRow({
        id,
        url: `https://${id}.example.gov/page`,
        state: 'TN',
        mode_reason: reason,
        ...(schedule === undefined ? {} : { schedule }),
      });
    const { blockers } = buildBlockers(
      emptyInputs({
        sources: [
          gap('tn-off', 'not_enabled', {
            workflow: 'pipeline-base.yml',
            job: 'known',
            cron: '41 5 * * *',
          }),
          gap('tn-error', 'server_error'),
          gap('tn-gone', 'page_missing'),
          gap('tn-down', 'unreachable'),
          sourceRow({ id: 'tn-fine', url: 'https://fine.example.gov/', state: 'TN' }),
        ],
        registry: [registryEntry('down-site', 'tn-down.example.gov', 'TN')],
      }),
    );
    const found = byKey(blockers);
    for (const [id, reason] of [
      ['tn-off', 'not_enabled'],
      ['tn-error', 'server_error'],
      ['tn-gone', 'page_missing'],
      ['tn-down', 'unreachable'],
    ] as const) {
      expect(found.get(`unreachable:${id}`), id).toMatchObject({
        kind: 'unreachable',
        action: 'auto_retry',
        reason,
        source_id: id,
        evidence: { from: 'sources' },
        url: `https://${id}.example.gov/page`,
      });
    }
    // The schedule's next fire after NOW; a host the crawl watches retries with the crawl.
    expect(found.get('unreachable:tn-off')?.next_retry_at).toBe('2026-12-08T05:41:00.000Z');
    expect(found.get('unreachable:tn-down')?.next_retry_at).toBe(NEXT_CRAWL);
    expect(found.get('unreachable:tn-error')?.next_retry_at).toBeNull();
    expect(blockers.map((blocker) => blocker.key)).toEqual([
      'unreachable:tn-down',
      'unreachable:tn-error',
      'unreachable:tn-gone',
      'unreachable:tn-off',
    ]);
  });

  it('a host the runs flipped to browser-local is a follow-up for the register', () => {
    const { blockers } = buildBlockers(
      emptyInputs({
        sources: [
          sourceRow({ id: 'tn-flip', url: 'https://flip.example.gov/list', state: 'TN' }),
          sourceRow({
            id: 'tn-decided',
            url: 'https://decided.example.gov/list',
            state: 'TN',
            mode: 'browser-local',
            mode_reason: 'challenge_honest_browser',
            mode_checked_on: CHECKED,
            owner_item: 'tn-decided-save',
          }),
          sourceRow({
            id: 'tn-rechecked',
            url: 'https://rechecked.example.gov/list',
            state: 'TN',
            mode: 'browser',
            mode_reason: 'script_rendered',
            mode_checked_on: '2026-12-07',
          }),
        ],
        hostModes: {
          'flip.example.gov': FLIPPED,
          'decided.example.gov': FLIPPED,
          'rechecked.example.gov': FLIPPED,
          'once.example.gov': { ...FLIPPED, mode: 'browser', consecutive_challenges: 1 },
        },
      }),
    );
    const found = byKey(blockers);
    expect(found.get('technical:flip.example.gov')).toMatchObject({
      action: 'follow_up_package',
      reason: 'flipped_browser_local',
      evidence: { from: 'host_registry', since: FLIPPED.since, count: null },
      source_id: 'tn-flip',
      state: 'TN',
      url: 'https://flip.example.gov/list',
    });
    expect(found.get('technical:flip.example.gov')?.title).toContain(
      'run pnpm pipeline collect-local, or save the page by hand',
    );
    // The register already says browser-local: the owner's save, not a follow-up.
    expect(found.get('technical:decided.example.gov')?.action).toBe('owner_save');
    // A row checked after the flip has decided the host again; one strike is only `browser`.
    expect(found.has('technical:rechecked.example.gov')).toBe(false);
    expect(found.has('technical:once.example.gov')).toBe(false);
  });

  it('the flip leads a host the registry also blocks', () => {
    const { blockers } = buildBlockers(
      emptyInputs({
        hostModes: { 'walled.example.gov': FLIPPED },
        hostRegistry: {
          'walled.example.gov': {
            status: 'blocked_from_ci',
            since: '2026-12-01T00:00:00.000Z',
            last_status: 403,
            last_checked_at: '2026-12-06T02:37:00.000Z',
            reason: 'challenge',
          },
        },
      }),
    );
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toMatchObject({
      key: 'technical:walled.example.gov',
      action: 'follow_up_package',
      reason: 'flipped_browser_local',
      evidence: { from: 'host_registry', since: '2026-12-01T00:00:00.000Z' },
    });
  });
});
