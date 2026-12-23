// Unit tests for the auto-prioritized daily gap-closure action queue: shadowed-host detection
// (including real repository sources.yaml), ROI-weighted 95%-gate cluster ranking, recurring
// zero-yield & selector-drift alerts, and privacy-safe markdown rendering.
import { describe, expect, it } from 'vitest';
import { loadSources } from '../lib/data-files.ts';
import {
  buildGapPriorityQueue,
  detectRecurringZeroYield,
  detectShadowedHosts,
  normalizeUnmappedContestPattern,
  officeClustersFromPlanMetrics,
  rankMethodYieldRoi,
  rankOfficeGapClusters,
  renderGapPriorityMarkdown,
  summarizeUnmappedResultPatterns,
  yieldInputsFromDemotedMethods,
} from './gap-priority.ts';
import type {
  AdapterYieldInput,
  MethodYieldStatInput,
  OfficeGapClusterInput,
  ShadowSourceEntry,
  UnmappedResultContest,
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
    const virginia = alerts.find((a) => a.host === 'apps.elections.virginia.gov');
    expect(virginia).toBeDefined();
    expect(virginia?.kinds).toEqual(['terms_unread_shadowing', 'browser_mode_shadowing']);
    expect(virginia?.shadowingSourceIds).toContain('va-apps-elections-virginia-gov');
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

describe('summarizeUnmappedResultPatterns', () => {
  it('normalizes district numbers, ordinals, Roman numerals, and seat letters into reusable pattern templates', () => {
    expect(normalizeUnmappedContestPattern('District 12 Judge')).toBe('District <N> Judge');
    expect(normalizeUnmappedContestPattern('21st Judicial Circuit Judge')).toBe(
      '<N> Judicial Circuit Judge',
    );
    expect(normalizeUnmappedContestPattern('Superior Court Division IV')).toBe(
      'Superior Court Division <N>',
    );
    expect(normalizeUnmappedContestPattern('City Council Seat B')).toBe(
      'City Council Seat <LETTER>',
    );
    expect(normalizeUnmappedContestPattern('Board of Education District 3 (4-Year Term)')).toBe(
      'Board of Education District <N> (4-Year Term)',
    );
  });

  it('aggregates unmapped contests per (state, pattern), ranks top-N by frequency/ROI, and drops PII strings', () => {
    const contests: UnmappedResultContest[] = [
      { state: 'TX', contestName: 'District 12 Judge', electionDate: '2024-11-05' },
      { state: 'TX', contestName: 'District 5 Judge', electionDate: '2024-11-05' },
      { state: 'TX', contestName: 'District 9 Judge', electionDate: '2024-11-05' },
      { state: 'TX', contestName: 'District 14 Judge', electionDate: '2026-11-03' },
      { state: 'FL', contestName: '1st Judicial Circuit Judge', electionDate: '2024-11-05' },
      { state: 'FL', contestName: '4th Judicial Circuit Judge', electionDate: '2024-11-05' },
      { state: 'FL', contestName: '11th Judicial Circuit Judge', electionDate: '2024-11-05' },
      { state: 'OH', contestName: 'Township Trustee Ward 1', electionDate: '2025-11-04' },
      { state: 'OH', contestName: 'Township Trustee Ward 2', electionDate: '2025-11-04' },
      { state: 'CA', contestName: 'Water Board Division A', electionDate: '2024-11-05' },
      // PII-contaminated contest string must be excluded.
      {
        state: 'CA',
        contestName: 'District 1 clerk@county.example.gov',
        electionDate: '2024-11-05',
      },
    ];

    const top3 = summarizeUnmappedResultPatterns(contests, 3);
    expect(top3.map((p) => [p.state, p.pattern, p.count, p.uniqueContests])).toEqual([
      ['TX', 'District <N> Judge', 4, 4],
      ['FL', '<N> Judicial Circuit Judge', 3, 3],
      ['OH', 'Township Trustee Ward <N>', 2, 2],
    ]);
    expect(top3[0]?.electionDates).toEqual(['2024-11-05', '2026-11-03']);
    expect(top3[0]?.sampleContests).toEqual([
      'District 12 Judge',
      'District 14 Judge',
      'District 5 Judge',
    ]);
    expect(top3[0]?.recommendation).toContain('parameterized contest-map regex rule');

    // Verify PII row never enters output even with high limit.
    const all = summarizeUnmappedResultPatterns(contests, 10);
    expect(all.some((p) => p.pattern.includes('@'))).toBe(false);
    expect(summarizeUnmappedResultPatterns(contests, 0)).toEqual([]);
  });
});

describe('rankMethodYieldRoi', () => {
  it('computes verified yield per request, flags zeroYieldShare >= 0.5, merges shards, and emits concrete recommendations', () => {
    const stats: MethodYieldStatInput[] = [
      // High-ROI structured ArcGIS parser split across two shards -> merged cleanly.
      { method: 'arcgis-feature-server', verifiedReceipts: 60, requests: 10, zeroYieldRoutes: 0 },
      { method: 'arcgis-feature-server', verifiedReceipts: 60, requests: 10, zeroYieldRoutes: 1 },
      // Healthy HTML card parser just below 0.5 zero-yield threshold (49 / 100 = 0.49).
      {
        method: 'cms-directory-cards',
        verifiedReceipts: 80,
        requests: 100,
        zeroYieldRoutes: 49,
        totalRoutes: 100,
      },
      // Exactly at 0.50 zero-yield threshold -> flagged as high zero-yield drift!
      {
        method: 'generic-roster-table',
        verifiedReceipts: 25,
        requests: 50,
        zeroYieldRoutes: 25,
        state: 'CA',
      },
      // Complete zero-yield method -> flagged and recommended for pause/demotion.
      {
        method: 'legacy-pdf-scrape',
        verifiedReceipts: 0,
        requests: 18,
        zeroYieldRoutes: 18,
        state: 'TX',
      },
    ];

    const ranked = rankMethodYieldRoi(stats);
    expect(
      ranked.map((r) => [
        r.method,
        r.verifiedYieldPerRequest,
        r.zeroYieldShare,
        r.highZeroYieldDrift,
        r.status,
      ]),
    ).toEqual([
      ['arcgis-feature-server', 6, 0.05, false, 'high_roi'],
      ['cms-directory-cards', 0.8, 0.49, false, 'healthy'],
      ['generic-roster-table', 0.5, 0.5, true, 'high_zero_yield_drift'],
      ['legacy-pdf-scrape', 0, 1, true, 'zero_yield'],
    ]);

    expect(ranked[0]?.recommendation).toContain('Expand daily crawl budget');
    expect(ranked[2]?.recommendation).toContain('Tighten route admission');
    expect(ranked[3]?.recommendation).toContain('Pause or demote');
    expect(rankMethodYieldRoi([])).toEqual([]);
  });
});
