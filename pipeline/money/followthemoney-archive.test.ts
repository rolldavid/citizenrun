import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { PIPELINE_STATES } from '../lib/states.ts';
import {
  DEFAULT_FTM_YEARS,
  FOLLOWTHEMONEY_COMPILED_BY,
  FOLLOWTHEMONEY_SOURCE_AUTHORITY,
  FTM_PRIORITY_STATES,
  FTM_TIER_1_STATES,
  FTM_TIER_2_STATES,
  FTM_TIER_3_STATES,
  FtmArchiveStateSchema,
  FtmStateYearArchiveSchema,
  createFsArchiveStore,
  ftmStateTier,
  orderFtmStates,
  parseFtmCandidateTotalsPage,
  probeFtmDailyBudget,
  readFollowTheMoneyApiKey,
  runFollowTheMoneyArchive,
  sanitizeFtmUrl,
} from './followthemoney-archive.ts';
import type {
  FollowTheMoneyArchiveStore,
  FtmHttpResponse,
  FtmHttpTransport,
} from './followthemoney-archive.ts';

function memoryStore(): FollowTheMoneyArchiveStore & { readonly files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    readJson<T>(relativePath: string, schema: z.ZodType<T>): Promise<T | null> {
      const raw = files.get(relativePath);
      return Promise.resolve(raw === undefined ? null : schema.parse(JSON.parse(raw)));
    },
    writeJson<T>(relativePath: string, value: T, schema: z.ZodType<T>): Promise<void> {
      const validated = schema.parse(value);
      files.set(relativePath, JSON.stringify(validated));
      return Promise.resolve();
    },
  };
}

function ftmJsonPage(input: {
  readonly currentPage: number;
  readonly maxPage: number;
  readonly totalRecords?: number;
  readonly records: readonly {
    readonly id: string;
    readonly name: string;
    readonly office: string;
    readonly party: string;
    readonly total: string;
    readonly count: number;
  }[];
  readonly headers?: Readonly<Record<string, string>>;
}): FtmHttpResponse {
  return {
    status: 200,
    headers: input.headers ?? {},
    bodyText: JSON.stringify({
      metaInfo: {
        paging: {
          currentPage: input.currentPage,
          maxPage: input.maxPage,
          totalRecords: input.totalRecords ?? input.records.length,
        },
      },
      records: input.records.map((r) => ({
        Candidate: { Candidate: r.name, id: r.id },
        Office_Sought: { Office_Sought: r.office },
        Specific_Party: { Specific_Party: r.party },
        Election_Status: { Election_Status: 'Won' },
        Total_$: { Total_$: r.total },
        '#_of_Records': { '#_of_Records': r.count },
      })),
    }),
  };
}

