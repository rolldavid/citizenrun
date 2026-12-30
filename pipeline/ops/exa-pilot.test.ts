import type { ExaClient, ExaSearchRequest, ExaSearchResponse } from '@citizenrun/ai';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import { createPipelineExa } from '../lib/exa.ts';
import type { SourceHostRules } from '../lib/fetch/hosts.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { NO_FETCHER, createRunContext } from '../lib/runner.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  EXA_GAP_CLASSES,
  ExaLeadsFileSchema,
  ExaPilotReportSchema,
  evaluateCandidateUrl,
  gatePilotTargetsByClock,
  parseGapClasses,
  renderExaPilotMarkdown,
  runExaPilot,
} from './exa-pilot.ts';
import type { ExaPilotTarget } from './exa-pilot.ts';

const HOST_RULES: SourceHostRules = {
  forbiddenHosts: ['blocked-gov.example.org'],
  resultsHosts: [],
  keyedApis: [],
};

function makeFakeExaClient(
  responses: Readonly<
    Record<string, readonly { url: string; title: string; publishedDate?: string }[]>
  >,
): ExaClient & { requests: ExaSearchRequest[] } {
  const requests: ExaSearchRequest[] = [];
  return {
    requests,
    search(req) {
      requests.push(req);
      const items = responses[req.query] ?? [];
      const res: ExaSearchResponse = {
        requestId: `req-${String(requests.length)}`,
        results: items.map((item, idx) => ({
          id: `id-${String(idx)}`,
          url: item.url,
          title: item.title,
          publishedDate: item.publishedDate ?? null,
          author: null,
          score: 0.9,
          text: null,
          highlights: [],
        })),
        costMicroUsd: req.type === 'lite' ? 4_000 : 7_000,
        costEstimated: false,
        status: 200,
      };
      return Promise.resolve(res);
    },
    getContents() {
      return Promise.reject(new Error('not used'));
    },
    circuitState() {
      return { open: false, reason: null, consecutiveFailures: 0 };
    },
    resetCircuit() {},
  };
}

function makeFakeFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  pages: Readonly<Record<string, { status: number; contentType: string; body: string }>>,
): Fetcher {
  let seq = 0;
  return {
    ...NO_FETCHER,
    async fetch(req: FetchRequest): Promise<FetchResult> {
      const page = pages[req.url];
      if (page === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      seq += 1;
      const hash = String(seq).padStart(64, '0');
      const ext = page.contentType.includes('pdf') ? 'pdf' : 'html';
      const cacheKey = bucketKeys.rawCache(hash, ext);
      await bucket.putBytes(cacheKey, Buffer.from(page.body, 'utf8'), page.contentType);
      return {
        kind: 'ok',
        status: page.status,
        finalUrl: req.url,
        contentType: page.contentType,
        cacheKey,
        sha256: hash,
        bytes: Buffer.byteLength(page.body, 'utf8'),
        etag: null,
        lastModified: null,
      };
    },
  };
}

function makeEnv() {
  return {
    DATA_BUCKET: 'fixture-bucket',
    DATA_ENDPOINT: 'http://localhost:8333',
    DATA_REGION: 'us-east-1',
    DATA_ACCESS_KEY_ID: 'fixture-access',
    DATA_SECRET_ACCESS_KEY: 'fixture-secret',
    S3_FORCE_PATH_STYLE: true,
    LOG_LEVEL: 'info' as const,
    PIPELINE_RUN_ID: 'run-exa-pilot-1',
    FEC_API_KEY: null,
    PIPELINE_SCRATCH_URL: null,
    ANTHROPIC_API_KEY: null,
    AI_BUDGET_USD: null,
    AI_LABELS_BUDGET_USD: null,
    isCi: false,
    EXA_API_KEY: 'fixture-exa-key-pilot',
    EXA_MAX_REQUESTS_PER_RUN: 50,
    EXA_MAX_DOLLARS_PER_RUN: 0.75,
    EXA_DAILY_BUDGET_USD: 1,
    EXA_MONTHLY_BUDGET_USD: 5,
  };
}

describe('evaluateCandidateUrl', () => {
  it('enforces safeHttpsUrl, suspicious/parked domain guards, forbidden platforms/hosts, and static non-roster checks', () => {
    expect(
      evaluateCandidateUrl('https://www.fixture-city.gov/', 'missing_site', HOST_RULES),
    ).toEqual({
      accepted: true,
      normalizedUrl: 'https://www.fixture-city.gov/',
      crawlable: true,
      portalOnly: false,
    });
    expect(
      evaluateCandidateUrl(
        'https://go.boarddocs.com/nc/fixture/Board.nsf',
        'directory_gis_portal',
        HOST_RULES,
      ),
    ).toEqual({ accepted: false, reason: 'forbidden_platform' });
    expect(
      evaluateCandidateUrl('https://fixturenc.portal.civicclerk.com/', 'missing_site', HOST_RULES),
    ).toEqual({
      accepted: true,
      normalizedUrl: 'https://fixturenc.portal.civicclerk.com/',
      crawlable: true,
      portalOnly: false,
    });
    expect(
      evaluateCandidateUrl(
        'https://fixturenc.portal.civicclerk.com/',
        'directory_gis_portal',
        HOST_RULES,
      ),
    ).toEqual({
      accepted: true,
      normalizedUrl: 'https://fixturenc.portal.civicclerk.com/',
      crawlable: true,
      portalOnly: false,
    });
    expect(
      evaluateCandidateUrl('https://sedoparking.com/fixture', 'missing_site', HOST_RULES),
    ).toEqual({ accepted: false, reason: 'suspicious_domain' });
    expect(
      evaluateCandidateUrl('https://blocked-gov.example.org/council', 'missing_site', HOST_RULES),
    ).toEqual({ accepted: false, reason: 'forbidden_host' });
    expect(
      evaluateCandidateUrl(
        'https://www.fixture-city.gov/news/2026-announcement',
        'missing_site',
        HOST_RULES,
      ),
    ).toEqual({ accepted: false, reason: 'static_non_roster' });
    // Election results / proclamation paths are allowed for canvass_filing and vacancy_writ.
    expect(
      evaluateCandidateUrl(
        'https://www.fixture-county.gov/election-results/2025-canvass.pdf',
        'canvass_filing',
        HOST_RULES,
      ),
    ).toEqual({
      accepted: true,
      normalizedUrl: 'https://www.fixture-county.gov/election-results/2025-canvass.pdf',
      crawlable: true,
      portalOnly: false,
    });
  });
});

describe('runExaPilot', () => {
  it('runs all 5 gap classes, skips pop < 2,500 missing_site targets, verifies live via fetcher, persists report+leads, and never mutates holders', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const now = new Date('2026-12-30T12:00:00.000Z');
    const env = makeEnv();

    const targets: ExaPilotTarget[] = [
      {
        id: 'missing:tiny-township',
        gapClass: 'missing_site',
        state: 'NC',
        label: 'Tiny Rural Township, NC',
        unitKind: 'township',
        population: 850,
        query: 'Tiny Rural Township NC official website',
        searchType: 'lite',
      },
      {
        id: 'missing:fixture-city',
        gapClass: 'missing_site',
        state: 'NC',
        label: 'City of Fixture, NC',
        unitKind: 'city',
        population: 18_500,
        unit: {
          id: 'census:123456',
          name: 'City of Fixture',
          kind: 'city',
          state: 'NC',
          city: 'Fixture',
          zip: '27514',
        },
        query: 'City of Fixture North Carolina official website',
        searchType: 'lite',
      },
      {
        id: 'canvass:NC',
        gapClass: 'canvass_filing',
        state: 'NC',
        label: 'NC municipal canvass',
        query: 'NC municipal certified canvass 2025',
        searchType: 'auto',
      },
      {
        id: 'off-ballot:CA',
        gapClass: 'off_ballot_notice',
        state: 'CA',
        label: 'CA cancellation notice',
        query: 'CA notice of cancellation appointed in lieu of election pdf',
        searchType: 'auto',
      },
      {
        id: 'dir-gis:NC',
        gapClass: 'directory_gis_portal',
        state: 'NC',
        label: 'NC CivicClerk and ArcGIS',
        query: 'NC council FeatureServer civicclerk',
        searchType: 'auto',
      },
      {
        id: 'vacancy:TX',
        gapClass: 'vacancy_writ',
        state: 'TX',
        label: 'TX special election writ',
        query: 'TX governor writ of election special election',
        searchType: 'auto',
      },
    ];

    const client = makeFakeExaClient({
      'City of Fixture North Carolina official website': [
        { url: 'https://www.fixture-nc.gov/', title: 'City of Fixture Official Website' },
        { url: 'https://sedoparking.com/buy-fixture', title: 'Domain for sale' },
      ],
      'NC municipal certified canvass 2025': [
        { url: 'https://elections.fixture-county.gov/2025-canvass.pdf', title: '2025 Canvass PDF' },
      ],
      'CA notice of cancellation appointed in lieu of election pdf': [
        {
          url: 'https://www.fixture-district.ca.gov/cancel-2026.pdf',
          title: 'Notice of Cancellation',
        },
      ],
      'NC council FeatureServer civicclerk': [
        { url: 'https://fixturenc.portal.civicclerk.com/', title: 'Fixture CivicClerk Portal' },
        {
          url: 'https://gis.fixture-county.gov/arcgis/rest/services/Districts/FeatureServer/0',
          title: 'Districts Layer',
        },
        { url: 'https://go.boarddocs.com/nc/fixture/Board.nsf', title: 'BoardDocs' },
      ],
      'TX governor writ of election special election': [
        {
          url: 'https://gov.texas.gov/news/post/special-election-proclamation-2026',
          title: 'Governor Proclamation',
          publishedDate: '2026-12-20',
        },
      ],
    });

    const fetcher = makeFakeFetcher(bucket, {
      'https://www.fixture-nc.gov/': {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<html><head><title>City of Fixture, North Carolina</title></head><body><h1>City of Fixture</h1><p>City Council Meetings &amp; Agendas. Fixture, NC 27514.</p></body></html>',
      },
      'https://elections.fixture-county.gov/2025-canvass.pdf': {
        status: 200,
        contentType: 'application/pdf',
        body: '%PDF-1.4 fixture canvass',
      },
      'https://www.fixture-district.ca.gov/cancel-2026.pdf': {
        status: 200,
        contentType: 'application/pdf',
        body: '%PDF-1.4 fixture cancel',
      },
      'https://fixturenc.portal.civicclerk.com/': {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<html><head><title>Fixture CivicClerk Portal</title></head><body><h1>Fixture City Council Meetings</h1></body></html>',
      },
      'https://gis.fixture-county.gov/arcgis/rest/services/Districts/FeatureServer/0': {
        status: 200,
        contentType: 'application/json',
        body: '{"name":"Council Districts","geometryType":"esriGeometryPolygon"}',
      },
      'https://gov.texas.gov/news/post/special-election-proclamation-2026': {
        status: 200,
        contentType: 'text/html',
        body: '<html><body><h1>Special Election Proclamation</h1></body></html>',
      },
    });

    const ctx = createRunContext({ env, now, bucket, fetcher, log });
    const exa = createPipelineExa({
      bucket,
      env,
      log,
      runId: ctx.runId,
      dryRun: false,
      client,
      now: () => now,
      sleep: () => Promise.resolve(),
    });

    const out = await runExaPilot(ctx, {
      states: ['NC', 'CA', 'TX'],
      gapClasses: 'all',
      verifyLive: true,
      dryRun: false,
      targets,
      exa,
      hostRules: HOST_RULES,
      fetcher,
    });

    // Tiny rural township (<2,500) was skipped -> only 5 Exa queries sent.
    expect(client.requests).toHaveLength(5);
    // vacancy_writ automatically sets startPublishedDate 30 days ago; other classes omit it.
    const vacancyReq = client.requests.find((r) => r.query.includes('writ of election'));
    expect(vacancyReq?.startPublishedDate).toBe('2026-11-30');
    for (const req of client.requests) {
      if (req !== vacancyReq) {
        expect(req.startPublishedDate).toBeUndefined();
      }
    }
    const missingSiteReq = client.requests.find((r) => r.type === 'lite');
    expect(missingSiteReq?.includeDomains).toBeUndefined();

    expect(out.report.total_targets).toBe(5);
    expect(out.report.total_live_requests).toBe(5);
    expect(out.report.spent_micro_usd).toBe(4_000 + 4 * 7_000);
    expect(out.leads).toHaveLength(6);
    expect(out.leads.map((lead) => lead.mutates_holders)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(out.leads.map((lead) => lead.found_via)).toEqual([
      'exa_search',
      'exa_search',
      'exa_search',
      'exa_search',
      'exa_search',
      'exa_search',
    ]);

    const cityLead = out.leads.find((l) => l.gap_class === 'missing_site');
    expect(cityLead?.verification).toBe('identity_confirmed');

    const civicClerkLead = out.leads.find((l) => l.host === 'fixturenc.portal.civicclerk.com');
    expect(civicClerkLead).toMatchObject({
      crawlable: true,
      verification: 'live_verified',
    });

    // Stored report and leads validate cleanly against schemas.
    const storedReport = await bucket.getJson(
      bucketKeys.exaPilotReport(ctx.runId),
      ExaPilotReportSchema,
    );
    expect(storedReport?.total_leads).toBe(6);

    const storedLeads = await bucket.getJson(bucketKeys.exaLeads(ctx.runId), ExaLeadsFileSchema);
    expect(storedLeads?.lead_count).toBe(6);

    expect(out.markdown).toContain('## Exa Discovery Pilot');
    expect(out.markdown).toContain('$0.0320');
    expect(out.markdown).not.toContain('fixture-exa-key-pilot');
  });

  it('supports --dry-run with 0 HTTP calls and writes clean Markdown summary', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const now = new Date('2026-12-30T12:00:00.000Z');
    const env = { ...makeEnv(), EXA_API_KEY: undefined };
    const ctx = createRunContext({ env, now, bucket, fetcher: NO_FETCHER, log });

    const out = await runExaPilot(ctx, {
      states: ['CA'],
      gapClasses: ['off_ballot_notice', 'vacancy_writ'],
      verifyLive: true,
      dryRun: true,
      hostRules: HOST_RULES,
    });

    expect(out.report.dry_run).toBe(true);
    expect(out.report.total_live_requests).toBe(0);
    expect(out.report.total_dry_run_planned).toBe(2);
    expect(out.report.spent_micro_usd).toBe(0);
    expect(out.report.estimated_dry_run_micro_usd).toBe(14_000);
    expect(bucket.keys()).toEqual([]);
    expect(renderExaPilotMarkdown(out.report)).toContain('`dry-run`');
    expect(parseGapClasses('all')).toEqual(EXA_GAP_CLASSES);
    expect(parseGapClasses('missing_site,vacancy_writ')).toEqual(['missing_site', 'vacancy_writ']);
    expect(parseGapClasses('unknown_class')).toBeNull();
  });

  it('seeds default gap-class queries with leading-dot TLDs, 2025 OR 2026, and startPublishedDate only on vacancy_writ', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const now = new Date('2026-12-30T12:00:00.000Z');
    const env = makeEnv();
    const client = makeFakeExaClient({});
    const ctx = createRunContext({ env, now, bucket, fetcher: NO_FETCHER, log });
    const exa = createPipelineExa({
      bucket,
      env,
      log,
      runId: ctx.runId,
      dryRun: false,
      client,
      now: () => now,
      sleep: () => Promise.resolve(),
    });

    await runExaPilot(ctx, {
      states: ['CA'],
      gapClasses: ['canvass_filing', 'off_ballot_notice', 'directory_gis_portal', 'vacancy_writ'],
      verifyLive: false,
      dryRun: false,
      exa,
      hostRules: HOST_RULES,
    });

    expect(client.requests).toHaveLength(5);
    const byKind = Object.fromEntries(
      client.requests.map((r) => [
        r.includeDomains?.includes('portal.civicclerk.com')
          ? 'civicclerk'
          : r.includeDomains?.includes('arcgis.com')
            ? 'arcgis'
            : r.startPublishedDate !== undefined
              ? 'vacancy'
              : r.query.includes('cancellation')
                ? 'off_ballot'
                : 'canvass',
        r,
      ]),
    );
    expect(byKind['canvass']?.includeDomains).toEqual(['.gov', '.us']);
    expect(byKind['canvass']?.query).toContain('2025 OR 2026');
    expect(byKind['canvass']?.startPublishedDate).toBeUndefined();
    expect(byKind['off_ballot']?.includeDomains).toEqual(['.gov', '.us']);
    expect(byKind['off_ballot']?.query).toContain('2025 OR 2026');
    expect(byKind['off_ballot']?.startPublishedDate).toBeUndefined();
    expect(byKind['arcgis']?.includeDomains).toEqual(['.gov', '.us', 'arcgis.com']);
    expect(byKind['arcgis']?.startPublishedDate).toBeUndefined();
    expect(byKind['civicclerk']?.includeDomains).toEqual(['portal.civicclerk.com']);
    expect(byKind['civicclerk']?.startPublishedDate).toBeUndefined();
    expect(byKind['vacancy']?.includeDomains).toEqual(['.gov', '.us']);
    expect(byKind['vacancy']?.startPublishedDate).toBe('2026-11-30');
  });

  it('enforces evaluateExaSeatClock free-first gating and stamps clock_reason on emitted leads', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const now = new Date('2026-12-30T12:00:00.000Z');
    const env = makeEnv();

    const targets: ExaPilotTarget[] = [
      {
        id: 'free-already-updated',
        gapClass: 'off_ballot_notice',
        state: 'CA',
        label: 'CA already covered by free source',
        query: 'CA already covered query',
        searchType: 'auto',
        clock: {
          lane: 'off_ballot_cancel',
          today: '2026-09-01',
          state: 'CA',
          filingClose: '2026-08-07',
          electionDay: '2026-11-03',
          unopposedOrLowCandidates: true,
          hasCancellationRecord: false,
          freeAlreadyUpdated: true,
        },
      },
      {
        id: 'outside-window',
        gapClass: 'canvass_filing',
        state: 'NC',
        label: 'NC outside post-certification window',
        query: 'NC outside window query',
        searchType: 'auto',
        clock: {
          lane: 'post_certification',
          today: '2026-11-22',
          certificationDeadline: '2026-11-20',
          hasCertifiedResult: false,
        },
      },
      {
        id: 'in-window-cancel',
        gapClass: 'off_ballot_notice',
        state: 'CA',
        label: 'CA unopposed in-window cancellation check',
        query: 'CA cancellation in-window query',
        searchType: 'auto',
        clock: {
          lane: 'off_ballot_cancel',
          today: '2026-09-01',
          state: 'CA',
          filingClose: '2026-08-07',
          electionDay: '2026-11-03',
          unopposedOrLowCandidates: true,
          hasCancellationRecord: false,
        },
      },
    ];

    const gated = gatePilotTargetsByClock(targets);
    expect(gated.accepted).toHaveLength(1);
    expect(gated.skipped).toEqual([
      {
        targetId: 'free-already-updated',
        clockReason: 'off_ballot_cancel:skip:free_already_updated',
      },
      {
        targetId: 'outside-window',
        clockReason: 'post_certification:skip:outside_window',
      },
    ]);

    const client = makeFakeExaClient({
      'CA cancellation in-window query': [
        { url: 'https://www.fixture-county.ca.gov/cancel-2026.pdf', title: 'Cancellation Notice' },
      ],
    });
    const ctx = createRunContext({ env, now, bucket, fetcher: NO_FETCHER, log });
    const exa = createPipelineExa({
      bucket,
      env,
      log,
      runId: ctx.runId,
      dryRun: false,
      client,
      now: () => now,
      sleep: () => Promise.resolve(),
    });

    const out = await runExaPilot(ctx, {
      states: ['CA', 'NC'],
      gapClasses: ['off_ballot_notice', 'canvass_filing'],
      verifyLive: false,
      dryRun: false,
      targets,
      exa,
      hostRules: HOST_RULES,
    });

    expect(client.requests).toHaveLength(1);
    expect(out.report.total_targets).toBe(1);
    expect(out.report.clock_skipped).toBe(2);
    expect(out.leads).toHaveLength(1);
    expect(out.leads[0]?.clock_reason).toBe('off_ballot_cancel:class_a_unopposed');
  });

  it('rejects soft-200 bot-challenge HTML during live verification and marks the host bot-blocked', async () => {
    const bucket = createMemoryBucket();
    const { log } = captureLogger();
    const now = new Date('2026-12-30T12:00:00.000Z');
    const env = makeEnv();

    const fetcher = makeFakeFetcher(bucket, {
      'https://waf-county.nc.gov/elections/results': {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<html><head><title>Just a moment...</title></head><body>Verify you are human</body></html>',
      },
      'https://waf-county.nc.gov/elections/other': {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<html><body>Clean page on already-blocked host</body></html>',
      },
    });

    const client = makeFakeExaClient({
      'NC soft200 test': [
        { url: 'https://waf-county.nc.gov/elections/results', title: 'Results' },
        { url: 'https://waf-county.nc.gov/elections/other', title: 'Other' },
      ],
    });
    const ctx = createRunContext({ env, now, bucket, fetcher, log });
    const exa = createPipelineExa({
      bucket,
      env,
      log,
      runId: ctx.runId,
      dryRun: false,
      client,
      now: () => now,
      sleep: () => Promise.resolve(),
    });

    const out = await runExaPilot(ctx, {
      states: ['NC'],
      gapClasses: ['canvass_filing'],
      verifyLive: true,
      dryRun: false,
      targets: [
        {
          id: 'soft-200-target',
          gapClass: 'canvass_filing',
          state: 'NC',
          label: 'NC soft-200 WAF check',
          query: 'NC soft200 test',
          searchType: 'auto',
        },
      ],
      exa,
      hostRules: HOST_RULES,
    });

    expect(out.leads).toHaveLength(0);
    expect(exa.isBotBlockedHost('waf-county.nc.gov')).toBe(true);
    expect(out.report.by_class[0]?.verification_rejected).toBe(2);
  });
});
