import { describe, expect, it } from 'vitest';
import { assemble } from './assemble.ts';
import { CoverageStatsSchema, coverageStats } from './coverage.ts';
import type { CoverageInput } from './coverage.ts';
import { extractionCounts } from './inputs.ts';
import type { BundleInputs, StateInputs } from './inputs.ts';
import {
  district,
  election,
  jurisdiction,
  office,
  proof,
  stageMeta,
  stateInputs,
  track,
} from './testing/rows.ts';

const NOW = new Date('2026-11-26T12:00:00.000Z');
const VERSION = '20261126T120000Z-full';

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

  it('CoverageStatsSchema refuses a state entry carrying filing_adapters or results_export', () => {
    const stats = coverageStats(input(bundleInputs([zz()])));
    const entry = stats.states['ZZ'];
    for (const extra of [{ filing_adapters: [] }, { results_export: null }]) {
      const bad = { ...stats, states: { ZZ: { ...entry, ...extra } } };
      expect(CoverageStatsSchema.safeParse(bad).success).toBe(false);
    }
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
