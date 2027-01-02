import type { BResult } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { SourceFailure, SourceSnapshot } from '../filings/state-files.ts';
import { SnapshotSourceSchema, SourceEntrySchema } from '../lib/data-files.ts';
import type { SnapshotSource, SourceEntry } from '../lib/data-files.ts';
import { assemble, emptyRows } from './assemble.ts';
import type { CrawlPage } from '../crawl/change.ts';
import { writeChangeEvents } from '../crawl/change-events.ts';
import type { ChangeEvent } from '../crawl/change-events.ts';
import { crawlIndexKey } from '../crawl/daily.ts';
import { crawlSitesKey } from '../crawl/inventory.ts';
import type { CrawlSite } from '../crawl/inventory.ts';
import { emptyStateReport, writeCrawlReport } from '../crawl/report.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { NO_FETCHER } from '../lib/runner.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CRAWL_NOT_KNOWN,
  CoverageStatsSchema,
  PRECINCT_OFFICES,
  VTD_COUNTERS,
  bundleWindows,
  coverageStats,
  crawlCoverage,
  extractStateRowCoverage,
} from './coverage.ts';
import type { CoverageInput, FilingCoverageInputs } from './coverage.ts';
import { extractionCounts } from './inputs.ts';
import type { BundleInputs, NationInputs, StateInputs } from './inputs.ts';
import {
  district,
  election,
  holder,
  jurisdiction,
  office,
  person,
  proof,
  stageMeta,
  stateInputs,
  track,
} from './testing/rows.ts';

const NOW = new Date('2026-11-26T12:00:00.000Z');
const VERSION = '20261126T120000Z-full';

it('computes open windows only from the published state, office and election', async () => {
  const local = election('local', '2027-03-10');
  const statewide = election('wide', '2027-03-10');
  const current = { opens_on: '2026-11-10', closes_on: '2026-11-26' };
  const rows = {
    offices: [office('local', { jurisdiction_key: 'census:990001' }), office('wide')],
    elections: [local, statewide],
    filing_tracks: [
      track(local.source_key, current),
      track('missing', current),
      track(statewide.source_key, { ...current, closes_on: '2026-11-12' }),
    ],
  };
  const open = await bundleWindows(
    [
      { state: 'ZZ', rows },
      { state: 'US', rows },
    ],
    NOW,
  );
  expect([...open.jurisdictions]).toEqual(['census:990001']);
  expect([...open.states]).toEqual([]);
  rows.filing_tracks.push(track(statewide.source_key, current));
  expect([...(await bundleWindows([{ state: 'ZZ', rows }], NOW)).states]).toEqual(['ZZ']);
});

/** A ZZ state with hand-countable rows. */
function zz(): StateInputs {
  return stateInputs({
    base: {
      meta: stageMeta('s01-base', 'ZZ', {
        checks: [{ name: 'join_rate', passed: true, detail: 'county=1000' }],
      }),
      jurisdictions: [
        jurisdiction('state:ZZ', { kind: 'state' }),
        jurisdiction('census:990001', { kind: 'county', website: 'https://example.test/c' }),
        jurisdiction('census:990002', { kind: 'city' }),
        jurisdiction('census:990003', { kind: 'special_district' }),
        jurisdiction('census:990004', { kind: 'special_district' }),
      ],
      districts: [
        district('tiger:state:99'),
        district('tiger:county:99001'),
        district('county_approx:census:990003', { geometry_quality: 'county_approx' }),
        district('parent_fallback:census:990002:all', { geometry_quality: 'parent_fallback' }),
      ],
      coverage: [
        { name: 'dataset_needs_seed:school-finance', value: 1 },
        { name: 'units_with_website', value: 9 },
        { name: 'website_invalid', value: 2 },
        { name: 'website_unchecked', value: 4 },
        { name: 'districts:exact', value: 2 },
      ],
    },
    known: {
      meta: stageMeta('s02-known', 'ZZ', {
        checks: [
          { name: 'slug_unique', passed: true, detail: 'failures=0' },
          { name: 'known', passed: true, detail: 'legislators=3 legislator_unmapped=1' },
        ],
      }),
    },
    expand: {
      meta: stageMeta('s04-expand'),
      offices: [
        office('zz-commission', {
          pay_annual_cents: 100,
          filing_fee_cents: 1,
          field_meta: {
            pay_annual_cents: proof(),
            filing_fee_cents: proof({ confidence: 'high' }),
          },
        }),
        office('zz-commission-2', {
          pay_amount_cents: 5,
          field_meta: { pay_amount_cents: proof({ confidence: 'low' }) },
        }),
        office('zz-placeholder', { office_type_id: 'school-board', placeholder: true }),
      ],
      elections: [
        election('zz-commission', '2027-11-02'),
        election('zz-commission-2', '2025-11-04'),
      ],
    },
    deadlines: {
      meta: stageMeta('s05-deadlines'),
      filing_tracks: [
        track('zz-commission|2027-11-02|general|', { closes_on: '2027-08-01' }),
        track('zz-commission-2|2025-11-04|general|', { closes_on: '2025-08-01' }),
      ],
    },
  });
}

function bundleInputs(states: StateInputs[], extra: Partial<BundleInputs> = {}): BundleInputs {
  return {
    states,
    missing: [],
    zipCentroids: [],
    zipMeta: null,
    givenNameAliases: [],
    givenNameMeta: null,
    listingWebsites: new Map([['99', 3]]),
    boundarySources: [],
    ...extra,
  };
}

function input(inputs: BundleInputs, extra: Partial<CoverageInput> = {}): CoverageInput {
  const assembled = assemble(inputs);
  return {
    version: VERSION,
    now: NOW,
    today: '2026-11-26',
    inputs,
    states: assembled.states.map((s) => ({
      state: s.state,
      rows: s.rows,
      counts: { ...s.counts, 'plausibility_dropped:pay_annual': 2 },
    })),
    templateStates: new Set(),
    rules: new Map(),
    blockingChecks: { 's02-known': ['slug_unique'] },
    ...extra,
  };
}

