import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { BJurisdictionSchema, BOfficeSchema } from '@citizenrun/shared';
import type {
  BElection,
  BFilingTrack,
  BJurisdiction,
  BOffice,
  BOfficeholder,
  BPerson,
} from '@citizenrun/shared';
import { runShard } from '../crawl/daily.ts';
import { crawlSitesKey } from '../crawl/inventory.ts';
import type { CrawlSite } from '../crawl/inventory.ts';
import { readPageIndex } from './page-index.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { Fetcher } from '../lib/fetch/types.ts';
import { encodeNdjsonGz } from '../lib/ndjson.ts';
import { runStage } from '../lib/runner.ts';
import { makeS06Crawl } from '../stages/s06-crawl.ts';
import { COUNCIL_1_REF } from '../__fixtures__/s05/zz-elections.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { writeStageOutput } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  buildQuarantinedItem,
  readDailyShardQuarantine,
  readStateQuarantine,
  selectUnfinishedScopes,
} from './quarantine.ts';

function jurisdiction(
  key: string,
  name: string,
  website: string,
  population: number,
): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: key,
    kind: 'city',
    name,
    state: 'NJ',
    census_id: null,
    parent_key: 'state:NJ',
    population,
    website,
    timezone: 'America/New_York',
    budget_cents: null,
    budget_year: null,
    census_active: null,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  });
}

function office(slug: string, jurisdictionKey: string, title: string): BOffice {
  return BOfficeSchema.parse({
    source_key: slug,
    slug,
    jurisdiction_key: jurisdictionKey,
    district_key: `fixture:${slug}`,
    office_type_id: 'city-council',
    title,
    placeholder: false,
    seats: 1,
    body_size: null,
    seats_up_next: null,
    vacant_seats_up_next: null,
    term_years: 4,
    term_limit_terms: null,
    partisan: null,
    party_selection: null,
    electorate: null,
    pay_annual_cents: null,
    pay_kind: null,
    pay_amount_cents: null,
    pay_period: null,
    pay_change_note: null,
    pay_max_cents: null,
    pay_max_period: null,
    pay_max_annual_cents: null,
    benefits: null,
    hours_per_week: null,
    full_time: null,
    meeting_times: null,
    fits_day_job: null,
    filing_fee_cents: null,
    signatures_required: null,
    where_to_file: null,
    eligibility: null,
    field_meta: {},
  });
}

async function seedNjStages(bucket: ReturnType<typeof createMemoryBucket>) {
  const jBefore = jurisdiction(
    'census:340001',
    'North Example Borough',
    'https://north-good.example.invalid/',
    30_000,
  );
  const jBroken = jurisdiction(
    'census:340002',
    'Middle Broken Township',
    'https://middle-broken.example.invalid/',
    20_000,
  );
  const jAfter = jurisdiction(
    'census:340003',
    'South Example City',
    'https://south-good.example.invalid/',
    10_000,
  );

  await writeStageOutput(bucket, 's01-base', 'NJ', {
    jurisdictions: [jBefore, jBroken, jAfter],
    districts: [],
    district_fallbacks: [],
    geometry: [],
  });

  const oBefore = office('nj-north-council', 'census:340001', 'Council Member');
  const oBroken = office('nj-middle-council', 'census:340002', 'Council Member');
  const oAfter = office('nj-south-council', 'census:340003', 'Council Member');
  await writeStageOutput(bucket, 's04-expand', 'NJ', {
    offices: [oBefore, oBroken, oAfter],
    office_powers: [],
    elections: [] as BElection[],
    office_refs: [
      {
        ...COUNCIL_1_REF,
        slug: oBefore.slug,
        identity: 'census:340001|city-council|fixture:nj-north-council',
        template_key: null,
        office_type_id: oBefore.office_type_id,
        jurisdiction_key: oBefore.jurisdiction_key,
        jurisdiction_kind: 'city',
        district_key: oBefore.district_key,
        county_geoid: null,
        origin: 's04-expand',
      },
      {
        ...COUNCIL_1_REF,
        slug: oBroken.slug,
        identity: 'census:340002|city-council|fixture:nj-middle-council',
        template_key: null,
        office_type_id: oBroken.office_type_id,
        jurisdiction_key: oBroken.jurisdiction_key,
        jurisdiction_kind: 'city',
        district_key: oBroken.district_key,
        county_geoid: null,
        origin: 's04-expand',
      },
      {
        ...COUNCIL_1_REF,
        slug: oAfter.slug,
        identity: 'census:340003|city-council|fixture:nj-south-council',
        template_key: null,
        office_type_id: oAfter.office_type_id,
        jurisdiction_key: oAfter.jurisdiction_key,
        jurisdiction_kind: 'city',
        district_key: oAfter.district_key,
        county_geoid: null,
        origin: 's04-expand',
      },
    ],
  });
  await writeStageOutput(bucket, 's05-deadlines', 'NJ', {
    filing_tracks: [] as BFilingTrack[],
  });
  await writeStageOutput(bucket, 's09-people', 'NJ', {
    people: [] as BPerson[],
    officeholders: [] as BOfficeholder[],
  });
}

