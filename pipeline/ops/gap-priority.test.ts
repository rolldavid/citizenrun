// Unit tests for the auto-prioritized daily gap-closure action queue: shadowed-host detection
// (including real repository sources.yaml), ROI-weighted 95%-gate cluster ranking, recurring
// zero-yield & selector-drift alerts, and privacy-safe markdown rendering.
import { describe, expect, it } from 'vitest';
import { loadSources } from '../lib/data-files.ts';
import {
  buildGapPriorityQueue,
  detectRecurringZeroYield,
  detectShadowedHosts,
  officeClustersFromPlanMetrics,
  rankOfficeGapClusters,
  renderGapPriorityMarkdown,
  yieldInputsFromDemotedMethods,
} from './gap-priority.ts';
import type {
  AdapterYieldInput,
  OfficeGapClusterInput,
  ShadowSourceEntry,
} from './gap-priority.ts';

describe('detectShadowedHosts', () => {
  it('flags both terms_unread_shadowing and browser_mode_shadowing while skipping hard-blocked hosts', () => {
    const sources: ShadowSourceEntry[] = [
      // Host 1: classic lacity.gov-style double shadowing (unread browser crawl_host + reviewed http adapter).
      {
        id: 'zz-city-charter',
        kind: 'crawl_host',
        url: 'https://city.example.gov/government/charter',
        mode: 'browser',
        mode_reason: 'refused_plain_client',
        terms_read_on: null,
        state: 'CA',
      },
      {
        id: 'zz-city-officials',
        kind: 'crawl_host',
        url: 'https://city.example.gov/directory',
        hosts: ['city.example.gov'],
        mode: 'http',
        terms_read_on: '2026-12-22',
        state: 'CA',
      },
      // Host 2: browser_mode_shadowing only (both reviewed, but browser crawl_host shadows plain-HTTP adapter).
      {
        id: 'zz-portal-browser',
        kind: 'crawl_host',
        url: 'https://portal.example.gov/',
        mode: 'browser',
        mode_reason: 'script_rendered',
        terms_read_on: '2026-11-29',
        state: 'WV',
      },
      {
        id: 'zz-portal-http',
        kind: 'adapter',
        url: 'https://portal.example.gov/public/home',
        mode: 'http',
        terms_read_on: '2026-12-20',
        state: 'WV',
      },
      // Host 3: terms_unread_shadowing only (unread browser adapter + reviewed browser crawl_host).
      {
        id: 'zz-state-unread',
        kind: 'adapter',
        url: 'https://state.example.gov/stats',
        mode: 'browser',
        mode_reason: 'refused_plain_client',
        terms_read_on: null,
        state: 'MS',
      },
      {
        id: 'zz-state-reviewed',
        kind: 'crawl_host',
        url: 'https://state.example.gov/',
        mode: 'browser',
        mode_reason: 'refused_plain_client',
        terms_read_on: '2026-12-20',
        state: 'MS',
      },
      // Host 4: forbidden host must NEVER be flagged for weakening.
      {
        id: 'zz-forbidden-host',
        kind: 'crawl_host',
        url: 'https://walled.example.gov/',
        mode: 'http',
        terms_read_on: null,
        forbidden: true,
        state: 'TX',
      },
      {
        id: 'zz-forbidden-sibling',
        kind: 'adapter',
        url: 'https://walled.example.gov/dir',
        mode: 'http',
        terms_read_on: '2026-12-10',
        state: 'TX',
      },
      // Host 5: host-wide terms_forbid manual block must NEVER be flagged for weakening.
      {
        id: 'zz-terms-forbid',
        kind: 'crawl_host',
        url: 'https://restricted.example.gov/',
        mode: 'manual',
        mode_reason: 'terms_forbid',
        terms_read_on: '2026-12-01',
        state: 'NY',
      },
      {
        id: 'zz-restricted-http',
        kind: 'adapter',
        url: 'https://restricted.example.gov/list',
        mode: 'http',
        terms_read_on: '2026-12-10',
        state: 'NY',
      },
    ];

    const alerts = detectShadowedHosts(sources);
    expect(alerts.map((a) => [a.host, a.kinds])).toEqual([
      ['city.example.gov', ['terms_unread_shadowing', 'browser_mode_shadowing']],
      ['portal.example.gov', ['browser_mode_shadowing']],
      ['state.example.gov', ['terms_unread_shadowing']],
    ]);
    expect(alerts[0]?.shadowingSourceIds).toEqual(['zz-city-charter']);
    expect(alerts[0]?.reviewedSourceIds).toEqual(['zz-city-officials']);
    expect(alerts[0]?.states).toEqual(['CA']);
  });

  it('detects real shadowed hosts in the repository data/sources.yaml register', async () => {
    const sources = await loadSources();
    const alerts = detectShadowedHosts(sources);
    const lacity = alerts.find((a) => a.host === 'lacity.gov');
    expect(lacity).toBeDefined();
    expect(lacity?.kinds).toEqual(['terms_unread_shadowing', 'browser_mode_shadowing']);
    expect(lacity?.shadowingSourceIds).toContain('ca-lacity-gov');
    expect(lacity?.reviewedSourceIds).toContain('ca-la-officials');

    const virginia = alerts.find((a) => a.host === 'apps.elections.virginia.gov');
    expect(virginia).toBeDefined();
    expect(virginia?.kinds).toEqual(['terms_unread_shadowing', 'browser_mode_shadowing']);
  });
});