describe('coverageStats', () => {
  it('counts the ZZ assembly by hand', () => {
    const stats = coverageStats(input(bundleInputs([zz()])));
    expect(CoverageStatsSchema.parse(stats)).toEqual(stats);
    const zzStats = stats.states['ZZ'];
    expect(zzStats?.units).toEqual({
      county: 1,
      city: 1,
      township: 0,
      school_district: 0,
      special_district: 2,
      coop: 0,
      party: 0,
    });
    expect(zzStats?.units_with_website).toBe(3);
    expect(zzStats?.units_website_valid).toBe(1);
    expect(zzStats?.districts).toEqual({ exact: 2, parent_fallback: 1, county_approx: 1 });
    expect(zzStats?.offices).toEqual({ total: 3, placeholder: 1 });
    expect(zzStats?.by_office_type['county-commission']).toEqual({
      offices: 2,
      pay_known: 2,
      deadline_known: 1,
      fee_known: 1,
      signatures_known: 0,
      where_known: 0,
      results_source: 'estimate',
      confidence: { high: 1, medium: 1, low: 1 },
      pay_max_known: 0,
      benefits_known: 0,
      full_time_known: 0,
      pay_high: 0,
      party_known: 0,
      party_nonpartisan_office: 0,
      party_unknown: 0,
      party_two_sources: 0,
      party_conflict: 0,
      partisan_law_missing: 2,
      seats_with_person: 0,
      seats_with_address: 0,
      seats_with_neither: 2,
      seats_on_hold: 0,
    });
    expect(zzStats?.by_office_type['school-board']?.offices).toBe(1);
    expect(stats).toMatchObject({
      version: VERSION,
      generated_at: NOW.toISOString(),
      missing_states: [],
    });
    expect(zzStats?.filing_adapter).toEqual({ id: null, status: 'none', reason: 'no_adapter' });
    expect(zzStats?.ai).toEqual({ units_extracted: 0, units_queued: 0, budget_exhausted: false });
  });

  it('counts pay maximums, benefits, full-time and High pay per office type', () => {
    const state = zz();
    const offices = [
      office('zz-mayor-a', {
        office_type_id: 'mayor',
        pay_amount_cents: 600_00,
        pay_period: 'month',
        pay_max_cents: 1_000_00,
        pay_max_period: 'month',
        pay_max_annual_cents: 12_000_00,
        benefits: [],
        full_time: false,
        field_meta: {
          pay_amount_cents: proof({ confidence: 'high' }),
          pay_max_cents: proof(),
        },
      }),
      office('zz-mayor-b', {
        office_type_id: 'mayor',
        benefits: ['health', 'retirement'],
        field_meta: { pay_amount_cents: proof({ confidence: 'medium' }) },
      }),
      office('zz-mayor-c', { office_type_id: 'mayor', full_time: true }),
    ];
    const stats = coverageStats(
      input(bundleInputs([{ ...state, expand: { ...state.expand, offices } }])),
    );
    expect(CoverageStatsSchema.parse(stats)).toEqual(stats);
    expect(stats.states['ZZ']?.by_office_type['mayor']).toMatchObject({
      offices: 3,
      pay_max_known: 1,
      benefits_known: 2,
      full_time_known: 2,
      pay_high: 1,
    });
  });

  it('counts party coverage per office type and tracks missing partisan law answers', () => {
    const state = zz();
    const offices = [
      office('zz-sheriff', { office_type_id: 'sheriff', partisan: true }),
      office('zz-mayor', { office_type_id: 'mayor', partisan: false }),
      office('zz-clerk', { office_type_id: 'county-clerk', partisan: null }),
    ];
    const people = [
      person('p1', {
        party: 'republican',
        field_meta: {
          party: proof({
            second_source_url: 'https://example.test/second',
            conflict: [
              {
                value: 'democratic',
                source_url: 'https://example.test/other',
                quote: 'D',
                checked_at: NOW.toISOString(),
              },
            ],
          }),
        },
      }),
      person('p2', { party: 'democratic' }),
      person('p3', { party: null }),
    ];
    const officeholders = [
      holder('zz-sheriff', 'p1'),
      holder('zz-mayor', 'p2'),
      holder('zz-clerk', 'p3'),
    ];
    const stats = coverageStats(
      input(
        bundleInputs([
          {
            ...state,
            expand: { ...state.expand, offices },
            people: { ...state.people, people, officeholders },
          },
        ]),
      ),
    );
    expect(CoverageStatsSchema.parse(stats)).toEqual(stats);
    expect(stats.states['ZZ']?.by_office_type['sheriff']).toMatchObject({
      party_known: 1,
      party_nonpartisan_office: 0,
      party_unknown: 0,
      party_two_sources: 1,
      party_conflict: 1,
      partisan_law_missing: 0,
    });
    expect(stats.states['ZZ']?.by_office_type['mayor']).toMatchObject({
      party_known: 0,
      party_nonpartisan_office: 1,
      party_unknown: 0,
      partisan_law_missing: 0,
    });
    expect(stats.states['ZZ']?.by_office_type['county-clerk']).toMatchObject({
      party_known: 0,
      party_nonpartisan_office: 0,
      party_unknown: 1,
      partisan_law_missing: 1,
    });
  });

  it('a report written before the pay counts still parses', () => {
    const stats = coverageStats(input(bundleInputs([zz()])));
    const type = stats.states['ZZ']?.by_office_type['county-commission'];
    if (type === undefined) throw new Error('the fixture has county commissions');
    const added = new Set(['pay_max_known', 'benefits_known', 'full_time_known', 'pay_high']);
    const older = Object.fromEntries(Object.entries(type).filter(([key]) => !added.has(key)));
    expect(Object.keys(older)).toHaveLength(Object.keys(type).length - 4);
    const state = stats.states['ZZ'];
    if (state === undefined) throw new Error('the fixture has ZZ');
    const report = {
      ...stats,
      states: { ZZ: { ...state, by_office_type: { 'county-commission': older } } },
    };
    expect(CoverageStatsSchema.safeParse(report).success).toBe(true);
  });

  it('template is none for a state without a file and rules is null without a module', () => {
    const zzStats = coverageStats(input(bundleInputs([zz()]))).states['ZZ'];
    expect(zzStats?.template).toBe('none');
    expect(zzStats?.rules).toBeNull();
  });

  it('template is invalid when the latest run failed and valid when it passed', () => {
    const failed = stateInputs({
      templates: {
        meta: stageMeta('s03-templates', 'ZZ', { finished_at: '2026-11-01T00:00:00.000Z' }),
        failure: {
          runId: 'r',
          finishedAt: '2026-11-02T00:00:00.000Z',
          failedChecks: ['template_valid'],
          error: null,
        },
      },
    });
    const stats = coverageStats(input(bundleInputs([failed]), { templateStates: new Set(['ZZ']) }));
    expect(stats.states['ZZ']?.template).toBe('invalid');
  });

  it('reported carries a stage count and the writer counts, and not a blocking check', () => {
    const reported = coverageStats(input(bundleInputs([zz()]))).states['ZZ']?.reported;
    expect(reported).toMatchObject({
      legislators: 3,
      legislator_unmapped: 1,
      county: 1000,
      'plausibility_dropped:pay_annual': 2,
    });
    expect(reported).not.toHaveProperty('failures');
  });

  it("stage 1's coverage counters reach reported", () => {
    const reported = coverageStats(input(bundleInputs([zz()]))).states['ZZ']?.reported ?? {};
    expect(reported['website_unchecked']).toBe(4);
    expect(reported['website_invalid']).toBe(2);
    expect(reported['dataset_needs_seed:school-finance']).toBe(1);
    expect(reported).not.toHaveProperty('units_with_website');
    expect(reported).not.toHaveProperty('districts:exact');
  });

  it('a state with only a failure file is in missing_states and has no states entry', () => {
    const inputs = bundleInputs([zz()], {
      missing: [
        {
          state: 'ZY',
          failure: {
            runId: 'r',
            finishedAt: '2026-11-02T00:00:00.000Z',
            failedChecks: [],
            error: 'Error',
          },
        },
      ],
    });
    const stats = coverageStats(input(inputs));
    expect(stats.missing_states).toEqual(['ZY']);
    expect(Object.keys(stats.states)).toEqual(['ZZ']);
  });

  it('lists the blocked hosts and counts ungrounded quotes', () => {
    const state = stateInputs({
      blockedHosts: ['a.example.test'],
      templates: {
        quotes: [
          {
            path: 'a',
            source_url: 'https://example.test/a',
            citation: 'A',
            grounded: false,
            reason: 'challenge',
            checked_at: null,
          },
          {
            path: 'b',
            source_url: 'https://example.test/b',
            citation: 'B',
            grounded: true,
            reason: 'grounded',
            checked_at: null,
          },
        ],
      },
    });
    const zzStats = coverageStats(input(bundleInputs([state]))).states['ZZ'];
    expect(zzStats?.blocked_hosts).toEqual(['a.example.test']);
    expect(zzStats?.quotes_ungrounded).toBe(1);
  });

  it('the freshness group counts a past-target field', () => {
    const stats = coverageStats(input(bundleInputs([zz()])));
    const zzStats = stats.states['ZZ'];
    // The three office proofs are dated long before NOW: past the daily target of official pages.
    const old = zzStats?.freshness.official_pages;
    expect(old?.fields).toBeGreaterThanOrEqual(3);
    expect(old?.past_target).toBe(old?.fields);
    expect(zzStats?.freshness.holders).toEqual({ fields: 0, past_target: 0 });
    expect(zzStats?.conflicts).toBe(0);

    // A proof checked an hour before the build is within its target.
    const recent = new Date(NOW.getTime() - 3_600_000).toISOString();
    const fresh = stateInputs({
      base: zz().base,
      expand: {
        meta: stageMeta('s04-expand'),
        offices: [
          office('zz-fresh', {
            pay_annual_cents: 100,
            field_meta: { pay_annual_cents: proof({ checked_at: recent }) },
          }),
        ],
      },
    });
    const freshStats = coverageStats(
      input(bundleInputs([fresh]), { conflicts: new Map([['ZZ', 3]]) }),
    ).states['ZZ'];
    expect(freshStats?.freshness.official_pages).toEqual({ fields: 1, past_target: 0 });
    expect(freshStats?.conflicts).toBe(3);
  });

  it('CoverageStatsSchema requires filing_adapters and results_export on every state entry', () => {
    const stats = coverageStats(input(bundleInputs([zz()])));
    const entry = stats.states['ZZ'];
    // Without the registers no list source is known, and ZZ has no results export.
    expect(entry?.filing_adapters).toEqual([]);
    expect(entry?.results_export).toBeNull();
    for (const field of ['filing_adapters', 'results_export'] as const) {
      const rest = Object.fromEntries(Object.entries(entry ?? {}).filter(([key]) => key !== field));
      const bad = { ...stats, states: { ZZ: rest } };
      expect(CoverageStatsSchema.safeParse(bad).success, field).toBe(false);
    }
    const extra = { ...stats, states: { ZZ: { ...entry, results_exports: null } } };
    expect(CoverageStatsSchema.safeParse(extra).success).toBe(false);
  });

  it('ai counts come from the extract check and the stopped file', () => {
    const meta = stageMeta('s06-extract', 'ZZ', {
      checks: [
        { name: 'units_busy', passed: true, detail: 'passed' },
        {
          name: 'extraction',
          passed: true,
          detail: 'units_extracted=12 units_queued=30 facts=4 notices=2 holders=1 pass_disagree=1',
        },
      ],
    });
    const extraction = extractionCounts(meta);
    expect(extraction).toEqual({ unitsExtracted: 12, unitsQueued: 30 });
    const state: StateInputs = { ...zz(), extraction };
    const stats = coverageStats(input(bundleInputs([state], { aiStopped: true })));
    expect(stats.states['ZZ']?.ai).toEqual({
      units_extracted: 12,
      units_queued: 30,
      budget_exhausted: true,
    });
  });

  it('the party counters count current holders by label kind, agreement and conflict', () => {
    const second = 'https://example.test/zz/second-source';
    const conflict = [
      {
        value: 'republican',
        source_url: second,
        quote: null,
        checked_at: '2026-10-01T00:00:00.000Z',
      },
    ];
    const state = stateInputs({
      known: {
        meta: stageMeta('s02-known', 'ZZ', {
          // A stage count of the same name gives way to the bundle's own.
          checks: [{ name: 'party', passed: true, detail: 'party_known=99' }],
        }),
        offices: [
          office('zz-partisan', { partisan: true }),
          office('zz-unknown-partisan', { partisan: null }),
          office('zz-nonpartisan', { partisan: false }),
        ],
        people: [
          person('openstates:zz-1', {
            party: 'democratic',
            field_meta: { party: proof({ confidence: 'high', second_source_url: second }) },
          }),
          person('openstates:zz-2', {
            party: 'independent',
            field_meta: { party: proof({ conflict }) },
          }),
          person('openstates:zz-3'),
          person('openstates:zz-4', { party: 'republican', field_meta: { party: proof() } }),
          person('openstates:zz-5', { party: 'green', field_meta: { party: proof() } }),
        ],
        officeholders: [
          holder('zz-partisan', 'openstates:zz-1'),
          holder('zz-unknown-partisan', 'openstates:zz-2'),
          holder('zz-partisan', 'openstates:zz-3'),
          // The person's own party does not count in a nonpartisan office's context.
          holder('zz-nonpartisan', 'openstates:zz-4'),
          // A former holder is not counted.
          holder('zz-partisan', 'openstates:zz-5', { until: '2025-01-01' }),
        ],
      },
    });
    const reported = coverageStats(input(bundleInputs([state]))).states['ZZ']?.reported ?? {};
    expect(
      Object.fromEntries(Object.entries(reported).filter(([name]) => name.startsWith('party_'))),
    ).toEqual({
      party_known: 2,
      party_nonpartisan_office: 1,
      party_two_sources: 1,
      party_conflict: 1,
      party_unknown: 1,
    });
  });

  it('a state with no stage 6 output reports zeros', () => {
    expect(extractionCounts(null)).toBeNull();
    expect(extractionCounts(stageMeta('s06-extract'))).toBeNull();
    const state: StateInputs = { ...zz(), extractFacts: [], notices: [], extraction: null };
    const stats = coverageStats(input(bundleInputs([state], { aiStopped: false })));
    expect(stats.states['ZZ']?.ai).toEqual({
      units_extracted: 0,
      units_queued: 0,
      budget_exhausted: false,
    });
  });

  it('results_source is medsl, mixed or estimate by the share of offices with results', () => {
    const result = (slug: string) => ({
      source_key: `${slug}|2024-11-05|general|`,
      office_key: slug,
      election_key: null,
      election_date: '2024-11-05',
      kind: 'general' as const,
      party: null,
      turnout_class: 'presidential_general' as const,
      total_votes: 10,
      winner_votes: 6,
      margin_votes: 2,
      contested: true,
      candidates: null,
      certified: true,
      source_url: 'https://example.test/zz/results',
      checked_at: '2026-11-01T00:00:00.000Z',
      yes_votes: null,
      no_votes: null,
      retained: null,
      takes_office_on: null,
      takes_office_basis: null,
    });
    const base = input(bundleInputs([zz()]));
    const withResults = (slugs: readonly string[]): CoverageInput => ({
      ...base,
      states: base.states.map((s) => ({
        ...s,
        rows: { ...s.rows, results: slugs.map(result) },
      })),
    });
    const source = (stats: ReturnType<typeof coverageStats>, type: string) =>
      stats.states['ZZ']?.by_office_type[type]?.results_source;
    // county-commission has two offices, school-board one.
    const none = coverageStats(withResults([]));
    expect(source(none, 'county-commission')).toBe('estimate');
    expect(source(none, 'school-board')).toBe('estimate');
    const some = coverageStats(withResults(['zz-commission', 'zz-placeholder']));
    expect(source(some, 'county-commission')).toBe('mixed');
    expect(source(some, 'school-board')).toBe('medsl');
    const every = coverageStats(withResults(['zz-commission', 'zz-commission-2']));
    expect(source(every, 'county-commission')).toBe('medsl');
    expect(source(every, 'school-board')).toBe('estimate');
  });
});

