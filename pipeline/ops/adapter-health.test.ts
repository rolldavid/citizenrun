import { describe, expect, it } from 'vitest';
import { emptyStateReport } from '../crawl/report.ts';
import type { CrawlReport } from '../crawl/report.ts';
import type { StageMeta } from '../lib/runner.ts';
import type { RosterRead, StoredDirectories } from '../stages/local/state.ts';
import type { ResultRoute } from './collection/contest-feedback.ts';
import {
  CI_STATUS_MIN_EVIDENCE_NIGHTS,
  CI_STATUS_WINDOW_NIGHTS,
  classifyAdapterHealth,
  classifySourcesCiStatus,
  comparisonFromMoneyStageMeta,
  comparisonsFromCrawlReports,
  comparisonsFromPayObservations,
  comparisonsFromResultRoutes,
  comparisonsFromStoredDirectories,
  parseAdapterHealthInput,
  renderAdapterHealthMarkdown,
  renderSourceCiStatusMarkdown,
} from './adapter-health.ts';
import type { AdapterComparison, SourceNightlyAnswer } from './adapter-health.ts';

const TODAY = '2026-12-22';

describe('adapter drift and failure auto-classifier', () => {
  it('classifies row_drop_drift for >25% drops and drops to zero while ignoring mild jitter', () => {
    const comparisons: AdapterComparison[] = [
      {
        current: {
          sourceKey: 'pa-dced-local-officials',
          state: 'PA',
          lane: 'local',
          observedOn: TODAY,
          outcome: 'ok',
          rowCount: 60,
        },
        previous: {
          sourceKey: 'pa-dced-local-officials',
          state: 'PA',
          lane: 'local',
          observedOn: '2026-12-15',
          outcome: 'ok',
          rowCount: 100,
        },
      },
      {
        current: {
          sourceKey: 'ca-roster',
          state: 'CA',
          lane: 'local',
          observedOn: TODAY,
          outcome: 'ok',
          rowCount: 0,
        },
        previous: {
          sourceKey: 'ca-roster',
          state: 'CA',
          lane: 'local',
          observedOn: '2026-12-15',
          outcome: 'ok',
          rowCount: 3,
        },
      },
      {
        current: {
          sourceKey: 'oh-stable',
          state: 'OH',
          lane: 'local',
          observedOn: TODAY,
          outcome: 'ok',
          rowCount: 80,
        },
        previous: {
          sourceKey: 'oh-stable',
          state: 'OH',
          lane: 'local',
          observedOn: '2026-12-15',
          outcome: 'ok',
          rowCount: 100,
        },
      },
    ];

    const report = classifyAdapterHealth(comparisons);
    expect(report.summary.totalSources).toBe(3);
    expect(report.summary.healthySources).toBe(1);
    expect(report.summary.affectedSources).toBe(2);
    expect(report.summary.byCategory.row_drop_drift).toBe(2);

    const caIssue = report.issues.find((i) => i.sourceKey === 'ca-roster');
    expect(caIssue?.severity).toBe('critical');
    expect(caIssue?.lostRows).toBe(3);
    expect(caIssue?.dropRatio).toBe(1);

    const paIssue = report.issues.find((i) => i.sourceKey === 'pa-dced-local-officials');
    expect(paIssue?.severity).toBe('high');
    expect(paIssue?.lostRows).toBe(40);
    expect(paIssue?.dropRatio).toBe(0.4);
    expect(paIssue?.remediation).toBe('investigate-row-drop');
  });

  it('classifies url_moved_or_gone, waf_or_access_change, and schema_or_column_drift', () => {
    const comparisons: AdapterComparison[] = [
      {
        current: {
          sourceKey: 'tx-city-roster',
          state: 'TX',
          lane: 'local',
          observedOn: TODAY,
          httpStatus: 410,
          outcome: 'not_found',
          rowCount: 0,
        },
        previous: {
          sourceKey: 'tx-city-roster',
          state: 'TX',
          lane: 'local',
          observedOn: '2026-12-15',
          outcome: 'ok',
          rowCount: 150,
        },
      },
      {
        current: {
          sourceKey: 'il-comptroller',
          state: 'IL',
          lane: 'local',
          observedOn: TODAY,
          httpStatus: 403,
          accessReason: 'challenge',
          outcome: 'refused',
          rowCount: 0,
        },
        previous: {
          sourceKey: 'il-comptroller',
          state: 'IL',
          lane: 'local',
          observedOn: '2026-12-15',
          outcome: 'ok',
          rowCount: 90,
        },
      },
      {
        current: {
          sourceKey: 'wa-pdc',
          state: 'WA',
          lane: 'money',
          observedOn: TODAY,
          outcome: 'format',
          missingHeaders: ['Candidate Name', 'Ending Cash'],
          parseErrors: 18,
          collectedRows: 100,
          rowCount: 82,
        },
      },
    ];

    const report = classifyAdapterHealth(comparisons);
    const categories = new Set(report.issues.map((i) => i.category));
    expect(categories.has('url_moved_or_gone')).toBe(true);
    expect(categories.has('waf_or_access_change')).toBe(true);
    expect(categories.has('schema_or_column_drift')).toBe(true);

    const schemaIssue = report.issues.find((i) => i.category === 'schema_or_column_drift');
    expect(schemaIssue?.severity).toBe('critical');
    expect(schemaIssue?.remediation).toBe('repair-schema-parser');
    expect(schemaIssue?.evidence['missingHeaders']).toBe('candidate_name,ending_cash');

    const wafIssue = report.issues.find((i) => i.category === 'waf_or_access_change');
    expect(wafIssue?.remediation).toBe('review-access-policy');
    expect(wafIssue?.evidence['httpStatus']).toBe(403);
  });

  it('classifies stale_edition when edition is unchanged past expected refresh cadence', () => {
    const comparisons: AdapterComparison[] = [
      {
        current: {
          sourceKey: 'ma-ocpf',
          state: 'MA',
          lane: 'money',
          observedOn: '2026-12-22',
          edition: '2026-11-10',
          lastChangedOn: '2026-11-10',
          expectedCadenceDays: 14,
          outcome: 'written',
          rowCount: 500,
        },
        previous: {
          sourceKey: 'ma-ocpf',
          state: 'MA',
          lane: 'money',
          observedOn: '2026-12-01',
          edition: '2026-11-10',
          lastChangedOn: '2026-11-10',
          outcome: 'written',
          rowCount: 500,
        },
      },
      {
        current: {
          sourceKey: 'tx-tec',
          state: 'TX',
          lane: 'money',
          observedOn: '2026-12-22',
          edition: '2026-12-18',
          lastChangedOn: '2026-12-18',
          expectedCadenceDays: 14,
          outcome: 'written',
          rowCount: 500,
        },
      },
    ];

    const report = classifyAdapterHealth(comparisons);
    expect(report.issues).toHaveLength(1);
    expect(report.issues[0]?.category).toBe('stale_edition');
    expect(report.issues[0]?.sourceKey).toBe('ma-ocpf');
    expect(report.issues[0]?.severity).toBe('high');
    expect(report.issues[0]?.remediation).toBe('verify-source-cadence');
    expect(report.issues[0]?.evidence['ageDays']).toBe(42);
    expect(report.issues[0]?.evidence['overdueDays']).toBe(28);
  });

  it('classifies unmapped_contest_spike and unplaced_row_spike', () => {
    const comparisons: AdapterComparison[] = [
      {
        current: {
          sourceKey: 'mi-sos-results',
          state: 'MI',
          lane: 'results',
          observedOn: TODAY,
          outcome: 'loaded',
          rowCount: 40,
          contestsTotal: 100,
          contestsUnmapped: 60,
        },
        previous: {
          sourceKey: 'mi-sos-results',
          state: 'MI',
          lane: 'results',
          observedOn: '2026-12-01',
          outcome: 'loaded',
          rowCount: 85,
          contestsTotal: 100,
          contestsUnmapped: 15,
        },
      },
      {
        current: {
          sourceKey: 'ny-municipal-roster',
          state: 'NY',
          lane: 'local',
          observedOn: TODAY,
          outcome: 'ok',
          rowCount: 120,
          collectedRows: 200,
          placedRows: 120,
        },
      },
    ];

    const report = classifyAdapterHealth(comparisons);
    const unmapped = report.issues.find((i) => i.category === 'unmapped_contest_spike');
    expect(unmapped?.sourceKey).toBe('mi-sos-results');
    expect(unmapped?.severity).toBe('critical');
    expect(unmapped?.lostRows).toBe(60);
    expect(unmapped?.remediation).toBe('expand-contest-map');

    const unplaced = report.issues.find((i) => i.category === 'unplaced_row_spike');
    expect(unplaced?.sourceKey).toBe('ny-municipal-roster');
    expect(unplaced?.severity).toBe('high');
    expect(unplaced?.lostRows).toBe(80);
    expect(unplaced?.dropRatio).toBe(0.4);
    expect(unplaced?.remediation).toBe('repair-seat-placement');
  });

  it('converts StoredDirectories, CrawlReport, ResultRoute, and money StageMeta seamlessly', () => {
    const baseRow = {
      directory: 'wi-clerks',
      unit_name: 'Madison',
      unit_kind: 'city' as const,
      office_title: 'Mayor',
      body_name: null,
      seat: null,
      name: 'Pat Doe',
      first: 'Pat',
      middle: null,
      last: 'Doe',
      suffix: null,
      role: null,
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: 'https://elections.wi.gov/clerks',
      quote: 'Mayor Pat Doe',
      read_on: TODAY,
    };

    const prevDir: RosterRead<StoredDirectories> = {
      state: 'WI',
      source: 'directories',
      read_on: '2026-12-10',
      read_at: '2026-12-10T10:00:00Z',
      payload: {
        outcomes: { 'wi-clerks': 'ok', 'wi-counties': 'ok' },
        rows: [
          baseRow,
          { ...baseRow, unit_name: 'Milwaukee' },
          { ...baseRow, unit_name: 'Green Bay' },
          { ...baseRow, unit_name: 'Kenosha' },
          { ...baseRow, directory: 'wi-counties', unit_name: 'Dane County' },
        ],
      },
    };
    const currDir: RosterRead<StoredDirectories> = {
      state: 'WI',
      source: 'directories',
      read_on: TODAY,
      read_at: '2026-12-22T10:00:00Z',
      payload: {
        outcomes: { 'wi-clerks': 'ok', 'wi-counties': 'refused' },
        rows: [baseRow],
      },
    };

    const dirComparisons = comparisonsFromStoredDirectories({
      state: 'WI',
      current: currDir,
      previous: prevDir,
      today: TODAY,
      stageChecks: [{ name: 'rosters', detail: 'no_unit=12 seat_unknown=6 ok=1' }],
    });

    const prevStateCrawl = emptyStateReport();
    prevStateCrawl.pages_checked = 50;
    prevStateCrawl.results.unchanged = 48;
    const currStateCrawl = emptyStateReport();
    currStateCrawl.pages_checked = 50;
    currStateCrawl.results.unchanged = 10;
    currStateCrawl.results.gone = 15;
    currStateCrawl.refused_pages.challenge = 25;

    const prevCrawl: CrawlReport = {
      day: '2026-12-20',
      shard: 'a',
      started_at: '2026-12-20T01:00:00Z',
      finished_at: '2026-12-20T01:10:00Z',
      elapsed_minutes: 10,
      budget_minutes: 30,
      requests: 50,
      pages_retried: 0,
      hosts: 5,
      held_hosts: [],
      states: { WI: prevStateCrawl },
    };
    const currCrawl: CrawlReport = {
      ...prevCrawl,
      day: TODAY,
      started_at: '2026-12-22T01:00:00Z',
      finished_at: '2026-12-22T01:10:00Z',
      states: { WI: currStateCrawl },
    };

    const crawlComparisons = comparisonsFromCrawlReports(currCrawl, prevCrawl);

    const routes: ResultRoute[] = [
      {
        state: 'WI',
        source: 'wi-wec-2026',
        checked: '2026-12-22T02:00:00Z',
        dates: 1,
        contests: 40,
        mapped: 20,
        unmapped: 20,
        skipped: 0,
        next: 'inspect-map',
        movement: 'fewer-mapped',
      },
    ];
    const resultComparisons = comparisonsFromResultRoutes(routes, [], TODAY);

    const moneyMeta: Pick<StageMeta, 'finished_at' | 'checks' | 'files'> = {
      finished_at: '2026-12-22T03:05:00Z',
      checks: [{ name: 'adapter_contract', passed: false, detail: 'missing column' }],
      files: [{ name: 'money_receipts', rows: 0, sha256: 'a'.repeat(64) }],
    };
    const prevMoneyMeta: Pick<StageMeta, 'finished_at' | 'checks' | 'files'> = {
      finished_at: '2026-12-15T03:05:00Z',
      checks: [{ name: 'adapter_contract', passed: true, detail: 'ok' }],
      files: [{ name: 'money_receipts', rows: 1200, sha256: 'b'.repeat(64) }],
    };
    const moneyComparison = comparisonFromMoneyStageMeta({
      sourceKey: 'wi-ethics',
      scope: 'WI',
      current: moneyMeta,
      previous: prevMoneyMeta,
      today: TODAY,
    });

    const combined = [
      ...dirComparisons,
      ...crawlComparisons,
      ...resultComparisons,
      moneyComparison,
    ];
    const reportA = classifyAdapterHealth(combined);
    const reportB = classifyAdapterHealth([...combined].reverse());

    // Strictly deterministic regardless of input order.
    expect(reportA).toEqual(reportB);
    expect(reportA.summary.byLane.local).toBeGreaterThan(0);
    expect(reportA.summary.byLane.crawl).toBeGreaterThan(0);
    expect(reportA.summary.byLane.results).toBeGreaterThan(0);
    expect(reportA.summary.byLane.money).toBeGreaterThan(0);
    expect(reportA.summary.byCategory.unplaced_row_spike).toBeGreaterThan(0);
    expect(reportA.summary.byCategory.unmapped_contest_spike).toBe(1);
    expect(reportA.summary.byCategory.schema_or_column_drift).toBe(1);

    const markdown = renderAdapterHealthMarkdown(reportA, { maxIssues: 10 });
    expect(markdown).toContain('### Adapter drift & failure classification');
    expect(markdown).toContain('wi-ethics');
    expect(markdown).not.toContain('Pat Doe');
    expect(markdown).not.toContain('https://');
  });

  it('flags silent_zero_rows without prior baseline and failure_streak alerts', () => {
    const report = classifyAdapterHealth([
      {
        current: {
          sourceKey: 'ga-sos-roster',
          state: 'GA',
          lane: 'local',
          observedOn: TODAY,
          outcome: 'ok',
          rowCount: 0,
        },
      },
      {
        current: {
          sourceKey: 'fl-party-roster',
          state: 'FL',
          lane: 'local',
          observedOn: TODAY,
          outcome: 'error',
          consecutiveFailures: 5,
          rowCount: 0,
        },
      },
    ]);

    expect(report.summary.byCategory.silent_zero_rows).toBe(1);
    expect(report.summary.byCategory.failure_streak).toBe(1);
    const silent = report.issues.find((i) => i.category === 'silent_zero_rows');
    expect(silent?.sourceKey).toBe('ga-sos-roster');
    expect(silent?.severity).toBe('high');
    expect(silent?.remediation).toBe('investigate-row-drop');

    const streak = report.issues.find((i) => i.category === 'failure_streak');
    expect(streak?.sourceKey).toBe('fl-party-roster');
    expect(streak?.severity).toBe('critical');
    expect(streak?.remediation).toBe('investigate-failure-streak');
    expect(streak?.evidence['consecutiveFailures']).toBe(5);
  });

  it('normalizes array, comparison-object, and snapshot-pair JSON inputs cleanly', () => {
    const fromArray = parseAdapterHealthInput([
      {
        current: {
          sourceKey: 'tx-roster',
          state: 'TX',
          lane: 'local',
          observedOn: TODAY,
          outcome: 'ok',
          rowCount: 0,
        },
      },
    ]);
    expect(fromArray.comparisons).toHaveLength(1);

    const fromSnapshots = parseAdapterHealthInput({
      snapshots: [
        {
          sourceKey: 'oh-roster',
          state: 'OH',
          lane: 'local',
          observedOn: TODAY,
          outcome: 'ok',
          rowCount: 10,
        },
      ],
      previousSnapshots: [
        {
          sourceKey: 'oh-roster',
          state: 'OH',
          lane: 'local',
          observedOn: '2026-12-15',
          outcome: 'ok',
          rowCount: 100,
        },
      ],
      thresholds: { rowDropRatioThreshold: 0.2 },
    });
    expect(fromSnapshots.comparisons).toHaveLength(1);
    expect(fromSnapshots.comparisons[0]?.previous?.rowCount).toBe(100);
    expect(fromSnapshots.thresholds.rowDropRatioThreshold).toBe(0.2);

    expect(() => parseAdapterHealthInput({ invalid: true })).toThrow();
  });

  it('detects unseated_title_drift for unmodeled upstream office titles and bridges pay observations', () => {
    const comparisons: AdapterComparison[] = [
      {
        current: {
          sourceKey: 'fl-fac-counties',
          state: 'FL',
          lane: 'local',
          observedOn: TODAY,
          outcome: 'ok',
          rowCount: 20,
          collectedRows: 50,
          placedRows: 20,
          unseatedTitleCount: 30,
          unseatedTitles: ['Property Appraiser', 'Supervisor of Elections', 'Tax Collector'],
        },
        previous: {
          sourceKey: 'fl-fac-counties',
          state: 'FL',
          lane: 'local',
          observedOn: '2026-12-15',
          outcome: 'ok',
          rowCount: 48,
          collectedRows: 50,
          placedRows: 48,
          unseatedTitleCount: 2,
        },
      },
      ...comparisonsFromPayObservations([
        {
          register: 'wa-filing-fee',
          state: 'WA',
          observedOn: TODAY,
          matchedUnits: 80,
          previousMatchedUnits: 120,
          unmatchedUnits: 5,
          ambiguousUnits: 0,
          unmappedPositions: 9,
          failed: false,
          preservedPrevious: false,
          editionDownloadedOn: '2026-12-20',
        },
      ]),
    ];

    const report = classifyAdapterHealth(comparisons);
    expect(report.summary.byCategory.unseated_title_drift).toBe(2);
    expect(report.summary.byLane.pay).toBeGreaterThanOrEqual(2);

    const flIssue = report.issues.find(
      (i) => i.sourceKey === 'fl-fac-counties' && i.category === 'unseated_title_drift',
    );
    expect(flIssue).toMatchObject({
      severity: 'critical',
      remediation: 'update-title-map',
      lostRows: 30,
    });
    expect(flIssue?.evidence['unseatedTitles']).toBe(
      'property_appraiser,supervisor_of_elections,tax_collector',
    );
  });
});