describe('FollowTheMoney archival snapshot', () => {
  it('orders all 51 jurisdictions strictly Tier 1 -> Tier 2 -> Tier 3 without duplicates', () => {
    expect(FTM_TIER_1_STATES).toEqual(['DE', 'MO', 'MS', 'NV']);
    expect(FTM_TIER_2_STATES).toEqual(['AL', 'NH', 'OH', 'OK', 'RI', 'VA']);
    expect(FTM_TIER_3_STATES).toHaveLength(41);
    expect(FTM_PRIORITY_STATES).toHaveLength(51);
    expect(new Set(FTM_PRIORITY_STATES).size).toBe(51);
    expect([...FTM_PRIORITY_STATES].sort()).toEqual(PIPELINE_STATES.map((s) => s.code).sort());
    expect(FTM_PRIORITY_STATES.slice(0, 4)).toEqual(['DE', 'MO', 'MS', 'NV']);
    expect(FTM_PRIORITY_STATES.slice(4, 10)).toEqual(['AL', 'NH', 'OH', 'OK', 'RI', 'VA']);

    // Custom subsets are always re-sorted into priority tier order.
    expect(orderFtmStates(['WY', 'VA', 'NV', 'AL', 'DE', 'CA'])).toEqual([
      'DE',
      'NV',
      'AL',
      'VA',
      'CA',
      'WY',
    ]);
    expect(ftmStateTier('DE')).toBe(1);
    expect(ftmStateTier('VA')).toBe(2);
    expect(ftmStateTier('CA')).toBe(3);
    expect(DEFAULT_FTM_YEARS[0]).toBe(2026);
  });

  it('exits cleanly when FOLLOWTHEMONEY_API_KEY is missing and never makes HTTP calls', async () => {
    const store = memoryStore();
    let calls = 0;
    const transport: FtmHttpTransport = () => {
      calls += 1;
      return Promise.reject(new Error('should not call transport without key'));
    };
    expect(readFollowTheMoneyApiKey({})).toBeNull();
    expect(readFollowTheMoneyApiKey({ FOLLOWTHEMONEY_API_KEY: '   ' })).toBeNull();

    const result = await runFollowTheMoneyArchive({
      env: {},
      store,
      transport,
    });
    expect(result).toMatchObject({
      status: 'missing_api_key',
      requestsUsed: 0,
      completedPairs: [],
      recordsWritten: 0,
    });
    expect(result.message).toContain('FOLLOWTHEMONEY_API_KEY');
    expect(calls).toBe(0);
    expect(store.files.size).toBe(0);
  });

  it('strips APIKey from sanitized URLs and never leaks credentials into archived files or state', async () => {
    const secret = 'fixture-secret-ftm-token-value';
    expect(
      sanitizeFtmUrl(
        `https://api.followthemoney.org/?s=DE&y=2024&gro=c-t-id&APIKey=${secret}&mode=json`,
      ),
    ).toBe('https://api.followthemoney.org/?s=DE&y=2024&gro=c-t-id&mode=json');

    const store = memoryStore();
    const transport: FtmHttpTransport = (url) => {
      const parsed = new URL(url);
      expect(parsed.searchParams.get('APIKey')).toBe(secret);
      if (parsed.searchParams.get('meta') === '1') {
        return Promise.resolve({
          status: 200,
          headers: { 'x-ratelimit-limit': '500', 'x-ratelimit-remaining': '499' },
          bodyText: '{}',
        });
      }
      return Promise.resolve(
        ftmJsonPage({
          currentPage: 0,
          maxPage: 0,
          records: [
            {
              id: 'ent-101',
              name: 'Fixture Candidate Alpha',
              office: 'State Senator',
              party: 'Democratic',
              total: '$42,500.50',
              count: 85,
            },
          ],
          headers: { 'x-ratelimit-limit': '500', 'x-ratelimit-remaining': '498' },
        }),
      );
    };

    const result = await runFollowTheMoneyArchive({
      env: { FOLLOWTHEMONEY_API_KEY: secret },
      store,
      transport,
      states: ['DE'],
      years: [2024],
      now: () => new Date('2026-12-26T10:00:00.000Z'),
    });

    expect(result.status).toBe('complete');
    expect(result.completedPairs).toEqual(['DE:2024']);
    expect(result.recordsWritten).toBe(1);
    expect(result.message).not.toContain(secret);
    for (const content of store.files.values()) {
      expect(content).not.toContain(secret);
      expect(content).not.toContain('APIKey');
    }

    const archived = await store.readJson('DE/2024.json', FtmStateYearArchiveSchema);
    expect(archived).toMatchObject({
      schema_version: 1,
      state: 'DE',
      year: 2024,
      tier: 1,
      source_authority: FOLLOWTHEMONEY_SOURCE_AUTHORITY,
      compiled_by: FOLLOWTHEMONEY_COMPILED_BY,
      official: false,
      complete: true,
      pages_fetched: 1,
      total_pages: 1,
      record_count: 1,
    });
    expect(archived?.records[0]).toMatchObject({
      entity_id: 'ent-101',
      candidate_name: 'Fixture Candidate Alpha',
      state: 'DE',
      year: 2024,
      office: 'State Senator',
      party: 'Democratic',
      total_raised_usd: 42500.5,
      contribution_count: 85,
      source_authority: 'compiled_followthemoney',
      compiled_by: 'FollowTheMoney',
      official: false,
    });
  });

  it('probes daily rate-limit headers, stops cleanly at budget exhaustion, and resumes mid-pagination in priority order', async () => {
    const store = memoryStore();
    const seenCalls: string[] = [];
    let day = 1;

    const transport: FtmHttpTransport = (url) => {
      const parsed = new URL(url);
      if (parsed.searchParams.get('meta') === '1') {
        seenCalls.push(`probe-day-${String(day)}`);
        // Day 1 allows only 2 data requests after the probe; Day 2 allows 10.
        return Promise.resolve({
          status: 200,
          headers: {
            'x-ratelimit-limit': '100',
            'x-ratelimit-remaining': day === 1 ? '2' : '10',
          },
          bodyText: '{}',
        });
      }
      const st = parsed.searchParams.get('s') ?? '';
      const yr = parsed.searchParams.get('y') ?? '';
      const page = Number(parsed.searchParams.get('p') ?? '0');
      seenCalls.push(`${st}:${yr}:p${String(page)}`);

      // Make DE:2024 span 2 pages (p0 and p1), and MO:2024 span 2 pages (p0 and p1), AL:2024 1 page.
      if (st === 'DE') {
        return Promise.resolve(
          ftmJsonPage({
            currentPage: page,
            maxPage: 1,
            totalRecords: 2,
            records: [
              {
                id: `de-${String(page)}`,
                name: page === 0 ? 'Delaware Candidate One' : 'Delaware Candidate Two',
                office: 'State Representative',
                party: 'Nonpartisan',
                total: page === 0 ? '10000' : '15000',
                count: 10,
              },
            ],
          }),
        );
      }
      if (st === 'MO') {
        return Promise.resolve(
          ftmJsonPage({
            currentPage: page,
            maxPage: 1,
            totalRecords: 2,
            records: [
              {
                id: `mo-${String(page)}`,
                name: page === 0 ? 'Missouri Candidate One' : 'Missouri Candidate Two',
                office: 'State Senator',
                party: 'Republican',
                total: '25000',
                count: 20,
              },
            ],
          }),
        );
      }
      return Promise.resolve(
        ftmJsonPage({
          currentPage: 0,
          maxPage: 0,
          records: [
            {
              id: 'al-0',
              name: 'Alabama Candidate One',
              office: 'Governor',
              party: 'Republican',
              total: '100000',
              count: 50,
            },
          ],
        }),
      );
    };

    // Pass states intentionally scrambled (Tier 2 before Tier 1) to verify strict priority ordering.
    const day1 = await runFollowTheMoneyArchive({
      env: { FOLLOWTHEMONEY_API_KEY: 'fixture-key' },
      store,
      transport,
      states: ['AL', 'MO', 'DE'],
      years: [2024],
      now: () => new Date('2026-12-26T12:00:00.000Z'),
    });

    expect(day1).toMatchObject({
      status: 'budget_exhausted',
      dailyLimit: 100,
      remainingBudget: 0,
      requestsUsed: 3, // 1 probe + DE p0 + DE p1
      completedPairs: ['DE:2024'],
      skippedAlreadyComplete: 0,
      remainingPairs: 2,
      recordsWritten: 2,
    });
    expect(seenCalls).toEqual(['probe-day-1', 'DE:2024:p0', 'DE:2024:p1']);

    // Day 2 resumes right at MO:2024 p0, then MO:2024 p1, then AL:2024 p0 (Tier 2 after Tier 1).
    day = 2;
    const day2 = await runFollowTheMoneyArchive({
      env: { FOLLOWTHEMONEY_API_KEY: 'fixture-key' },
      store,
      transport,
      states: ['AL', 'MO', 'DE'],
      years: [2024],
      now: () => new Date('2026-12-27T12:00:00.000Z'),
    });

    expect(day2).toMatchObject({
      status: 'complete',
      completedPairs: ['MO:2024', 'AL:2024'],
      skippedAlreadyComplete: 1,
      remainingPairs: 0,
      recordsWritten: 3,
    });
    expect(seenCalls).toEqual([
      'probe-day-1',
      'DE:2024:p0',
      'DE:2024:p1',
      'probe-day-2',
      'MO:2024:p0',
      'MO:2024:p1',
      'AL:2024:p0',
    ]);

    const deArchive = await store.readJson('DE/2024.json', FtmStateYearArchiveSchema);
    expect(deArchive?.records.map((r) => r.candidate_name)).toEqual([
      'Delaware Candidate One',
      'Delaware Candidate Two',
    ]);
    const alArchive = await store.readJson('AL/2024.json', FtmStateYearArchiveSchema);
    expect(alArchive?.tier).toBe(2);

    // Day 3 makes zero network calls because everything is already archived.
    day = 3;
    const day3 = await runFollowTheMoneyArchive({
      env: { FOLLOWTHEMONEY_API_KEY: 'fixture-key' },
      store,
      transport,
      states: ['AL', 'MO', 'DE'],
      years: [2024],
    });
    expect(day3).toMatchObject({
      status: 'complete',
      requestsUsed: 0,
      skippedAlreadyComplete: 3,
      remainingPairs: 0,
    });
  });

  it('checkpoints mid-page on HTTP 429 and resumes cleanly on the next run', async () => {
    const store = memoryStore();
    let hit429 = false;
    const transport: FtmHttpTransport = (url) => {
      const parsed = new URL(url);
      if (parsed.searchParams.get('meta') === '1') {
        return Promise.resolve({
          status: 200,
          headers: {},
          bodyText: JSON.stringify({ metaInfo: { dailyLimit: 50, apiCallsRemaining: 49 } }),
        });
      }
      const page = Number(parsed.searchParams.get('p') ?? '0');
      if (page === 1 && !hit429) {
        hit429 = true;
        return Promise.resolve({
          status: 429,
          headers: { 'retry-after': '3600' },
          bodyText: 'Too Many Requests',
        });
      }
      return Promise.resolve(
        ftmJsonPage({
          currentPage: page,
          maxPage: 1,
          records: [
            {
              id: `nv-${String(page)}`,
              name: page === 0 ? 'Nevada First' : 'Nevada Second',
              office: 'State Assembly',
              party: 'Democratic',
              total: '12000',
              count: 14,
            },
          ],
        }),
      );
    };

    const first = await runFollowTheMoneyArchive({
      env: { FOLLOWTHEMONEY_API_KEY: 'fixture-key' },
      store,
      transport,
      states: ['NV'],
      years: [2024],
    });
    expect(first.status).toBe('rate_limited');
    expect(first.completedPairs).toEqual([]);
    const checkpoint = await store.readJson('state.json', FtmArchiveStateSchema);
    expect(checkpoint?.in_progress['NV:2024']?.next_page).toBe(1);
    expect(checkpoint?.in_progress['NV:2024']?.records).toHaveLength(1);

    const second = await runFollowTheMoneyArchive({
      env: { FOLLOWTHEMONEY_API_KEY: 'fixture-key' },
      store,
      transport,
      states: ['NV'],
      years: [2024],
    });
    expect(second.status).toBe('complete');
    expect(second.completedPairs).toEqual(['NV:2024']);
    const nvArchive = await store.readJson('NV/2024.json', FtmStateYearArchiveSchema);
    expect(nvArchive?.records.map((r) => r.candidate_name)).toEqual([
      'Nevada First',
      'Nevada Second',
    ]);
  });

  it('writes structured per-state/per-year JSON files via filesystem store and handles probe metadata', async () => {
    const probe = await probeFtmDailyBudget(
      () =>
        Promise.resolve({
          status: 200,
          headers: {},
          bodyText: JSON.stringify({ metaInfo: { dailyLimit: 250, apiCallsRemaining: 249 } }),
        }),
      'fixture-key',
    );
    expect(probe).toEqual({
      dailyLimit: 250,
      remaining: 249,
      resetAt: null,
      source: 'meta',
      probeStatus: 200,
    });

    const parsed = parseFtmCandidateTotalsPage({
      bodyText: JSON.stringify({
        metaInfo: { paging: { currentPage: 0, maxPage: 0, totalRecords: 1 } },
        records: [
          {
            entity_id: 'flat-1',
            candidate_name: 'Flat Candidate',
            office: 'State Treasurer',
            district: null,
            party: 'Independent',
            total_raised_usd: 5000,
            contribution_count: 12,
          },
        ],
      }),
      state: 'MS',
      year: 2023,
      sourceUrl: 'https://api.followthemoney.org/?s=MS&y=2023&APIKey=must-strip',
      retrievedAt: '2026-12-26T00:00:00.000Z',
    });
    expect(parsed.records[0]?.source_url).toBe('https://api.followthemoney.org/?s=MS&y=2023');
    expect(parsed.records[0]?.compiled_by).toBe('FollowTheMoney');
    expect(parsed.records[0]?.official).toBe(false);

    const dir = mkdtempSync(join(tmpdir(), 'ftm-archive-'));
    try {
      const fsStore = createFsArchiveStore(dir);
      const res = await runFollowTheMoneyArchive({
        env: { FOLLOWTHEMONEY_API_KEY: 'fixture-key' },
        store: fsStore,
        transport: (url) =>
          Promise.resolve(
            new URL(url).searchParams.get('meta') === '1'
              ? { status: 200, headers: { 'x-ratelimit-remaining': '5' }, bodyText: '{}' }
              : ftmJsonPage({
                  currentPage: 0,
                  maxPage: 0,
                  records: [
                    {
                      id: 'ms-1',
                      name: 'Mississippi Candidate',
                      office: 'Governor',
                      party: 'Republican',
                      total: '$99,000',
                      count: 40,
                    },
                  ],
                }),
          ),
        states: ['MS'],
        years: [2023],
      });
      expect(res.status).toBe('complete');
      const diskJson = JSON.parse(readFileSync(join(dir, 'MS', '2023.json'), 'utf8')) as unknown;
      const checked = FtmStateYearArchiveSchema.parse(diskJson);
      expect(checked.source_authority).toBe('compiled_followthemoney');
      expect(checked.compiled_by).toBe('FollowTheMoney');
      expect(checked.official).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