/** A data/sources.yaml entry with fixture values. */
function sourceEntry(id: string, extra: Partial<SourceEntry> = {}): SourceEntry {
  return SourceEntrySchema.parse({
    id,
    kind: 'adapter',
    name: `Fixture ${id}`,
    publisher: 'Fixture publisher',
    url: `https://${id}.example.test/list`,
    terms_url: 'https://example.test/terms',
    terms_read_on: '2026-12-01',
    basis: 'Fixture basis',
    licence_spdx: null,
    attribution: null,
    robots_checked_on: '2026-12-01',
    ci_status: 'unknown',
    notes: null,
    ...extra,
  });
}

function snapshotSource(
  source: string,
  state: string,
  url: string,
  blocked: boolean,
): SnapshotSource {
  return SnapshotSourceSchema.parse({
    source,
    state,
    always: true,
    ...(blocked ? { blocked: true } : {}),
    recipe: { kind: 'get', url },
  });
}

const PILOTS = ['LA', 'NC', 'TX', 'VA', 'WA'] as const;

/** The registers of the five pilot states with the FEC and the Texas finance source. */
function register(extra: Partial<FilingCoverageInputs> = {}): FilingCoverageInputs {
  return {
    sources: [
      sourceEntry('fec', { state: 'US', url: 'https://www.fec.example.test/files' }),
      sourceEntry('la-sos', { state: 'LA', url: 'https://portal.la.example.test/inquiry' }),
      sourceEntry('nc-sbe', { url: 'https://nc.example.test/lists' }),
      sourceEntry('tx-sos', { state: 'TX', url: 'https://app.tx.example.test/candidates' }),
      sourceEntry('tx-zz-usable', { state: 'TX', county_geoid: '48999' }),
      sourceEntry('tx-zz-pdf', {
        state: 'TX',
        county_geoid: '48998',
        adapter: 'none',
        reason: 'pdf_only',
      }),
      sourceEntry('tx-tec', { kind: 'dataset', state: 'TX' }),
      sourceEntry('va-elections', { state: 'VA', url: 'https://va.example.test/candidates' }),
      sourceEntry('wa-sos', { url: 'https://wa.example.test/list' }),
    ],
    snapshotSources: [],
    blockedFromCi: new Set(),
    adapters: [
      { id: 'fec', state: 'US' },
      { id: 'nc-sbe', state: 'NC' },
      { id: 'tx-sos', state: 'TX' },
      { id: 'tx-tec', state: 'TX' },
      { id: 'tx-zz-usable', state: 'TX' },
      { id: 'va-elections', state: 'VA' },
    ],
    financeIds: new Set(['tx-tec']),
    nationalFailures: [],
    ...extra,
  };
}