describe('rankOfficeGapClusters', () => {
  it('ranks (state, office_type_id) pairs by missing holders weighted by distance to the 95% gate and caps at top 20', () => {
    const clusters: OfficeGapClusterInput[] = [
      // Already above 95% gate: large missing count, 0 distance to gate -> ranked behind sub-95% clusters.
      {
        state: 'OH',
        officeTypeId: 'township-trustee',
        totalOffices: 4000,
        withCurrentHolder: 3840,
      },
      // High missing AND steep distance to 95% gate (45% -> dist 0.50, missing 550 -> ROI 275).
      {
        state: 'CA',
        officeTypeId: 'city-council-member',
        totalOffices: 1000,
        withCurrentHolder: 450,
      },
      // Same missing count (550), much closer to 95% gate (89% -> dist 0.06 -> ROI 33).
      {
        state: 'TX',
        officeTypeId: 'county-commissioner',
        totalOffices: 5000,
        withCurrentHolder: 4450,
      },
      // Existing reader gets a modest 1.1x boost (500 missing, 50% -> dist 0.45 -> 500 * 0.45 * 1.1 = 247.5).
      {
        state: 'NY',
        officeTypeId: 'town-board-member',
        totalOffices: 1000,
        withCurrentHolder: 500,
        hasReader: true,
      },
      // Duplicate shard rows merge cleanly before scoring.
      {
        state: 'PA',
        officeTypeId: 'borough-council-member',
        totalOffices: 400,
        withCurrentHolder: 100,
      },
      {
        state: 'PA',
        officeTypeId: 'borough-council-member',
        totalOffices: 400,
        withCurrentHolder: 100,
      },
      // 100% covered cluster is excluded.
      { state: 'WA', officeTypeId: 'county-auditor', totalOffices: 39, withCurrentHolder: 39 },
    ];

    const ranked = rankOfficeGapClusters(clusters);
    expect(ranked.map((c) => [c.state, c.officeTypeId, c.roiScore, c.neededForGate])).toEqual([
      ['PA', 'borough-council-member', 420, 560],
      ['CA', 'city-council-member', 275, 500],
      ['NY', 'town-board-member', 247.5, 450],
      ['TX', 'county-commissioner', 33, 300],
      ['OH', 'township-trustee', 0, 0],
    ]);

    // Verify top-20 cap deterministically.
    const many: OfficeGapClusterInput[] = Array.from({ length: 25 }, (_, i) => ({
      state: 'IL',
      officeTypeId: `office-type-${String(i + 1).padStart(2, '0')}`,
      totalOffices: 100,
      withCurrentHolder: i * 2,
    }));
    expect(rankOfficeGapClusters(many)).toHaveLength(20);
  });
});