describe('home-only / CI-status nightly source tracker', () => {
  const days = [
    '2027-01-10',
    '2027-01-11',
    '2027-01-12',
    '2027-01-13',
    '2027-01-14',
    '2027-01-15',
    '2027-01-16',
  ];

  function nightsFor(
    sourceKey: string,
    state: string,
    outcomes: readonly Partial<SourceNightlyAnswer>[],
  ): SourceNightlyAnswer[] {
    return outcomes.map((entry, idx) => ({
      sourceKey,
      state,
      day: days[idx] ?? '2027-01-16',
      ...entry,
    }));
  }

  it('classifies open, refused_in_cloud, needs_browser, and needs_person using the 5-of-7 nights rule and assigns a next step to every home-only source', () => {
    expect(CI_STATUS_WINDOW_NIGHTS).toBe(7);
    expect(CI_STATUS_MIN_EVIDENCE_NIGHTS).toBe(5);

    const answers: SourceNightlyAnswer[] = [
      // Open source: 6 ok nights out of 7.
      ...nightsFor('oh-open-roster', 'OH', [
        { outcome: 'ok', httpStatus: 200 },
        { outcome: 'ok', httpStatus: 200 },
        { outcome: 'ok', httpStatus: 200 },
        { outcome: 'ok', httpStatus: 200 },
        { outcome: 'ok', httpStatus: 200 },
        { outcome: 'ok', httpStatus: 200 },
        { outcome: 'fetch_error', httpStatus: 503 },
      ]),
      // Refused in cloud (5 of 7 nights 403/refused), has alternate publisher.
      ...nightsFor('tx-cloud-refused-alt', 'TX', [
        { outcome: 'refused', httpStatus: 403 },
        { outcome: 'refused', httpStatus: 403 },
        { outcome: 'refused', httpStatus: 403 },
        { outcome: 'refused', httpStatus: 403 },
        { outcome: 'refused', httpStatus: 403 },
        { outcome: 'ok', httpStatus: 200 },
        { outcome: 'ok', httpStatus: 200 },
      ]),
      // Refused in cloud (6 of 7 nights), no alternate -> home_weekly_fetch.
      ...nightsFor('tx-cloud-refused-home', 'TX', [
        { outcome: 'challenge', httpStatus: 403 },
        { outcome: 'challenge', httpStatus: 403 },
        { outcome: 'challenge', httpStatus: 403 },
        { outcome: 'challenge', httpStatus: 403 },
        { outcome: 'challenge', httpStatus: 403 },
        { outcome: 'challenge', httpStatus: 403 },
      ]),
      // Needs browser (5 of 7 nights js_shell), yearly cadence -> annual_owner_save with recheckOn.
      ...nightsFor('fl-js-shell-yearly', 'FL', [
        { outcome: 'js_shell' },
        { outcome: 'js_shell' },
        { outcome: 'js_shell' },
        { outcome: 'js_shell' },
        { outcome: 'js_shell' },
      ]),
      // Needs person (5 of 7 nights captcha), office can send file -> office_sent_file.
      ...nightsFor('pa-captcha-portal', 'PA', [
        { accessReason: 'captcha' },
        { accessReason: 'captcha' },
        { accessReason: 'captcha' },
        { accessReason: 'captcha' },
        { accessReason: 'captcha' },
      ]),
      // Single-night refusal (1 of 7) and 4-night refusal (4 of 7) MUST stay unknown.
      ...nightsFor('nc-one-night-refusal', 'NC', [{ outcome: 'refused', httpStatus: 403 }]),
      ...nightsFor('nc-four-night-refusal', 'NC', [
        { outcome: 'refused', httpStatus: 403 },
        { outcome: 'refused', httpStatus: 403 },
        { outcome: 'refused', httpStatus: 403 },
        { outcome: 'refused', httpStatus: 403 },
      ]),
    ];

    const report = classifySourcesCiStatus({
      day: '2027-01-16',
      answers,
      metadata: [
        { sourceKey: 'oh-open-roster', state: 'OH', affectedSeats: 120, cadence: 'daily' },
        {
          sourceKey: 'tx-cloud-refused-alt',
          state: 'TX',
          affectedSeats: 80,
          cadence: 'weekly',
          hasAlternatePublisher: true,
        },
        { sourceKey: 'tx-cloud-refused-home', state: 'TX', affectedSeats: 45, cadence: 'weekly' },
        { sourceKey: 'fl-js-shell-yearly', state: 'FL', affectedSeats: 30, cadence: 'yearly' },
        {
          sourceKey: 'pa-captcha-portal',
          state: 'PA',
          affectedSeats: 60,
          cadence: 'monthly',
          officeCanSendFile: true,
        },
        { sourceKey: 'nc-one-night-refusal', state: 'NC', affectedSeats: 25 },
        { sourceKey: 'nc-four-night-refusal', state: 'NC', affectedSeats: 15 },
      ],
    });

    expect(report.totals).toEqual({
      totalSources: 7,
      open: 1,
      refused_in_cloud: 2,
      needs_browser: 1,
      needs_person: 1,
      unknown: 2,
      homeOnlySources: 4,
      homeOnlySeats: 215,
    });

    const byKey = new Map(report.sources.map((r) => [r.sourceKey, r]));
    expect(byKey.get('oh-open-roster')).toMatchObject({ status: 'open', nextStep: null });
    expect(byKey.get('tx-cloud-refused-alt')).toMatchObject({
      status: 'refused_in_cloud',
      nextStep: 'alternate_publisher',
      affectedSeats: 80,
    });
    expect(byKey.get('tx-cloud-refused-home')).toMatchObject({
      status: 'refused_in_cloud',
      nextStep: 'home_weekly_fetch',
      affectedSeats: 45,
    });
    expect(byKey.get('fl-js-shell-yearly')).toMatchObject({
      status: 'needs_browser',
      nextStep: 'annual_owner_save',
      recheckOn: '2028-01-16',
    });
    expect(byKey.get('pa-captcha-portal')).toMatchObject({
      status: 'needs_person',
      nextStep: 'office_sent_file',
    });
    expect(byKey.get('nc-one-night-refusal')).toMatchObject({ status: 'unknown', nextStep: null });
    expect(byKey.get('nc-four-night-refusal')).toMatchObject({ status: 'unknown', nextStep: null });

    // Every home-only source has a non-null next step.
    const homeOnly = report.sources.filter(
      (r) =>
        r.status === 'refused_in_cloud' ||
        r.status === 'needs_browser' ||
        r.status === 'needs_person',
    );
    expect(homeOnly).toHaveLength(4);
    expect(homeOnly.every((r) => r.nextStep !== null)).toBe(true);

    // State breakdown aggregates TX (2 sources, 125 seats) first.
    expect(report.byState[0]).toMatchObject({
      state: 'TX',
      homeOnlySources: 2,
      affectedSeats: 125,
      refusedInCloud: 2,
    });

    const md = renderSourceCiStatusMarkdown(report);
    expect(md).toContain('4 home-only sources affecting 215 seats');
    expect(md).toContain('| TX | 2 | 125 | 2 | 0 | 0 |');
    expect(md).toContain('alternate_publisher');
    expect(md).toContain('home_weekly_fetch');
    expect(md).toContain('annual_owner_save');
    expect(md).toContain('office_sent_file');
  });
});