function failure(
  source: string,
  state: string,
  reason: SourceFailure['reason'],
  attemptedAt: string,
): SourceFailure {
  return {
    stage: 's08-filings',
    state,
    source,
    run_id: 'fixture-run',
    attempted_at: attemptedAt,
    reason,
    detail: reason,
  };
}

function snapshot(source: string, state: string, fetchedAt: string): SourceSnapshot {
  return {
    source,
    state,
    snapshot: 'full',
    url: 'https://example.test/list',
    fetched_at: fetchedAt,
    rows: 1,
    rows_sha256: '0'.repeat(64),
    parse_errors: 0,
    raw_key: 'zz-fixture-raw-body',
    raw_sha256: '0'.repeat(64),
    etag: null,
    last_modified: null,
    party_labels: [],
    status_labels: [],
    run_id: 'fixture-run',
  };
}

type FilingsInputs = NonNullable<StateInputs['filings']>;

function pilot(state: string, extra: Partial<StateInputs> = {}): StateInputs {
  return { ...stateInputs({ state }), ...extra };
}

function pilotStats(
  states: readonly StateInputs[],
  filingCoverage: FilingCoverageInputs = register(),
): ReturnType<typeof coverageStats>['states'] {
  return coverageStats(input(bundleInputs([...states]), { filingCoverage })).states;
}

function filings(
  failures: readonly SourceFailure[],
  snapshots: readonly SourceSnapshot[] = [],
): FilingsInputs {
  return {
    sources: snapshots.map((record) => ({
      snapshot: record,
      rows: [],
      readAt: record.fetched_at,
      proven: { complete: true, incomplete: null, unstated: [] },
    })),
    facts: [],
    failures,
  };
}

describe('coverageStats: filing adapters', () => {
  it('counties not read are listed with their reason', () => {
    const tx = pilotStats([pilot('TX')])['TX'];
    expect(tx?.filing_adapters.filter((entry) => entry.scope === 'county')).toEqual([
      {
        id: 'tx-zz-pdf',
        scope: 'county',
        status: 'none',
        reason: 'pdf_only',
        county_geoid: '48998',
        list: 'none',
        window_open: null,
        last_full_at: null,
      },
      {
        id: 'tx-zz-usable',
        scope: 'county',
        status: 'adapter',
        reason: null,
        county_geoid: '48999',
        list: 'adapter',
        window_open: null,
        last_full_at: null,
      },
    ]);
    // The finance source is listed in Texas only.
    expect(tx?.filing_adapters.find((entry) => entry.id === 'tx-tec')).toEqual({
      id: 'tx-tec',
      scope: 'finance',
      status: 'adapter',
      reason: null,
      county_geoid: null,
      list: 'adapter',
      window_open: null,
      last_full_at: null,
    });
  });

  it('the FEC is listed in every state', () => {
    const stats = pilotStats(PILOTS.map((state) => pilot(state)));
    for (const state of PILOTS) {
      expect(stats[state]?.filing_adapters.filter((entry) => entry.scope === 'federal')).toEqual([
        {
          id: 'fec',
          scope: 'federal',
          status: 'adapter',
          reason: null,
          county_geoid: null,
          list: 'adapter',
          window_open: null,
          last_full_at: null,
        },
      ]);
      expect(
        stats[state]?.filing_adapters.some((entry) => entry.id === 'tx-tec'),
        state,
      ).toBe(state === 'TX');
    }
  });

  it('blocked hosts by state', () => {
    const stats = pilotStats(
      PILOTS.map((state) => pilot(state)),
      register({ blockedFromCi: new Set(['portal.la.example.test']) }),
    );
    expect(stats['LA']?.blocked_hosts).toEqual(['portal.la.example.test']);
    for (const state of ['NC', 'TX', 'VA', 'WA']) {
      expect(stats[state]?.blocked_hosts, state).toEqual([]);
    }
  });

  it('a challenged source lists its host and reason', () => {
    const tx = pilotStats([
      pilot('TX', {
        filings: filings(
          [failure('tx-sos', 'TX', 'challenge', '2026-12-04T10:00:00.000Z')],
          [snapshot('tx-sos', 'TX', '2026-12-01T10:00:00.000Z')],
        ),
      }),
    ])['TX'];
    expect(tx?.blocked_hosts).toEqual(['app.tx.example.test']);
    expect(tx?.filing_adapters.find((entry) => entry.id === 'tx-sos')?.reason).toBe('challenge');
  });

  it('a refusal by robots.txt lists no host', () => {
    const tx = pilotStats([
      pilot('TX', {
        filings: filings([failure('tx-sos', 'TX', 'disallowed', '2026-12-04T10:00:00.000Z')]),
      }),
    ])['TX'];
    expect(tx?.filing_adapters.find((entry) => entry.id === 'tx-sos')?.reason).toBe('disallowed');
    expect(tx?.blocked_hosts).toEqual([]);
  });

  it('a failure older than the snapshot is cleared', () => {
    const tx = pilotStats([
      pilot('TX', {
        filings: filings(
          [failure('tx-sos', 'TX', 'challenge', '2026-12-01T10:00:00.000Z')],
          [snapshot('tx-sos', 'TX', '2026-12-04T10:00:00.000Z')],
        ),
      }),
    ])['TX'];
    expect(tx?.filing_adapters.find((entry) => entry.id === 'tx-sos')?.reason).toBeNull();
    expect(tx?.blocked_hosts).toEqual([]);
  });

  it('a challenged FEC run lists its host in every state', () => {
    const stats = pilotStats(
      PILOTS.map((state) => pilot(state)),
      register({
        nationalFailures: [failure('fec', 'US', 'challenge', '2026-12-04T10:00:00.000Z')],
      }),
    );
    for (const state of PILOTS) {
      expect(stats[state]?.blocked_hosts, state).toEqual(['www.fec.example.test']);
      expect(stats[state]?.filing_adapters.find((entry) => entry.id === 'fec')?.reason).toBe(
        'challenge',
      );
    }
  });

  it('a flagged archiver entry lists its host', () => {
    const stats = pilotStats(
      [pilot('VA'), pilot('NC')],
      register({
        snapshotSources: [
          snapshotSource('va-elections', 'VA', 'https://pages.va.example.test/list', true),
          snapshotSource('nc-sbe', 'NC', 'https://nc.example.test/lists', false),
        ],
      }),
    );
    expect(stats['VA']?.blocked_hosts).toEqual(['pages.va.example.test']);
    expect(stats['NC']?.blocked_hosts).toEqual([]);
  });

  it('the statewide list stays in filing_adapter', () => {
    const stats = pilotStats(PILOTS.map((state) => pilot(state)));
    expect(stats['TX']?.filing_adapter).toEqual({ id: 'tx-sos', status: 'adapter', reason: null });
    // A statewide list with no adapter is listed as none.
    expect(stats['LA']?.filing_adapter).toEqual({
      id: 'la-sos',
      status: 'none',
      reason: 'no_adapter',
    });
    expect(stats['LA']?.filing_adapters.find((entry) => entry.id === 'la-sos')).toEqual({
      id: 'la-sos',
      scope: 'state',
      status: 'none',
      reason: 'no_adapter',
      county_geoid: null,
      list: 'none',
      window_open: null,
      last_full_at: null,
    });
    // A source with no state of its own takes its registered adapter's.
    expect(stats['NC']?.filing_adapter).toEqual({ id: 'nc-sbe', status: 'adapter', reason: null });
    expect(stats['WA']?.filing_adapter).toEqual({
      id: 'wa-sos',
      status: 'none',
      reason: 'no_adapter',
    });
  });
});