describe('crawl failure quarantine with sanitized fingerprints and neighbor preservation', () => {
  it('sanitizes failure fingerprints and strictly strips personal data and secrets', () => {
    const leakyError = new TypeError(
      'Failed parsing https://secret.example.invalid/?token=abc123 for jane@example.invalid at 123 Main St Bearer xyz987',
    );
    const item = buildQuarantinedItem({
      scopeKind: 'site',
      state: 'NJ',
      authorityKey: 'census:340002',
      itemKey: 'https://middle-broken.example.invalid/?token=secret123',
      failedStep: 'parse',
      lastSuccessfulStep: 'fetch',
      error: leakyError,
      readerVersion: '2026-12-29.1',
      now: new Date('2026-12-29T06:15:00.000Z'),
    });
    const serialized = JSON.stringify(item);
    expect(serialized).not.toContain('jane@example.invalid');
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('token=');
    expect(serialized).not.toContain('Bearer');
    expect(serialized).not.toContain('middle-broken.example.invalid');
    expect(item.error_class).toBe('TypeError');
    expect(item.failed_step).toBe('parse');
    expect(item.last_successful_step).toBe('fetch');
    expect(item.reader_version).toBe('2026-12-29.1');
  });

  it('quarantines a failing NJ authority flanked by good neighbors before and after in the rotating crawl, preserving both neighbors and supporting unfinished-only reruns', async () => {
    const bucket = createMemoryBucket();
    const now = new Date('2026-12-29T06:11:00.000Z');
    await seedNjStages(bucket);

    const visited: string[] = [];
    const htmlPage =
      '<html><head><title>City Council</title></head><body><h1>Mayor and Council</h1><p>Public officials roster and election filing notice.</p></body></html>';
    const htmlBytes = new TextEncoder().encode(htmlPage);
    const htmlSha = createHash('sha256').update(htmlBytes).digest('hex');

    let middleBroken = true;
    const fetcher: Fetcher = {
      async fetch(req) {
        visited.push(req.url);
        if (req.url.includes('middle-broken.example.invalid') && middleBroken) {
          throw new SyntaxError(
            'Malformed page payload containing fixture@example.invalid and Bearer secret-token',
          );
        }
        const cacheKey = bucketKeys.rawCache(htmlSha, 'html');
        await bucket.putBytes(cacheKey, htmlBytes, 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: '"v1"',
          lastModified: null,
          sha256: htmlSha,
          bytes: htmlBytes.byteLength,
          cacheKey,
        };
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };

    const { log, lines } = captureLogger();
    const ctx = fixtureContext({ bucket, fetcher, now, runId: 'nj-rot-1', log });
    const stage = makeS06Crawl({
      budgetMs: 60_000,
      hostsInFlight: 1,
      clock: { now: () => now.getTime() },
      dryRun: false,
      readerVersion: '2026-12-29.1',
      bodies: () => Promise.resolve([]),
    });

    const first = await runStage(stage, ctx, ['NJ'], { dryRun: false });
    expect(first.exitCode).toBe(0);

    // Both good neighbors (before and after) completed and are preserved in the page index!
    const pageIndex = await readPageIndex(bucket, 'NJ');
    const indexedJurisdictions = new Set([...pageIndex.values()].map((r) => r.jurisdiction_key));
    expect(indexedJurisdictions.has('census:340001')).toBe(true);
    expect(indexedJurisdictions.has('census:340003')).toBe(true);
    expect(indexedJurisdictions.has('census:340002')).toBe(false);

    // The failing middle item is quarantined with a sanitized fingerprint & zero PII/secrets.
    const quarantine = await readStateQuarantine(bucket, 'NJ');
    expect(quarantine).not.toBeNull();
    if (quarantine === null) throw new Error('expected quarantine');
    expect(quarantine.items).toHaveLength(1);
    expect(quarantine.items[0]).toMatchObject({
      scope_kind: 'site',
      state: 'NJ',
      authority_key: 'census:340002',
      error_class: 'SyntaxError',
      failed_step: 'discover',
      last_successful_step: 'select',
      reader_version: '2026-12-29.1',
    });
    expect(quarantine.completed_scopes).toEqual(['census:340001', 'census:340003']);
    expect(quarantine.unfinished_scopes).toEqual(['census:340002']);

    const dumped = JSON.stringify(quarantine) + JSON.stringify(lines);
    expect(dumped).not.toContain('fixture@example.invalid');
    expect(dumped).not.toContain('secret-token');

    // Rerunning with unfinishedOnly=true and a bumped readerVersion skips the two good neighbors
    // and retries ONLY the previously failing middle authority.
    visited.length = 0;
    middleBroken = false;
    const retryStage = makeS06Crawl({
      budgetMs: 60_000,
      hostsInFlight: 1,
      clock: { now: () => now.getTime() + 60_000 },
      dryRun: false,
      readerVersion: '2026-12-29.2',
      unfinishedOnly: true,
      bodies: () => Promise.resolve([]),
    });
    const second = await runStage(
      retryStage,
      fixtureContext({
        bucket,
        fetcher,
        now: new Date(now.getTime() + 60_000),
        runId: 'nj-rot-2',
        log,
      }),
      ['NJ'],
      { dryRun: false },
    );
    expect(second.exitCode).toBe(0);
    expect(visited.every((url) => url.includes('middle-broken.example.invalid'))).toBe(true);
    expect(visited.length).toBeGreaterThan(0);

    const afterRetry = await readStateQuarantine(bucket, 'NJ');
    expect(afterRetry?.items).toEqual([]);
    expect(afterRetry?.completed_scopes).toEqual([
      'census:340001',
      'census:340002',
      'census:340003',
    ]);
  });

  it('quarantines a failing item flanked by good neighbors in the NJ-0 daily crawl shard without aborting remaining sites', async () => {
    const bucket = createMemoryBucket();
    const now = new Date('2026-12-29T04:17:00.000Z');
    const listedBy = {
      source: 'fixture-nj-units',
      page: 'https://nj-register.example.invalid/units',
    };
    const sites: CrawlSite[] = [
      {
        site_key: 'nj:unit:before',
        state: 'NJ',
        category: 'unit',
        name: 'Before Example Borough',
        host: 'before-good.example.invalid',
        site: 'https://before-good.example.invalid/',
        population: 50_000,
        listed_by: listedBy,
        also: [],
        pages: [{ url: 'https://before-good.example.invalid/council', page_kind: 'site' }],
      },
      {
        site_key: 'nj:unit:broken',
        state: 'NJ',
        category: 'unit',
        name: 'Broken Example Township',
        host: 'broken-mid.example.invalid',
        site: 'https://broken-mid.example.invalid/',
        population: 30_000,
        listed_by: listedBy,
        also: [],
        pages: [{ url: 'https://broken-mid.example.invalid/council', page_kind: 'site' }],
      },
      {
        site_key: 'nj:unit:after',
        state: 'NJ',
        category: 'unit',
        name: 'After Example City',
        host: 'after-good.example.invalid',
        site: 'https://after-good.example.invalid/',
        population: 10_000,
        listed_by: listedBy,
        also: [],
        pages: [{ url: 'https://after-good.example.invalid/council', page_kind: 'site' }],
      },
    ];
    await bucket.putBytes(crawlSitesKey('NJ'), encodeNdjsonGz(sites), 'application/gzip');

    const bodyBytes = new TextEncoder().encode('<html><body><h1>Council Roster</h1></body></html>');
    const bodySha = createHash('sha256').update(bodyBytes).digest('hex');
    const fetcher: Fetcher = {
      async fetch(req) {
        if (req.url.includes('broken-mid.example.invalid')) {
          throw new RangeError('Corrupt stream for user@example.invalid password=fixture');
        }
        const cacheKey = bucketKeys.rawCache(bodySha, 'html');
        await bucket.putBytes(cacheKey, bodyBytes, 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: '"e1"',
          lastModified: null,
          sha256: bodySha,
          bytes: bodyBytes.byteLength,
          cacheKey,
        };
      },
      download: () => Promise.reject(new Error('unused')),
      async stream(req, consume) {
        if (req.url.includes('broken-mid.example.invalid')) {
          throw new RangeError('Corrupt stream for user@example.invalid password=fixture');
        }
        const status = await consume(Readable.from([Buffer.from(bodyBytes)]), {
          status: 200,
          contentType: 'text/html',
          etag: '"e1"',
          lastModified: null,
          contentRange: null,
          contentLength: bodyBytes.byteLength,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bodyBytes.byteLength,
          aborted: status === 'abort',
        };
      },
    };

    const { log } = captureLogger();
    const ctx = fixtureContext({ bucket, fetcher, now, runId: 'nj-daily-1', log });
    const outcome = await runShard(ctx, 'NJ-0', {
      clock: { now: () => now.getTime() },
      budgetMinutes: 140,
      termsDecisions: new Map([
        ['before-good.example.invalid', 'allow'],
        ['broken-mid.example.invalid', 'allow'],
        ['after-good.example.invalid', 'allow'],
      ]),
      domainsInFlight: 1,
      readerVersion: '2026-12-29.1',
    });

    expect(outcome).not.toBeNull();
    expect(outcome?.report.states['NJ']?.sites_checked).toBe(2);

    const quarantine = await readDailyShardQuarantine(bucket, 'NJ-0');
    expect(quarantine).not.toBeNull();
    if (quarantine === null) throw new Error('expected daily quarantine');
    expect(quarantine.items.length).toBeGreaterThanOrEqual(1);
    expect(quarantine.items[0]?.authority_key).toBe('nj:unit:broken');
    expect(quarantine.completed_scopes).toEqual(['nj:unit:after', 'nj:unit:before']);
    expect(quarantine.unfinished_scopes).toEqual(['nj:unit:broken']);
    expect(JSON.stringify(quarantine)).not.toContain('user@example.invalid');
    expect(JSON.stringify(quarantine)).not.toContain('password=');

    // Unfinished-only scope selection returns only the broken scope when reader bumps.
    const nextScopes = selectUnfinishedScopes(sites, (s) => s.site_key, quarantine, '2026-12-29.2');
    expect(nextScopes.map((s) => s.site_key)).toEqual(['nj:unit:broken']);
  });
});
