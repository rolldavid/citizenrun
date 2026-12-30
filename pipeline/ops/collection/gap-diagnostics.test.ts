import { describe, expect, it } from 'vitest';
import type { ResultRoute } from './contest-feedback.ts';
import {
  appendNightlyDirectoryHistory,
  buildDailyExceptionReport,
  buildNightlyDirectoryRecord,
} from './daily-exception-report.ts';
import { dispatchFor } from './dispatch.ts';
import { bit, prepare } from './engine.ts';
import type { Observation } from './feedback.ts';
import {
  CMS_FAILURE_REPORT_KEY,
  CmsFailureReportSchema,
  classifyParserFailureReason,
  computeGapDiagnostics,
  createGapDiagnosticsAccumulator,
  parseCmsFailureCounts,
  parseCmsFailureToken,
  parseLocalFailureCounts,
  renderGapDiagnosticsMarkdown,
} from './gap-diagnostics.ts';

const version = '20270501T120000Z-full';
const day = '2027-05-01';

function obs(unit: string, type: string, hits: number, due: string | null = null): Observation {
  return {
    unit,
    type,
    district: null,
    hits,
    due,
    page: false,
  };
}

describe('automated gap-closure priority diagnostics (ENG-09)', () => {
  it('separates reader-backed gaps from no-reader gaps and identifies leading office types', () => {
    const txOffices = new Map<string, Observation>([
      ['tx-council-1', obs('census:100001', 'city-council', bit('nonPlaceholder'), '2027-05-15')],
      ['tx-council-2', obs('census:100002', 'city-council', bit('nonPlaceholder'), '2027-05-15')],
      [
        'tx-clerk-1',
        obs('census:100003', 'county-clerk', bit('nonPlaceholder') | bit('sourcedRoster')),
      ],
    ]);
    const { plan: txPlan } = prepare({
      state: 'TX',
      version,
      day,
      offices: txOffices,
      previous: null,
      receipts: [],
      pending: 0,
      access: [],
    });
    const txQueue = dispatchFor(txPlan);
    txQueue.note(
      { unit: 'census:100001', type: 'city-council', due: '2027-05-15' },
      'sourcedRoster',
      'state-directory',
      '2027-04-10',
      false,
      true,
      true,
    );
    txQueue.note(
      { unit: 'census:100002', type: 'city-council', due: '2027-05-15' },
      'sourcedRoster',
      'body-page',
      '2027-04-15',
      false,
      true,
      false,
    );
    // Unassigned method routes to source-review (no automated reader).
    txQueue.note(
      { unit: 'census:100001', type: 'city-council', due: '2027-05-15' },
      'citedPay',
      'budget',
      '2027-04-12',
      false,
      true,
      false,
    );
    txQueue.note(
      { unit: 'census:100002', type: 'city-council', due: '2027-05-15' },
      'citedPay',
      'budget',
      '2027-04-12',
      false,
      true,
      false,
    );
    txQueue.note(
      { unit: 'census:100003', type: 'county-clerk', due: null },
      'citedPay',
      'pay-schedule',
      '2027-04-20',
      false,
      true,
      false,
    );
    const { dispatch: txDispatch } = txQueue.finish(3);

    const iaOffices = new Map<string, Observation>([
      ['ia-board-1', obs('census:200001', 'school-board', bit('nonPlaceholder'))],
    ]);
    const { plan: iaPlan } = prepare({
      state: 'IA',
      version,
      day,
      offices: iaOffices,
      previous: null,
      receipts: [],
      pending: 0,
      access: [],
    });
    const iaQueue = dispatchFor(iaPlan);
    iaQueue.note(
      { unit: 'census:200001', type: 'school-board', due: null },
      'cutoffTime',
      'unassigned-filing-source',
      '2027-04-01',
      false,
      true,
      false,
    );
    const { dispatch: iaDispatch } = iaQueue.finish(1);

    const report = computeGapDiagnostics([
      { dispatch: txDispatch, plan: txPlan },
      { dispatch: iaDispatch, plan: iaPlan },
    ]);

    expect(report.totalMissing).toBe(6);
    expect(report.totalOverdue).toBe(6);
    expect(report.totalLost).toBe(1);
    expect(report.readerMissing).toBe(3);
    expect(report.noReaderMissing).toBe(3);

    expect(report.topBottlenecks).toEqual([
      {
        state: 'TX',
        field: 'citedPay',
        topOfficeType: 'city-council',
        missing: 3,
        deficit: 3,
        overdue: 3,
        lost: 0,
        readerMissing: 1,
        noReaderMissing: 2,
        action: 'mixed',
      },
      {
        state: 'TX',
        field: 'sourcedRoster',
        topOfficeType: 'city-council',
        missing: 2,
        deficit: 2,
        overdue: 2,
        lost: 1,
        readerMissing: 2,
        noReaderMissing: 0,
        action: 'run-or-fix-reader',
      },
      {
        state: 'IA',
        field: 'cutoffTime',
        topOfficeType: 'school-board',
        missing: 1,
        deficit: 1,
        overdue: 1,
        lost: 0,
        readerMissing: 0,
        noReaderMissing: 1,
        action: 'build-reader',
      },
    ]);

    expect(report.noReaderByField).toEqual([
      {
        field: 'citedPay',
        states: 1,
        noReaderMissing: 2,
        noReaderDue: 2,
        noReaderOverdue: 2,
        readerMissing: 1,
        readerDue: 1,
        readerOverdue: 1,
      },
      {
        field: 'cutoffTime',
        states: 1,
        noReaderMissing: 1,
        noReaderDue: 1,
        noReaderOverdue: 1,
        readerMissing: 0,
        readerDue: 0,
        readerOverdue: 0,
      },
    ]);

    // Streaming accumulator produces identical results and markdown omits PII/URLs/slugs (D-116).
    const acc = createGapDiagnosticsAccumulator();
    acc.add(iaDispatch, iaPlan);
    acc.add(txDispatch, txPlan);
    expect(acc.finish()).toEqual(report);

    const md = renderGapDiagnosticsMarkdown(report).join('\n');
    expect(md).toContain('#### Automated gap-closure repair queue');
    expect(md).toContain('| TX | citedPay | city-council | 3 | 3 | 1 | 2 | mixed |');
    expect(md).toContain(
      '| TX | sourcedRoster | city-council | 2 | 2 | 2 | 0 | run-or-fix-reader |',
    );
    expect(md).toContain('| IA | cutoffTime | school-board | 1 | 1 | 0 | 1 | build-reader |');
    expect(md).toContain('#### Coverage gaps without automated reader');
    expect(md).not.toMatch(/census:|tx-council|ia-board|https?:/u);
    expect(JSON.stringify(report)).not.toMatch(/census:|tx-council|ia-board|https?:/u);
  });

  it('aggregates s09-local parser/matching failure reasons and s07-results unmapped contest backlogs without PII', () => {
    expect(classifyParserFailureReason('body_member_not_a_member')).toBe('parser-fix');
    expect(classifyParserFailureReason('body_member_unreadable_name')).toBe('parser-fix');
    expect(classifyParserFailureReason('body_pages_unread')).toBe('parser-fix');
    expect(classifyParserFailureReason('body_meeting_no_time')).toBe('parser-fix');
    expect(classifyParserFailureReason('body_meeting_ambiguous')).toBe('parser-fix');
    expect(classifyParserFailureReason('body_bodies_no_offices')).toBe('office-matching');
    expect(classifyParserFailureReason('roster_page_ambiguous')).toBe('office-matching');
    expect(classifyParserFailureReason('sd_district_no_unit')).toBe('unit-matching');
    expect(classifyParserFailureReason('directory_unit_unmatched')).toBe('unit-matching');
    // Informational/non-failure tokens and invalid strings are ignored.
    expect(classifyParserFailureReason('pages_read')).toBeNull();
    expect(classifyParserFailureReason('roster_new')).toBeNull();
    expect(classifyParserFailureReason('https://example.gov')).toBeNull();

    const parsedTx = parseLocalFailureCounts([
      {
        name: 'rosters',
        detail:
          'body_member_not_a_member=42 body_pages_unread=18 body_bodies_no_offices=15 sd_district_no_unit=7 pages_read=200 roster_new=50 body_meeting_no_time=0',
      },
      {
        name: 'local',
        detail: 'clients=10 clients_failed=2 wikidata_no_office=11 stopped=no',
      },
      {
        name: 'member_types',
        detail: 'Council Member; Mayor',
      },
    ]);
    expect(parsedTx).toEqual({
      body_member_not_a_member: 42,
      body_pages_unread: 18,
      body_bodies_no_offices: 15,
      sd_district_no_unit: 7,
      clients_failed: 2,
      wikidata_no_office: 11,
    });

    const parsedNy = parseLocalFailureCounts([
      {
        name: 'rosters',
        detail: 'body_member_not_a_member=60 roster_page_ambiguous=9 sd_district_no_unit=14',
      },
    ]);

    const resultRoutes: ResultRoute[] = [
      {
        state: 'CT',
        source: 'ct-sots-results',
        checked: '2027-05-01T00:00:00Z',
        dates: 2,
        contests: 40,
        mapped: 10,
        unmapped: 30,
        reasons: {
          empty: 2,
          writeInOnly: 3,
          unresolved: 20,
          magnitude: 5,
          turnout: 0,
          sharedKey: 0,
        },
        skipped: 0,
        next: 'inspect-map',
        movement: 'baseline',
      },
      {
        state: 'CT',
        source: 'ct-local-results',
        checked: '2027-05-01T00:00:00Z',
        dates: 1,
        contests: 10,
        mapped: 5,
        unmapped: 5,
        reasons: {
          empty: 0,
          writeInOnly: 0,
          unresolved: 5,
          magnitude: 0,
          turnout: 0,
          sharedKey: 0,
        },
        skipped: 0,
        next: 'inspect-map',
        movement: 'baseline',
      },
      {
        state: 'WA',
        source: 'wa-sos-results',
        checked: '2027-05-01T00:00:00Z',
        dates: 1,
        contests: 25,
        mapped: 25,
        unmapped: 0,
        skipped: 0,
        next: 'monitor',
        movement: 'unchanged-totals',
      },
      {
        state: 'NY',
        source: 'ny-boe-results',
        checked: '2027-05-01T00:00:00Z',
        dates: 1,
        contests: 20,
        mapped: 4,
        unmapped: 16,
        reasons: {
          empty: 10,
          writeInOnly: 6,
          unresolved: 0,
          magnitude: 0,
          turnout: 0,
          sharedKey: 0,
        },
        skipped: 0,
        next: 'check-candidate-evidence',
        movement: 'baseline',
      },
    ];

    const acc = createGapDiagnosticsAccumulator();
    acc.addParserDiagnostics('TX', parsedTx);
    acc.addParserDiagnostics('NY', parsedNy);
    acc.addResultRoutes(resultRoutes);
    const report = acc.finish();

    expect(report.parserFailures.totalCount).toBe(178);
    expect(report.parserFailures.byCategory).toEqual([
      {
        category: 'parser-fix',
        count: 122,
        reasons: 3,
        states: 2,
        topReason: 'body_member_not_a_member',
      },
      {
        category: 'office-matching',
        count: 35,
        reasons: 3,
        states: 2,
        topReason: 'body_bodies_no_offices',
      },
      {
        category: 'unit-matching',
        count: 21,
        reasons: 1,
        states: 2,
        topReason: 'sd_district_no_unit',
      },
    ]);
    expect(report.parserFailures.topReasons.slice(0, 3)).toEqual([
      {
        reason: 'body_member_not_a_member',
        category: 'parser-fix',
        count: 102,
        states: 2,
        topState: 'NY',
        topStateCount: 60,
      },
      {
        reason: 'sd_district_no_unit',
        category: 'unit-matching',
        count: 21,
        states: 2,
        topState: 'NY',
        topStateCount: 14,
      },
      {
        reason: 'body_pages_unread',
        category: 'parser-fix',
        count: 18,
        states: 1,
        topState: 'TX',
        topStateCount: 18,
      },
    ]);

    expect(report.resultsBacklog).toEqual({
      statesWithBacklog: 2,
      totalContests: 95,
      totalMapped: 44,
      totalUnmapped: 51,
      mappedRatio: 0.4632,
      unmappedRatio: 0.5368,
      topStates: [
        {
          state: 'CT',
          sources: 2,
          contests: 50,
          mapped: 15,
          unmapped: 35,
          mappedRatio: 0.3,
          unmappedRatio: 0.7,
          topAction: 'inspect-map',
          topReason: 'unresolved',
        },
        {
          state: 'NY',
          sources: 1,
          contests: 20,
          mapped: 4,
          unmapped: 16,
          mappedRatio: 0.2,
          unmappedRatio: 0.8,
          topAction: 'check-candidate-evidence',
          topReason: 'noChoice',
        },
      ],
    });

    const md = renderGapDiagnosticsMarkdown(report).join('\n');
    expect(md).toContain('#### Parser and matching failure bottlenecks');
    expect(md).toContain('| body_member_not_a_member | parser-fix | 102 | 2 | NY | 60 |');
    expect(md).toContain('| sd_district_no_unit | unit-matching | 21 | 2 | NY | 14 |');
    expect(md).toContain('#### Certified-results unmapped contest backlog');
    expect(md).toContain('| CT | 2 | 50 | 15 | 35 | 30.0% | 70.0% | inspect-map | unresolved |');
    expect(md).toContain(
      '| NY | 1 | 20 | 4 | 16 | 20.0% | 80.0% | check-candidate-evidence | noChoice |',
    );
    // Strict D-116 privacy: no source names, URLs, slugs, or unit keys.
    expect(md).not.toMatch(/ct-sots-results|ny-boe-results|https?:|census:/u);
    expect(JSON.stringify(report)).not.toMatch(/ct-sots-results|ny-boe-results|https?:|census:/u);
  });

  it('separates public-office bottlenecks from party-committee bottlenecks so large party cohorts cannot drown out public offices', () => {
    const nyOffices = new Map<string, Observation>([
      ['ny-council-1', obs('census:360001', 'city-council', bit('nonPlaceholder'))],
      ['ny-council-2', obs('census:360002', 'city-council', bit('nonPlaceholder'))],
    ]);
    for (let i = 0; i < 20; i++) {
      nyOffices.set(
        `ny-party-${String(i)}`,
        obs(`party:NY:${String(i)}`, 'party-precinct-committee', bit('nonPlaceholder')),
      );
    }
    const { plan: nyPlan } = prepare({
      state: 'NY',
      version,
      day,
      offices: nyOffices,
      previous: null,
      receipts: [],
      pending: 0,
      access: [],
    });
    const nyQueue = dispatchFor(nyPlan);
    nyQueue.note(
      { unit: 'census:360001', type: 'city-council', due: null },
      'sourcedRoster',
      'body-page',
      '2027-04-15',
      false,
      true,
      false,
    );
    nyQueue.note(
      { unit: 'census:360002', type: 'city-council', due: null },
      'sourcedRoster',
      'body-page',
      '2027-04-15',
      false,
      true,
      false,
    );
    for (let i = 0; i < 20; i++) {
      nyQueue.note(
        { unit: `party:NY:${String(i)}`, type: 'party-precinct-committee', due: null },
        'sourcedRoster',
        'party-roster',
        '2027-04-10',
        false,
        true,
        false,
      );
    }
    const { dispatch: nyDispatch } = nyQueue.finish(22);

    const report = computeGapDiagnostics([{ dispatch: nyDispatch, plan: nyPlan }]);
    expect(report.topPublicBottlenecks).toEqual([
      expect.objectContaining({
        state: 'NY',
        field: 'sourcedRoster',
        topOfficeType: 'city-council',
        missing: 2,
        deficit: 2,
      }),
    ]);
    expect(report.topPartyBottlenecks).toEqual([
      expect.objectContaining({
        state: 'NY',
        field: 'sourcedRoster',
        topOfficeType: 'party-precinct-committee',
        missing: 20,
        deficit: 19,
      }),
    ]);

    const md = renderGapDiagnosticsMarkdown(report).join('\n');
    expect(md).toContain('#### Automated gap-closure repair queue (public offices)');
    expect(md).toContain('| NY | sourcedRoster | city-council | 2 |');
    expect(md).toContain('#### Automated gap-closure repair queue (party committees)');
    expect(md).toContain('| NY | sourcedRoster | party-precinct-committee | 20 |');
    expect(md).not.toMatch(/census:|party:NY|ny-council|ny-party/u);
  });

  it('tracks CMS family coverage and missing-website vs failed-crawl bottlenecks privacy-safely', () => {
    const acc = createGapDiagnosticsAccumulator();
    acc.addBodyDiscovery('OH', {
      units: [
        { kind: 'school_district', outcome: 'no_site', platform: null, tried: [] },
        { kind: 'school_district', outcome: 'no_site', platform: null, tried: [] },
        {
          kind: 'school_district',
          outcome: 'no_site',
          platform: null,
          tried: [{ result: 'unreachable' }],
        },
        { kind: 'school_district', outcome: 'no_body_pages', platform: 'finalsite', tried: [] },
        { kind: 'school_district', outcome: 'body', platform: 'apptegy', tried: [] },
        { kind: 'special_district', outcome: 'no_body_pages', platform: 'wordpress', tried: [] },
        { kind: 'township', outcome: 'body', platform: 'townweb', tried: [] },
      ],
      bodies: [
        { platform: 'apptegy', pages: [{ role: 'members' }] },
        { platform: 'townweb', pages: [{ role: 'home' }] },
      ],
    });
    acc.addBodyDiscovery('TX', {
      units: [
        { kind: 'school_district', outcome: 'no_body_pages', platform: 'edlio', tried: [] },
        { kind: 'school_district', outcome: 'body', platform: 'blackboard', tried: [] },
        { kind: 'city', outcome: 'body', platform: 'civicplus', tried: [] },
        { kind: 'city', outcome: 'no_body_pages', platform: 'revize', tried: [] },
        { kind: 'county', outcome: 'body', platform: 'granicus', tried: [] },
        { kind: 'special_district', outcome: 'terms_held', platform: null, tried: [] },
      ],
      bodies: [
        { platform: 'blackboard', pages: [{ role: 'home' }] },
        { platform: 'civicplus', pages: [{ role: 'members' }] },
        { platform: 'granicus', pages: [{ role: 'members' }] },
      ],
    });

    const report = acc.finish();
    const cd = report.crawlDiscovery;
    expect(cd.totalUnits).toBe(13);
    expect(cd.missingWebsite).toBe(2);
    expect(cd.failedCrawl).toBe(2);
    expect(cd.noBodyPages).toBe(4);
    expect(cd.bodiesFound).toBe(5);
    expect(cd.bodiesWithMembers).toBe(3);
    expect(cd.bodiesWithoutMembers).toBe(2);
    expect(cd.byCmsPlatform.map((c) => c.platform)).toEqual(
      expect.arrayContaining([
        'finalsite',
        'apptegy',
        'edlio',
        'blackboard',
        'civicplus',
        'revize',
        'granicus',
        'wordpress',
        'townweb',
      ]),
    );
    expect(cd.failedCrawlReasons).toEqual([
      { reason: 'terms_held', count: 1, states: 1, topState: 'TX' },
      { reason: 'unreachable', count: 1, states: 1, topState: 'OH' },
    ]);
    expect(cd.topStates[0]).toMatchObject({
      state: 'OH',
      missingWebsite: 2,
      failedCrawl: 1,
      noBodyPages: 2,
      bodiesWithoutMembers: 1,
    });

    const md = renderGapDiagnosticsMarkdown(report).join('\n');
    expect(md).toContain('#### Website & crawl discovery bottlenecks');
    expect(md).toContain('#### Governing-body CMS family coverage');
    expect(md).toContain('| finalsite |');
    expect(md).toContain('| apptegy |');
    expect(md).toContain('| townweb |');
    expect(md).not.toMatch(/https?:\/\/|census:/u);
  });

  it('aggregates CMS-family parser failure root causes without double-counting or PII and validates the persisted report schema', () => {
    expect(classifyParserFailureReason('body_no_members')).toBe('parser-fix');
    expect(classifyParserFailureReason('meeting_no_time')).toBe('parser-fix');
    expect(classifyParserFailureReason('seat_unknown')).toBe('office-matching');
    expect(classifyParserFailureReason('unit_unmatched')).toBe('unit-matching');

    expect(parseCmsFailureToken('body_cms_civicplus_body_no_members')).toEqual({
      cmsFamily: 'CivicPlus',
      rootCause: 'body_no_members',
      category: 'parser-fix',
    });
    expect(parseCmsFailureToken('cms_revize_meeting_no_time')).toEqual({
      cmsFamily: 'Revize',
      rootCause: 'meeting_no_time',
      category: 'parser-fix',
    });
    expect(parseCmsFailureToken('cms_wordpress_seat_unknown')).toEqual({
      cmsFamily: 'WordPress',
      rootCause: 'seat_unknown',
      category: 'office-matching',
    });
    expect(parseCmsFailureToken('cms_townweb_unit_unmatched')).toEqual({
      cmsFamily: 'TownWeb',
      rootCause: 'unit_unmatched',
      category: 'unit-matching',
    });
    expect(parseCmsFailureToken('cms_unknown_body_no_members')).toBeNull();

    const okChecks = [
      {
        name: 'rosters',
        detail:
          'body_no_members=15 body_cms_civicplus_body_no_members=10 body_cms_revize_meeting_no_time=6 cms_wordpress_seat_unknown=4 cms_townweb_unit_unmatched=3',
      },
    ];
    const moChecks = [
      {
        name: 'rosters',
        detail:
          'body_no_members=8 body_cms_civicplus_body_no_members=8 body_cms_granicus_body_no_members=2 cms_boarddocs_body_no_members=5 cms_simbli_meeting_no_time=3',
      },
    ];

    expect(parseCmsFailureCounts(okChecks)).toEqual([
      { cmsFamily: 'CivicPlus', rootCause: 'body_no_members', count: 10 },
      { cmsFamily: 'Revize', rootCause: 'meeting_no_time', count: 6 },
      { cmsFamily: 'WordPress', rootCause: 'seat_unknown', count: 4 },
      { cmsFamily: 'TownWeb', rootCause: 'unit_unmatched', count: 3 },
    ]);

    const acc = createGapDiagnosticsAccumulator();
    acc.addParserDiagnostics('OK', parseLocalFailureCounts(okChecks));
    acc.addParserDiagnostics('MO', parseLocalFailureCounts(moChecks));
    const report = acc.finish();

    // Global parserFailures counts body_no_members=23 without double-counting cms_* tokens.
    expect(report.parserFailures.totalCount).toBe(23);
    expect(report.cmsFailures.totalCount).toBe(41);
    expect(report.cmsFailures.byCmsFamily[0]).toEqual({
      cmsFamily: 'CivicPlus',
      totalCount: 18,
      states: 2,
      topRootCause: 'body_no_members',
      byRootCause: { body_no_members: 18 },
    });
    expect(report.cmsFailures.topPatterns[0]).toEqual({
      cmsFamily: 'CivicPlus',
      rootCause: 'body_no_members',
      category: 'parser-fix',
      count: 18,
      states: 2,
      topState: 'OK',
      topStateCount: 10,
    });

    const persisted = CmsFailureReportSchema.parse({
      version,
      day,
      summary: report.cmsFailures,
    });
    expect(CMS_FAILURE_REPORT_KEY).toBe('reports/collection/v2/parser-failures.json');
    expect(persisted.summary.byCmsFamily.map((f) => f.cmsFamily)).toEqual([
      'CivicPlus',
      'Revize',
      'BoardDocs',
      'WordPress',
      'Simbli',
      'TownWeb',
      'Granicus',
    ]);

    const md = renderGapDiagnosticsMarkdown(report).join('\n');
    expect(md).toContain('#### Parser failure root causes by CMS family');
    expect(md).toContain('| CivicPlus | 18 | 2 | body_no_members | body_no_members=18 |');
    expect(md).not.toMatch(/https?:|census:/u);
  });

  it('renders two-night directory work orders, silent hosts on cached copies, and single-seat conflict first days', () => {
    const acc = createGapDiagnosticsAccumulator();
    acc.addDirectoryLossWorkOrders([
      {
        directory: 'ar-ade-school-boards',
        state: 'AR',
        consecutive_nights: 2,
        names: 1364,
        unexpected_lost: 200,
        top_losses: [{ reason: 'unit_unmatched', title: 'School Board Member', count: 200 }],
      },
    ]);
    acc.addSilentDirectoryHosts([
      {
        directory: 'oh-ccao',
        state: 'OH',
        host: 'ccao.org',
        last_read_on: '2026-12-12',
        cached_rows: 970,
        age_days: 17,
        days_until_expiry: 4,
        expiring_soon: true,
      },
    ]);
    acc.addSingleSeatConflicts([
      {
        office_key: 'tx-sample-county-sheriff',
        state: 'TX',
        source_lists: ['tx-sheriffs', 'tx-county-clerks'],
        first_days: ['2023-01-01', '2027-01-01'],
        held_count: 2,
      },
    ]);

    const report = acc.finish();
    const md = renderGapDiagnosticsMarkdown(report).join('\n');
    expect(md).toContain('#### Two-night directory loss work orders');
    expect(md).toContain('ar-ade-school-boards');
    expect(md).toContain('#### Silent directory hosts on cached copies');
    expect(md).toContain('ccao.org');
    expect(md).toContain('#### Held single-seat offices with conflicting lists');
    expect(md).toContain('2023-01-01 vs 2027-01-01');
  });

  it('folds shared-cause two-night work orders, immediate safety stops, and daily exception report into gap diagnostics', () => {
    const history = appendNightlyDirectoryHistory(
      { nights: [] },
      buildNightlyDirectoryRecord({
        day: '2026-12-28',
        editionId: '20261228T120000Z-full',
        observations: [
          {
            directory: 'il-county-alpha',
            state: 'IL',
            reader: 'county-civic-reader',
            names: 100,
            placed: 60,
            held: 0,
            waitingForFirstDay: 0,
            expectedLost: 0,
            unexpectedLost: 40,
            losses: [{ reason: 'table_header_changed', title: 'Township Trustee', count: 40 }],
          },
        ],
      }),
    );

    const { report: exceptionReport } = buildDailyExceptionReport({
      day: '2026-12-29',
      baselineEditionId: '20261228T120000Z-full',
      candidateEditionId: '20261229T120000Z-full',
      loadedEditionId: '20261229T120000Z-full',
      history,
      tonightObservations: [
        {
          directory: 'il-county-alpha',
          state: 'IL',
          reader: 'county-civic-reader',
          names: 100,
          placed: 65,
          held: 0,
          waitingForFirstDay: 0,
          expectedLost: 0,
          unexpectedLost: 35,
          losses: [{ reason: 'table_header_changed', title: 'Township Trustee', count: 35 }],
        },
      ],
      safetySignals: [
        {
          signalId: 'sig-pa-declined',
          reader: 'pa-writein-reader',
          directory: 'pa-dauphin',
          state: 'PA',
          reason: 'declined_award_seated',
          affectedSeats: 1,
          detectedOn: '2026-12-29',
          evidenceDigest: '0123456789abcdef0123456789abcdef',
        },
      ],
      replayComparisons: [],
      dueSourcesWithoutComparableRead: [],
      unresolvedTimeSensitiveChecks: [],
      heldDisagreements: [],
      attemptsPendingAcknowledgment: [],
      transitionObservations: [],
      coverageInventory: [],
      candidateEligibleContestsWithCompleteList: 0,
      candidateExplicitEmptyLists: 0,
      ownerDependencies: [],
    });

    const acc = createGapDiagnosticsAccumulator();
    acc.setDailyExceptionReport(exceptionReport);
    const diag = acc.finish();

    expect(diag.directoryWorkOrders).toHaveLength(1);
    expect(diag.immediateSafetyStops).toHaveLength(1);
    expect(diag.dailyExceptionReport?.day).toBe('2026-12-29');

    const md = renderGapDiagnosticsMarkdown(diag).join('\n');
    expect(md).toContain('### Daily exception report (2026-12-29)');
    expect(md).toContain('#### Immediate safety stops (0-night wait)');
    expect(md).toContain('#### Two-night shared-cause directory work orders');
  });
});