describe('coverageStats: how each list is read (PIPE-coverage-report)', () => {
  const open = { states: new Set(['NC']), jurisdictions: new Set(['census:999001']) };
  const withLists = register({
    sources: [
      ...register().sources,
      sourceEntry('nc-zz-county', { state: 'NC' }),
      sourceEntry('nc-zz-table-state', { state: 'NC' }),
      sourceEntry('nc-zz-snapshot', { state: 'NC' }),
      sourceEntry('va-zz-snapshot', { state: 'VA' }),
    ],
    snapshotSources: [
      snapshotSource('nc-sbe', 'NC', 'https://nc.example.test/lists', false),
      snapshotSource('nc-zz-snapshot', 'NC', 'https://nc.example.test/other', false),
      snapshotSource('va-zz-snapshot', 'VA', 'https://va.example.test/other', false),
    ],
    adapters: [
      ...register().adapters,
      { id: 'nc-zz-county', state: 'NC' },
      { id: 'nc-zz-table-state', state: 'NC' },
    ],
    tableIds: new Set(['nc-zz-county', 'nc-zz-table-state']),
    jurisdictions: new Map([['nc-zz-county', 'census:999002']]),
    open,
  });

  it('adapter, table adapter or snapshot only, its window and its last full snapshot', () => {
    const stats = pilotStats(
      [
        pilot('NC', {
          filings: filings([], [snapshot('nc-sbe', 'NC', '2026-12-04T10:00:00.000Z')]),
        }),
        pilot('VA'),
      ],
      withLists,
    );
    const nc = new Map(stats['NC']?.filing_adapters.map((entry) => [entry.id, entry]));
    expect(nc.get('nc-sbe')).toMatchObject({
      status: 'adapter',
      list: 'adapter',
      window_open: true,
      last_full_at: '2026-12-04T10:00:00.000Z',
    });
    expect(nc.get('nc-zz-table-state')).toMatchObject({ list: 'table', window_open: true });
    // A county table adapter follows its own jurisdiction's window, closed here.
    expect(nc.get('nc-zz-county')).toMatchObject({ list: 'table', window_open: false });
    expect(nc.get('nc-zz-snapshot')).toEqual({
      id: 'nc-zz-snapshot',
      scope: 'state',
      status: 'none',
      reason: 'snapshot_only',
      county_geoid: null,
      list: 'snapshot',
      window_open: true,
      last_full_at: null,
    });
    expect(nc.get('fec')).toMatchObject({ list: 'adapter', window_open: null });
    const va = new Map(stats['VA']?.filing_adapters.map((entry) => [entry.id, entry]));
    expect(va.get('va-zz-snapshot')).toMatchObject({ list: 'snapshot', window_open: false });
    expect(va.has('nc-zz-snapshot')).toBe(false);
  });

  it('a report written before these fields still reads', () => {
    const stats = pilotStats([pilot('NC')]);
    const entry = stats['NC']?.filing_adapters[0];
    const { list, window_open, last_full_at, ...older } = entry ?? {};
    expect([list, window_open, last_full_at]).toEqual(['adapter', null, null]);
    expect(
      CoverageStatsSchema.parse({
        ...coverageStats(input(bundleInputs([pilot('NC')]), { filingCoverage: register() })),
        states: { NC: { ...stats['NC'], filing_adapters: [older] } },
      }).states['NC']?.filing_adapters[0],
    ).toEqual(older);
  });
});