describe('detectRecurringZeroYield', () => {
  it('distinguishes selector drift from persistent zero-yield and flags recurring parser misses', () => {
    const inputs: AdapterYieldInput[] = [
      // Previously yielded rows, then 3 consecutive 0-row runs -> selector_drift!
      {
        targetId: 'ca-metro-directory',
        targetKind: 'adapter',
        state: 'CA',
        runs: [
          { runDay: '2026-12-18', rowsExtracted: 18 },
          { runDay: '2026-12-19', rowsExtracted: 0, parserMisses: 4 },
          { runDay: '2026-12-20', rowsExtracted: 0, parserMisses: 4 },
          { runDay: '2026-12-21', rowsExtracted: 0, parserMisses: 4 },
        ],
      },
      // Never yielded rows, 2 consecutive 0-row runs -> persistent_zero_yield.
      {
        targetId: 'boards.example.gov',
        targetKind: 'host',
        state: 'OR',
        runs: [
          { runDay: '2026-12-20', rowsExtracted: 0 },
          { runDay: '2026-12-21', rowsExtracted: 0 },
        ],
      },
      // Still yielding rows, but recurring parser misses across 3 consecutive runs -> recurring_parser_miss.
      {
        targetId: 'cms-cards-parser',
        targetKind: 'parser',
        state: 'WA',
        runs: [
          { runDay: '2026-12-19', rowsExtracted: 12, parserMisses: 3 },
          { runDay: '2026-12-20', rowsExtracted: 11, parserMisses: 4 },
          { runDay: '2026-12-21', rowsExtracted: 10, parserMisses: 3 },
        ],
      },
      // Single transient 0-row dip -> NOT alerted.
      {
        targetId: 'transient-adapter',
        targetKind: 'adapter',
        state: 'CO',
        runs: [
          { runDay: '2026-12-20', rowsExtracted: 20 },
          { runDay: '2026-12-21', rowsExtracted: 0 },
        ],
      },
      // Healthy adapter -> NOT alerted.
      {
        targetId: 'healthy-adapter',
        targetKind: 'adapter',
        state: 'MN',
        runs: [
          { runDay: '2026-12-20', rowsExtracted: 15, parserMisses: 0 },
          { runDay: '2026-12-21', rowsExtracted: 15, parserMisses: 0 },
        ],
      },
    ];

    const alerts = detectRecurringZeroYield(inputs);
    expect(
      alerts.map((a) => [a.targetId, a.alertKind, a.consecutiveZeroYield, a.totalParserMisses]),
    ).toEqual([
      ['ca-metro-directory', 'selector_drift', 3, 12],
      ['boards.example.gov', 'persistent_zero_yield', 2, 0],
      ['cms-cards-parser', 'recurring_parser_miss', 0, 10],
    ]);
  });
});

describe('buildGapPriorityQueue & renderGapPriorityMarkdown', () => {
  it('combines all three signals into a deterministic ranked queue and privacy-safe markdown', () => {
    const planClusters = officeClustersFromPlanMetrics(
      'CA',
      [
        { type: 'city-council-member', field: 'withHolder', n: 500, observed: 200 },
        { type: 'city-council-member', field: 'meetings', n: 500, observed: 100 },
      ],
      new Set(['city-council-member']),
    );
    const demotedYields = yieldInputsFromDemotedMethods([
      { state: 'TX', method: 'roster-page', consecutiveZeroYield: 3, verified: 12 },
    ]);

    const queue = buildGapPriorityQueue({
      sources: [
        {
          id: 'zz-unread',
          kind: 'crawl_host',
          url: 'https://city.example.gov/charter',
          mode: 'browser',
          terms_read_on: null,
          state: 'CA',
        },
        {
          id: 'zz-reviewed',
          kind: 'crawl_host',
          url: 'https://city.example.gov/directory',
          mode: 'http',
          terms_read_on: '2026-12-22',
          state: 'CA',
        },
      ],
      officeClusters: planClusters,
      adapterYields: demotedYields,
    });

    expect(queue.summary).toEqual({
      shadowedHostCount: 1,
      subGateClusterCount: 1,
      totalMissingHolders: 300,
      zeroYieldAlertCount: 1,
      selectorDriftCount: 1,
    });
    expect(queue.actions.map((a) => [a.rank, a.category, a.target])).toEqual([
      [1, 'office_gap_cluster', 'CA/city-council-member'],
      [2, 'zero_yield_drift', 'TX:roster-page'],
      [3, 'shadowed_host', 'city.example.gov'],
    ]);

    const md = renderGapPriorityMarkdown(queue).join('\n');
    expect(md).toContain('#### Shadowed-host policy alerts');
    expect(md).toContain('#### Top ROI unlinked office clusters (target 95% gate)');
    expect(md).toContain('#### Recurring zero-yield and parser-miss drift alerts');
    expect(md).toContain('city.example.gov');
    expect(md).toContain('CA | city-council-member');
    expect(md).toContain('TX:roster-page');
    expect(md).not.toContain('https://');
  });
});