describe('coverageStats: results', () => {
  const EXPORT_HOST = 'results.example.test';

  function resultRow(slug: string, host: string): BResult {
    return {
      source_key: `${slug}|2024-11-05|general|`,
      office_key: slug,
      election_key: null,
      election_date: '2024-11-05',
      kind: 'general',
      party: null,
      turnout_class: 'presidential_general',
      total_votes: 10,
      winner_votes: 6,
      margin_votes: 2,
      contested: true,
      candidates: null,
      certified: true,
      source_url: `https://${host}/zz/results`,
      checked_at: '2026-11-01T00:00:00.000Z',
      yes_votes: null,
      no_votes: null,
      retained: null,
      takes_office_on: null,
      takes_office_basis: null,
    };
  }

  it('results source per office type', () => {
    const types = ['type-a', 'type-b', 'type-c', 'type-d', 'type-e'];
    const state = stateInputs({
      expand: {
        meta: stageMeta('s04-expand'),
        offices: types.flatMap((type) => [
          office(`zz-${type}-1`, { office_type_id: type }),
          office(`zz-${type}-2`, { office_type_id: type }),
        ]),
      },
    });
    const base = input(bundleInputs([state]), {
      filingCoverage: register({
        sources: [
          sourceEntry('zz-results', {
            kind: 'dataset',
            results_host: true,
            url: `https://${EXPORT_HOST}/`,
          }),
        ],
      }),
    });
    const results = [
      // a: both offices with state-export rows only.
      resultRow('zz-type-a-1', EXPORT_HOST),
      resultRow('zz-type-a-2', EXPORT_HOST),
      // b: both with MEDSL rows only.
      resultRow('zz-type-b-1', 'medsl.example.test'),
      resultRow('zz-type-b-2', 'medsl.example.test'),
      // c: one MEDSL, one state export.
      resultRow('zz-type-c-1', 'medsl.example.test'),
      resultRow('zz-type-c-2', EXPORT_HOST),
      // d: neither; e: one office with MEDSL rows and the other with none.
      resultRow('zz-type-e-1', 'medsl.example.test'),
    ];
    const stats = coverageStats({
      ...base,
      states: base.states.map((s) => ({ ...s, rows: { ...s.rows, results } })),
    });
    const source = (type: string) => stats.states['ZZ']?.by_office_type[type]?.results_source;
    expect(types.map(source)).toEqual(['state_export', 'medsl', 'mixed', 'estimate', 'mixed']);
  });

  it('Louisiana results recorded as robots', () => {
    const meta = stageMeta('s07-results', 'LA', {
      checks: [
        {
          name: 'results_export:LA',
          passed: true,
          detail: JSON.stringify({
            source: 'la-results',
            status: 'robots',
            dates: 0,
            contests: 0,
            mapped: 0,
            unmapped: 0,
            skipped: { too_many_candidates: 0, tie: 0 },
          }),
        },
      ],
    });
    const nc = stageMeta('s07-results', 'NC', {
      checks: [
        {
          name: 'results_export:NC',
          passed: true,
          detail: JSON.stringify({
            source: 'nc-enrs',
            status: 'loaded',
            dates: 3,
            contests: 9,
            mapped: 7,
            unmapped: 2,
            skipped: { too_many_candidates: 0, tie: 0 },
          }),
        },
      ],
    });
    const stats = pilotStats([
      pilot('LA', { results: { meta, results: [] } }),
      pilot('NC', { results: { meta: nc, results: [] } }),
      pilot('TX', { results: { meta: stageMeta('s07-results', 'TX'), results: [] } }),
    ]);
    expect(stats['LA']?.results_export).toEqual({
      source: 'la-results',
      status: 'robots',
      dates: 0,
      mapped: 0,
      unmapped: 0,
    });
    expect(stats['NC']?.results_export).toEqual({
      source: 'nc-enrs',
      status: 'loaded',
      dates: 3,
      mapped: 7,
      unmapped: 2,
    });
    expect(stats['TX']?.results_export).toBeNull();
  });
});

describe('coverageStats: the nation', () => {
  const CHIEF = 'president-of-the-united-states';
  const nation: NationInputs = {
    ...stateInputs({
      state: 'US',
      fips: null,
      base: {
        meta: stageMeta('s01-base', 'US'),
        jurisdictions: [jurisdiction('nation:US', { kind: 'nation', state: 'US' })],
        districts: [district('nation:US', { jurisdiction_key: 'nation:US', level: 'federal' })],
      },
      known: {
        meta: stageMeta('s02-known', 'US', {
          checks: [
            { name: 'known', passed: true, detail: 'nation_offices=2 elector_contests=112' },
          ],
        }),
        offices: [
          office(CHIEF, {
            jurisdiction_key: 'nation:US',
            district_key: 'nation:US',
            office_type_id: 'us-president',
          }),
          office('vice-president-of-the-united-states', {
            jurisdiction_key: 'nation:US',
            district_key: 'nation:US',
            office_type_id: 'us-vice-president',
          }),
        ],
      },
    }),
    electorContests: [],
    electorResults: { meta: null, rows: [] },
  };

  it('the nation is counted under US with its offices and elector counters', () => {
    const stats = coverageStats(input(bundleInputs([zz()], { nation })));
    expect(CoverageStatsSchema.parse(stats)).toEqual(stats);
    const us = stats.states['US'];
    expect(us?.offices).toEqual({ total: 2, placeholder: 0 });
    expect(us?.by_office_type['us-president']?.offices).toBe(1);
    expect(us?.units).toEqual({
      county: 0,
      city: 0,
      township: 0,
      school_district: 0,
      special_district: 0,
      coop: 0,
      party: 0,
    });
    expect(us?.template).toBe('none');
    expect(us?.reported).toMatchObject({
      nation_offices: 2,
      elector_contests: 112,
      elector_results: 0,
      elector_conflicts: 0,
    });
    expect(Object.keys(stats.states).sort()).toEqual(['US', 'ZZ']);
  });

  it('without a nation there is no US entry', () => {
    expect(coverageStats(input(bundleInputs([zz()]))).states['US']).toBeUndefined();
  });
});

describe('the daily crawl counts', () => {
  const TODAY = '2026-11-26';
  const LISTED = { source: 'fixture-list', page: 'https://www.zz-fixture-list.example.gov/' };

  function crawlSite(key: string, host: string, category: CrawlSite['category']): CrawlSite {
    return {
      site_key: key,
      state: 'ZZ',
      category,
      name: 'Fixture site',
      site: `https://${host}/`,
      host,
      pages: [{ url: `https://${host}/`, page_kind: 'site' }],
      listed_by: LISTED,
      population: null,
      also: [],
    };
  }

  function crawlRow(site: CrawlSite, overrides: Partial<CrawlPage>): CrawlPage {
    return {
      url: site.site,
      host: site.host,
      site_key: site.site_key,
      state: 'ZZ',
      category: site.category,
      page_kind: 'site',
      etag: null,
      last_modified: null,
      change_sha256: 'a'.repeat(64),
      text_sha256: 'b'.repeat(64),
      checked_at: null,
      last_changed_at: null,
      consecutive_failures: 0,
      last_status: 200,
      ...overrides,
    };
  }

  function changeEvent(
    site: CrawlSite,
    observedAt: string,
    kind: ChangeEvent['kind'],
  ): ChangeEvent {
    return {
      url: site.site,
      host: site.host,
      state: 'ZZ',
      site_key: site.site_key,
      category: site.category,
      page_kind: 'site',
      kind,
      previous_change_sha256: kind === 'new' ? null : 'a'.repeat(64),
      change_sha256: kind === 'gone' ? null : 'c'.repeat(64),
      previous_text_sha256: kind === 'new' ? null : 'b'.repeat(64),
      text_sha256: kind === 'gone' ? null : 'd'.repeat(64),
      observed_at: observedAt,
      previous_checked_at: null,
    };
  }

  it('reads the inventory, the index, the latest reports and seven days of events', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({
      bucket,
      fetcher: NO_FETCHER,
      now: new Date(`${TODAY}T10:00:00.000Z`),
    });
    const town = crawlSite('census:zz-town', 'www.zz-town.example.gov', 'unit');
    const board = crawlSite(
      'election_authority:zz-board',
      'www.zz-board.example.gov',
      'election_authority',
    );
    const gone = crawlSite('census:zz-gone', 'www.zz-gone.example.gov', 'unit');
    await bucket.putBytes(
      crawlSitesKey('ZZ'),
      encodeNdjsonGz([town, board, gone]),
      'application/gzip',
    );
    await bucket.putBytes(
      crawlIndexKey('ZZ-0'),
      encodeNdjsonGz([
        crawlRow(town, { checked_at: `${TODAY}T04:40:00.000Z` }),
        crawlRow(board, { checked_at: '2026-11-25T04:40:00.000Z' }),
        crawlRow(gone, { checked_at: '2026-11-10T04:40:00.000Z', consecutive_failures: 5 }),
      ]),
      'application/gzip',
    );
    const zz = emptyStateReport();
    zz.refused_sites.robots = 2;
    zz.refused_sites.terms = 1;
    const base = {
      shard: 'ZZ-0',
      started_at: `${TODAY}T04:32:00.000Z`,
      finished_at: `${TODAY}T05:32:00.000Z`,
      elapsed_minutes: 60,
      budget_minutes: 105,
      requests: 10,
      pages_retried: 0,
      hosts: 3,
      held_hosts: [],
    };
    // An older day's report is not read: the latest crawl day counts.
    const older = emptyStateReport();
    older.refused_sites.blocked = 9;
    await writeCrawlReport(ctx, { ...base, day: '2026-11-25', states: { ZZ: older } });
    await writeCrawlReport(ctx, { ...base, day: TODAY, states: { ZZ: zz } });
    await writeChangeEvents(ctx, 'ZZ', '2026-11-19', 'ZZ-0', [
      changeEvent(town, '2026-11-19T04:40:00.000Z', 'changed'),
    ]);
    await writeChangeEvents(ctx, 'ZZ', '2026-11-20', 'ZZ-0', [
      changeEvent(town, '2026-11-20T04:40:00.000Z', 'changed'),
      changeEvent(board, '2026-11-20T04:41:00.000Z', 'new'),
    ]);
    await writeChangeEvents(ctx, 'ZZ', TODAY, 'ZZ-0', [
      changeEvent(board, `${TODAY}T04:41:00.000Z`, 'changed'),
    ]);

    const counts = await crawlCoverage(ctx, ['ZZ', 'YY']);
    expect(counts.get('ZZ')).toEqual({
      sites: {
        unit: 2,
        election_authority: 1,
        legislature: 0,
        court: 0,
        party: 0,
        finance_agency: 0,
        other_public: 0,
        governing_body: 0,
      },
      sites_checked_on_day: 1,
      sites_refused: { robots: 2, terms: 1, blocked: 0, robots_unavailable: 0 },
      sites_unreachable_7_days: 1,
      changed_pages_7_days: 2,
    });
    // A state with nothing in the home: every count is not known yet.
    expect(counts.get('YY')).toEqual(CRAWL_NOT_KNOWN);
  });

  it('a state entry carries the crawl counts only when the writer read them', () => {
    const without = coverageStats(input(bundleInputs([zz()]))).states['ZZ'];
    expect(without).not.toHaveProperty('crawl');
    const known = { ...CRAWL_NOT_KNOWN, sites_checked_on_day: 4 };
    const stats = coverageStats(input(bundleInputs([zz()]), { crawl: new Map([['ZZ', known]]) }));
    expect(CoverageStatsSchema.parse(stats)).toEqual(stats);
    expect(stats.states['ZZ']?.crawl).toEqual(known);
    const missing = coverageStats(input(bundleInputs([zz()]), { crawl: new Map() }));
    expect(missing.states['ZZ']?.crawl).toEqual(CRAWL_NOT_KNOWN);
  });
});

describe('the budgets and registration blocks', () => {
  const MANUAL = 'Government Finance and Employment Classification Manual, fixture section';
  const conflict = {
    value: '1000',
    source_url: 'https://example.test/zz/finance',
    quote: null,
    checked_at: '2026-11-01T00:00:00.000Z',
  };

  function registration(
    district: string,
    asOf: string,
    basis: 'eavs' | 'state_statistics',
  ): NonNullable<StateInputs['registration']>['district_registrations'][number] {
    return {
      source_key: `${district}|${asOf}|${basis}`,
      district_key: district,
      as_of: asOf,
      registered: 100,
      active: null,
      basis,
      source_url: 'https://example.test/zz/registration',
      quote: null,
      checked_at: '2026-11-01T00:00:00.000Z',
    };
  }

  it('counts local units by the kind of their budget, and districts by the basis of their rows', () => {
    const state: StateInputs = {
      ...stateInputs({
        base: {
          jurisdictions: [
            jurisdiction('state:ZZ', { kind: 'state', budget_cents: 5, budget_year: 2022 }),
            jurisdiction('census:990001', {
              kind: 'county',
              budget_cents: 100,
              budget_year: 2022,
              field_meta: { budget_cents: proof({ rule_citation: MANUAL }) },
            }),
            jurisdiction('census:990002', {
              kind: 'school_district',
              budget_cents: 200,
              budget_year: 2024,
              field_meta: { budget_cents: proof() },
            }),
            jurisdiction('census:990003', {
              kind: 'school_district',
              budget_cents: 300,
              budget_year: 2022,
              field_meta: { budget_cents: proof({ conflict: [conflict] }) },
            }),
            jurisdiction('census:990004', { kind: 'city' }),
            jurisdiction('coop:zz-electric', { kind: 'coop', budget_cents: 7, budget_year: 2022 }),
          ],
        },
      }),
      registration: {
        meta: stageMeta('s07-registration', 'ZZ', {
          checks: [
            { name: 'registration:ZZ', passed: true, detail: 'eavs_rows=2 eavs_unmapped=3' },
          ],
        }),
        district_registrations: [
          registration('tiger:county:99001', '2022-11-08', 'eavs'),
          registration('tiger:county:99001', '2024-11-05', 'eavs'),
          registration('tiger:county:99001', '2024-11-02', 'state_statistics'),
          registration('tiger:sldl:99001', '2024-11-02', 'state_statistics'),
        ],
        coverage: [{ name: 'registration_conflict', value: 1 }],
      },
    };
    const stats = coverageStats(input(bundleInputs([state])));
    expect(CoverageStatsSchema.parse(stats)).toEqual(stats);
    const entry = stats.states['ZZ'];
    expect(entry?.budgets).toEqual({
      units: 4,
      with_budget: 3,
      computed: 1,
      school_file: 2,
      conflicts: 1,
    });
    expect(entry?.registration).toEqual({
      districts: 2,
      eavs: 2,
      state_statistics: 2,
      conflicts: 1,
    });
    // The stage's counters reach the reported counts.
    expect(entry?.reported).toMatchObject({ eavs_rows: 2, eavs_unmapped: 3 });
  });

  it('a state with no registration output and no budget counts zeros', () => {
    const entry = coverageStats(input(bundleInputs([zz()]))).states['ZZ'];
    expect(entry?.budgets).toEqual({
      units: 4,
      with_budget: 0,
      computed: 0,
      school_file: 0,
      conflicts: 0,
    });
    expect(entry?.registration).toEqual({
      districts: 0,
      eavs: 0,
      state_statistics: 0,
      conflicts: 0,
    });
  });

  it('a coverage file written before the two blocks still reads, and a short block is refused', () => {
    const stats = coverageStats(input(bundleInputs([zz()])));
    const entry = stats.states['ZZ'];
    const older = Object.fromEntries(
      Object.entries(entry ?? {}).filter(([key]) => key !== 'budgets' && key !== 'registration'),
    );
    expect(CoverageStatsSchema.safeParse({ ...stats, states: { ZZ: older } }).success).toBe(true);
    const bad = { ...stats, states: { ZZ: { ...entry, registration: { districts: 1 } } } };
    expect(CoverageStatsSchema.safeParse(bad).success).toBe(false);
  });
});

describe('the precinct counters', () => {
  /** ZZ as a rollout state: stage 1's voting district counters and two precinct offices. */
  function precinctZz(): StateInputs {
    const state = zz();
    const party = 'party:ZZ:99001:democratic';
    return {
      ...state,
      base: {
        ...state.base,
        coverage: [
          ...state.base.coverage,
          { name: 'vtd:actual', value: 7 },
          { name: 'vtd:pseudo', value: 2 },
          { name: 'vtd:counties_all_actual', value: 1 },
          { name: 'vtd:invalid_code_features', value: 2 },
          { name: 'vtd:invalid_code_blocks', value: 4 },
          { name: 'vtd:counties_with_invalid_codes', value: 1 },
          { name: 'vtd:vest_agree', value: 5 },
          { name: 'vtd:vest_differ', value: 2 },
        ],
      },
      expand: {
        ...state.expand,
        offices: [
          ...state.expand.offices,
          ...['000001', '000002'].map((code) =>
            office(`zz-precinct-${code}`, {
              jurisdiction_key: party,
              district_key: `tiger:vtd:99001${code}`,
              office_type_id: 'party-precinct-committee',
            }),
          ),
          // A county stand-in of a pseudo county is not a precinct office.
          office('zz-county-precinct', {
            jurisdiction_key: 'party:ZZ:99003:democratic',
            district_key: 'county_approx:party:ZZ:99003:democratic',
            office_type_id: 'party-precinct-committee',
          }),
        ],
      },
    };
  }

  it('the five counters', () => {
    const reported = coverageStats(input(bundleInputs([precinctZz()]))).states['ZZ']?.reported;
    expect(VTD_COUNTERS).toEqual([
      'vtd:actual',
      'vtd:pseudo',
      'vtd:counties_all_actual',
      'vtd:invalid_code_features',
      'vtd:invalid_code_blocks',
      'vtd:counties_with_invalid_codes',
      'vtd:vest_agree',
      'vtd:vest_differ',
    ]);
    expect(reported).toMatchObject({
      'vtd:actual': 7,
      'vtd:pseudo': 2,
      'vtd:counties_all_actual': 1,
      'vtd:invalid_code_features': 2,
      'vtd:invalid_code_blocks': 4,
      'vtd:counties_with_invalid_codes': 1,
      'vtd:vest_agree': 5,
      'vtd:vest_differ': 2,
      [PRECINCT_OFFICES]: 2,
    });
  });

  it('a state outside the rollout has no precinct counters', () => {
    const reported = coverageStats(input(bundleInputs([zz()]))).states['ZZ']?.reported ?? {};
    for (const name of [...VTD_COUNTERS, PRECINCT_OFFICES]) {
      expect(reported).not.toHaveProperty([name]);
    }
  });
});

describe('named-seat counting rule (URL is never a named seat)', () => {
  it('separates seats_with_person, seats_with_address, seats_with_neither, and keeps limited-electorate holds strictly apart', () => {
    const state = zz();
    const offices = [
      // 3-seat council on county with website + body_page_url, 2 current holders (1 former holder ignored) -> 2 person, 1 address, 0 neither
      office('zz-council-with-url', {
        office_type_id: 'city-council',
        jurisdiction_key: 'census:990001',
        seats: 3,
        body_page_url: 'https://example.test/council',
      }),
      // 2-seat council on city with NO website and NO lead URL -> 0 person, 0 address, 2 neither
      office('zz-council-no-url', {
        office_type_id: 'city-council',
        jurisdiction_key: 'census:990002',
        seats: 2,
      }),
      // 2-seat school board on city with NO website, but has a body_lead URL -> NEVER a named seat; goes to seats_with_address!
      office('zz-school-lead-only', {
        office_type_id: 'school-board',
        jurisdiction_key: 'census:990002',
        seats: 2,
      }),
      // 5-seat landowner water district -> counted strictly apart in seats_on_hold, excluded from 3-way public totals!
      office('zz-water-landowner', {
        office_type_id: 'water-district-board',
        jurisdiction_key: 'census:990003',
        seats: 5,
        unnamed_seats: [
          {
            seat_label: null,
            reason: 'chosen_by_landowners',
            seats: 5,
            as_of: null,
            since: null,
            other_office_key: null,
            source_url: 'https://example.test/statute',
            quote: 'Landowners elect directors.',
            confidence: 'high',
            checked_at: '2026-12-30',
          },
        ],
      }),
      // 3-seat electric co-op board (member-elected via isLimitedElectorate) -> strictly seats_on_hold
      office('zz-coop', {
        office_type_id: 'coop-board',
        jurisdiction_key: 'census:990004',
        seats: 3,
      }),
    ];
    const people = [person('p1'), person('p2'), person('p3')];
    const officeholders = [
      holder('zz-council-with-url', 'p1', { until: null }),
      holder('zz-council-with-url', 'p2', { until: null }),
      holder('zz-council-with-url', 'p3', { until: '2025-12-31' }),
    ];

    const stats = coverageStats(
      input(
        bundleInputs([
          {
            ...state,
            expand: { ...state.expand, offices },
            people: { ...state.people, people, officeholders },
          },
        ]),
        {
          unreadLeads: [
            {
              kind: 'body_lead',
              office_key: 'zz-school-lead-only',
              url: 'https://example.test/school-board',
            },
          ],
        },
      ),
    );

    const byType = stats.states['ZZ']?.by_office_type;
    expect(byType?.['city-council']).toMatchObject({
      seats_with_person: 2,
      seats_with_address: 1,
      seats_with_neither: 2,
      seats_on_hold: 0,
    });
    expect(byType?.['school-board']).toMatchObject({
      seats_with_person: 0,
      seats_with_address: 2,
      seats_with_neither: 0,
      seats_on_hold: 0,
    });
    expect(byType?.['water-district-board']).toMatchObject({
      seats_with_person: 0,
      seats_with_address: 0,
      seats_with_neither: 0,
      seats_on_hold: 5,
    });
    expect(byType?.['coop-board']).toMatchObject({
      seats_with_person: 0,
      seats_with_address: 0,
      seats_with_neither: 0,
      seats_on_hold: 3,
    });
  });

  it('parses older coverage reports that omit the four seat counters', () => {
    const stats = coverageStats(input(bundleInputs([zz()])));
    const entry = stats.states['ZZ']?.by_office_type['county-commission'];
    if (entry === undefined) throw new Error('missing fixture type');
    const strip = new Set([
      'seats_with_person',
      'seats_with_address',
      'seats_with_neither',
      'seats_on_hold',
    ]);
    const legacy = Object.fromEntries(Object.entries(entry).filter(([k]) => !strip.has(k)));
    const zzState = stats.states['ZZ'];
    if (zzState === undefined) throw new Error('missing ZZ');
    expect(
      CoverageStatsSchema.safeParse({
        ...stats,
        states: { ZZ: { ...zzState, by_office_type: { 'county-commission': legacy } } },
      }).success,
    ).toBe(true);
  });

  it('produces identical coverage stats when row metrics are pre-extracted and state rows are released', () => {
    const state = zz();
    const baseInput = input(bundleInputs([state]));
    const fullStats = coverageStats(baseInput);

    const built = baseInput.states.find((s) => s.state === 'ZZ');
    if (built === undefined) throw new Error('missing built ZZ');
    const extracted = extractStateRowCoverage(state, built.rows, {
      now: baseInput.now,
      today: baseInput.today,
    });
    const releasedStats = coverageStats({
      ...baseInput,
      states: baseInput.states.map((s) => (s.state === 'ZZ' ? { ...s, rows: emptyRows() } : s)),
      precomputedRowCoverage: new Map([['ZZ', extracted]]),
    });
    expect(releasedStats).toEqual(fullStats);
  });
});
