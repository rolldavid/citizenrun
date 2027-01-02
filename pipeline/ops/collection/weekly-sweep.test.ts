import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  CountyDocSnapshotStoreSchema,
  WEEKLY_SWEEP_SHARD_COUNT,
  WeeklySweepCountyDocsReportSchema,
  WeeklySweepDiscoveredReportSchema,
  buildWeeklySweepCountyDocsReport,
  buildWeeklySweepDiscoveredReport,
  checkTwinBodyPageMatch,
  diffSweepSnapshot,
  evaluateSweepSiteCheck,
  extractSanitizedSweepLinks,
  formatDeadAddressesReport,
  heldDiscoverySweepTargets,
  loadCountyDocSnapshotsFromBucket,
  parseKnownSweepAddressesCsv,
  parseNewSweepAddressesCsv,
  persistWeeklySweepCountyDocsReport,
  persistWeeklySweepDiscoveredReport,
  runWeeklySweepVacancyRss,
  selectWeeklySweepShard,
  shardIndexForAddress,
  summarizeDeadAddressesByState,
  type SweepChangeEvent,
  type WeeklySweepTarget,
} from './weekly-sweep.ts';

describe('weekly known-address sweep engine', () => {
  it('blocks twin-body cross-contamination (village vs township, city vs township, township vs village) and cross-state matches', () => {
    // Village page attempting to name a Township office -> rejected
    const villageForTownship = checkTwinBodyPageMatch({
      url: 'https://villageofmaple.example.invalid/government/village-council',
      html: '<html><head><title>Village of Maple, Michigan — Village Council</title></head><body><h1>Village Council</h1><p>123 Main St, Maple, MI 48801</p></body></html>',
      expectedKind: 'township',
      expectedPlaceName: 'Maple Township',
      expectedState: 'MI',
    });
    expect(villageForTownship.ok).toBe(false);
    expect(villageForTownship.reason).toBe('twin_body_kind_mismatch');

    // City page attempting to name a Township office -> rejected
    const cityForTownship = checkTwinBodyPageMatch({
      url: 'https://cityofcedar.example.invalid/city-council',
      html: '<html><head><title>City of Cedar — City Council</title></head><body><h1>City of Cedar, Michigan</h1><p>Mayor and City Council</p></body></html>',
      expectedKind: 'township',
      expectedPlaceName: 'Cedar Township',
      expectedState: 'MI',
    });
    expect(cityForTownship.ok).toBe(false);
    expect(cityForTownship.reason).toBe('twin_body_kind_mismatch');

    // Township page attempting to name a Village office -> rejected
    const townshipForVillage = checkTwinBodyPageMatch({
      url: 'https://eagletownship.example.invalid/township-board',
      html: '<html><head><title>Eagle Township Board of Trustees</title></head><body><h1>Eagle Township, Michigan</h1></body></html>',
      expectedKind: 'village',
      expectedPlaceName: 'Village of Eagle',
      expectedState: 'MI',
    });
    expect(townshipForVillage.ok).toBe(false);
    expect(townshipForVillage.reason).toBe('twin_body_kind_mismatch');

    // Wrong state (same place name in Ohio, not Michigan) -> rejected
    const wrongState = checkTwinBodyPageMatch({
      url: 'https://eagletownship.example.invalid/board',
      html: '<html><head><title>Eagle Township Board</title></head><body><h1>Eagle Township, Ohio</h1><p>123 Main St, Eagle, OH 45101</p></body></html>',
      expectedKind: 'township',
      expectedPlaceName: 'Eagle Township',
      expectedState: 'MI',
    });
    expect(wrongState.ok).toBe(false);
    expect(wrongState.reason).toBe('missing_state_name');

    // Exact matching kind + place name + state -> accepted
    const exact = checkTwinBodyPageMatch({
      url: 'https://eagletownship.example.invalid/township-board',
      html: '<html><head><title>Eagle Township Board of Trustees</title></head><body><h1>Eagle Township, Michigan</h1><p>123 Main St, Eagle, MI 48822</p></body></html>',
      expectedKind: 'township',
      expectedPlaceName: 'Eagle Township',
      expectedState: 'MI',
    });
    expect(exact.ok).toBe(true);
    expect(exact.reason).toBe('matched');
  });

  it('enforces site-check gate before any new address can populate seats (blocking casino/parked pages)', () => {
    const casino = evaluateSweepSiteCheck({
      url: 'https://old-town-site.example.invalid/',
      status: 200,
      html: '<html><head><title>Online Casino Bonus New Member</title></head><body><h1>Slot Gacor Live Casino</h1></body></html>',
      expectedKind: 'city',
      expectedPlaceName: 'Sample City',
      expectedState: 'MI',
    });
    expect(casino.passed).toBe(false);
    expect(casino.canPopulateSeats).toBe(false);
    expect(casino.failureReason).toBe('suspicious_page');

    const parked = evaluateSweepSiteCheck({
      url: 'https://buy-expired.example.invalid/',
      status: 200,
      html: '<html><head><title>This domain name is for sale</title></head><body><p>Buy this domain at HugeDomains.com</p></body></html>',
      expectedKind: 'city',
      expectedPlaceName: 'Sample City',
      expectedState: 'MI',
    });
    expect(parked.passed).toBe(false);
    expect(parked.failureReason).toBe('suspicious_page');

    const valid = evaluateSweepSiteCheck({
      url: 'https://cityofsample.example.invalid/city-council',
      status: 200,
      html: '<html><head><title>City of Sample — City Council</title></head><body><h1>City of Sample, Michigan</h1><p>Official City Council roster. 123 Main St, Sample, MI 48801</p></body></html>',
      expectedKind: 'city',
      expectedPlaceName: 'City of Sample',
      expectedState: 'MI',
    });
    expect(valid.passed).toBe(true);
    expect(valid.canPopulateSeats).toBe(true);
  });

  it('partitions targets across 7 nightly shards (1/7th per night), prioritizing Turn 1 and deferring early-Jan turnover states', () => {
    const targets: WeeklySweepTarget[] = [
      ...Array.from({ length: 28 }, (_, i): WeeklySweepTarget => ({
        url: `https://town-${String(i + 1)}.example.invalid/board`,
        addressClass: 'own',
        turn: i % 2 === 0 ? 1 : 2,
        unitKey: `census:${String(100100 + i)}`,
        state: 'MI',
        openSeats: 5,
        hostInCode: i % 2 !== 0,
        requiresSiteCheck: i % 2 === 0,
      })),
      // Static law page -> excluded
      {
        url: 'https://town-static.example.invalid/ordinances/charter',
        addressClass: 'own',
        turn: 1,
        unitKey: 'census:100999',
        state: 'MI',
        openSeats: 5,
        hostInCode: false,
        requiresSiteCheck: true,
      },
      // Texas board on Dec 29 -> deferred for early-January turnover
      {
        url: 'https://tx-mud.example.invalid/directors',
        addressClass: 'own',
        turn: 1,
        unitKey: 'census:200999',
        state: 'TX',
        openSeats: 5,
        hostInCode: false,
        requiresSiteCheck: true,
      },
    ];

    const seenAcrossWeek = new Set<string>();
    for (let shard = 0; shard < WEEKLY_SWEEP_SHARD_COUNT; shard += 1) {
      const plan = selectWeeklySweepShard({ day: '2026-12-29', shard, targets });
      expect(plan.excludedStatic).toBe(1);
      expect(plan.deferredTurnover).toBe(1);
      for (const item of plan.selected) {
        expect(shardIndexForAddress(item.url)).toBe(shard);
        expect(seenAcrossWeek.has(item.url)).toBe(false);
        seenAcrossWeek.add(item.url);
      }
    }
    expect(seenAcrossWeek.size).toBe(28);
  });

  it('emits change events on text differences and summarizes dead addresses by state', () => {
    const first = diffSweepSnapshot({
      url: 'https://town-a.example.invalid/council',
      state: 'MI',
      unitKey: 'census:100001',
      checkedAt: '2026-12-29T04:00:00Z',
      previousHash: null,
      html: '<html><body><h1>Council</h1><p>Jordan Alvarez, Morgan Reid</p></body></html>',
    });
    expect(first.outcome).toBe('first_seen');
    expect(first.currentHash).not.toBeNull();

    const same = diffSweepSnapshot({
      url: 'https://town-a.example.invalid/council',
      state: 'MI',
      unitKey: 'census:100001',
      checkedAt: '2027-01-05T04:00:00Z',
      previousHash: first.currentHash,
      html: '<html><body><h1>Council</h1><p>Jordan Alvarez, Morgan Reid</p><div>Last Updated: Jan 5, 2027</div></body></html>',
    });
    expect(same.outcome).toBe('unchanged');

    const changed = diffSweepSnapshot({
      url: 'https://town-a.example.invalid/council',
      state: 'MI',
      unitKey: 'census:100001',
      checkedAt: '2027-01-12T04:00:00Z',
      previousHash: first.currentHash,
      html: '<html><body><h1>Council</h1><p>Jordan Alvarez, Avery Brooks</p></body></html>',
    });
    expect(changed.outcome).toBe('changed');

    const deadEvents: SweepChangeEvent[] = [
      {
        url: 'https://dead-1.example.invalid/',
        state: 'OH',
        unitKey: 'census:300001',
        checkedAt: '2026-12-29T04:00:00Z',
        day: '2026-12-29',
        outcome: 'dead',
        previousHash: null,
        currentHash: null,
        deadReason: 'http_404',
        detail: 'HTTP 404',
      },
      {
        url: 'https://dead-2.example.invalid/',
        state: 'OH',
        unitKey: 'census:300002',
        checkedAt: '2026-12-29T04:00:00Z',
        day: '2026-12-29',
        outcome: 'dead',
        previousHash: null,
        currentHash: null,
        deadReason: 'dns_failed',
        detail: 'NXDOMAIN',
      },
      diffSweepSnapshot({
        url: 'https://casino.example.invalid/',
        state: 'MI',
        unitKey: 'census:100002',
        checkedAt: '2026-12-29T04:00:00Z',
        previousHash: null,
        html: '',
        siteCheckPassed: false,
        siteCheckReason: 'suspicious_page',
      }),
    ];

    const summary = summarizeDeadAddressesByState(deadEvents);
    expect(summary.map((s) => [s.state, s.deadCount])).toEqual([
      ['OH', 2],
      ['MI', 1],
    ]);
    expect(formatDeadAddressesReport(summary)).toEqual([
      'OH: 2 dead (http_404=1, dns_failed=1)',
      'MI: 1 dead (hijacked_or_parked=1)',
    ]);
  });

  it('parses known and newly discovered weekly sweep CSV formats safely', () => {
    const knownCsv = [
      'turn,address,class,unit_key,state,open_seats,host_in_code',
      '1,https://sample-town.example.invalid/,own,census:100101,MI,5,no',
      '2,https://sample-city.example.invalid/council,own,census:100102,OH,3,host',
    ].join('\n');
    const known = parseKnownSweepAddressesCsv(knownCsv);
    expect(known).toHaveLength(2);
    expect(known[0]).toMatchObject({ turn: 1, state: 'MI', openSeats: 5, requiresSiteCheck: true });
    expect(known[1]).toMatchObject({
      turn: 2,
      state: 'OH',
      hostInCode: true,
      requiresSiteCheck: false,
    });

    const newCsv = [
      'turn,address,kind,unit_key,state,tried_29_december',
      '1,https://new-town.example.invalid/city-council,roster page of one body,,CA,not opened',
      '2,https://new-village.example.invalid/meetings,board or meeting page,,MI,not opened',
      '3,https://new-district.example.invalid/,home page,,OR,not opened',
    ].join('\n');
    const discovered = parseNewSweepAddressesCsv(newCsv);
    expect(discovered).toHaveLength(3);
    expect(discovered.every((d) => d.requiresSiteCheck && d.addressClass === 'new_discovery')).toBe(
      true,
    );
    expect(discovered.map((d) => d.turn)).toEqual([1, 2, 3]);
  });

  it('extracts sanitized zero-PII PDF and roster links from swept pages', () => {
    const html = `
      <html><body>
        <a href="/DocumentCenter/View/42/2026-Elected-Officials-Directory.pdf#page=1">2026 Elected Officials Directory</a>
        <a href="/government/city-council-roster">City Council Roster</a>
        <a href="https://sampletown.civicweb.net/Portal/MeetingTypeList.aspx">Council Agendas &amp; Minutes</a>
        <a href="mailto:clerk@sampletown.gov">clerk@sampletown.gov</a>
        <a href="tel:555-010-9999">Call Clerk</a>
        <a href="https://www.facebook.com/sampletown">Facebook</a>
        <a href="https://commercial-ads.example.com/promo.pdf">Promo PDF</a>
      </body></html>`;

    const links = extractSanitizedSweepLinks(html, 'https://sampletown.gov/government');
    expect(links).toEqual([
      {
        url: 'https://sampletown.gov/DocumentCenter/View/42/2026-Elected-Officials-Directory.pdf',
        label: '2026 Elected Officials Directory',
        kind: 'pdf',
      },
      {
        url: 'https://sampletown.gov/government/city-council-roster',
        label: 'City Council Roster',
        kind: 'roster_page',
      },
      {
        url: 'https://sampletown.civicweb.net/Portal/MeetingTypeList.aspx',
        label: 'Council Agendas & Minutes',
        kind: 'meeting_page',
      },
    ]);
  });

  it('persists discovered and county-docs weekly-sweep summaries to bucket and falls back cleanly without bucket creds', async () => {
    const bucket = createMemoryBucket();
    const discoveredReport = buildWeeklySweepDiscoveredReport({
      day: '2026-12-29',
      shard: 2,
      shardCount: WEEKLY_SWEEP_SHARD_COUNT,
      checkedAt: '2026-12-29T06:30:00.000Z',
      jobs: 1,
      scopeLinks: 1,
      needsStateId: 0,
      splitMultiState: 0,
      excluded: 0,
      fetchesExecuted: 1,
      skippedRefusedHosts: 0,
      receipts: [
        {
          normalizedFetchUrl: 'https://sampletown.gov/council',
          host: 'sampletown.gov',
          checkedAt: '2026-12-29T06:30:00.000Z',
          status: 200,
          contentSha256: 'a'.repeat(64),
          fetched: true,
          retries: 0,
          skippedReason: null,
          scopeCount: 1,
          checkCount: 1,
        },
      ],
      outcomes: [
        {
          normalizedFetchUrl: 'https://sampletown.gov/council',
          scopeId: 'discovered:0',
          state: 'MI',
          unitKey: 'census:260001',
          officeFamily: 'municipal_board',
          checkId: 'discovered:0:roster',
          field: 'officeholders',
          status: 'verified_match',
          matched: true,
          detail: 'verified',
        },
      ],
      discoveredLinks: [
        {
          sourceUrl: 'https://sampletown.gov/council',
          linkUrl: 'https://sampletown.gov/files/2026-roster.pdf',
          label: '2026 Council Roster PDF',
          kind: 'pdf',
          state: 'MI',
          unitKey: 'census:260001',
        },
      ],
    });

    // Bucket persistence mode writes dated shard report and latest.json.
    const savedDiscovered = await persistWeeklySweepDiscoveredReport({
      bucket,
      report: discoveredReport,
    });
    expect(savedDiscovered.persisted).toBe(true);
    expect(savedDiscovered.reportKey).toBe(
      'reports/weekly-sweep/discovered/2026-12-29-shard-2.json',
    );
    const storedDiscovered = await bucket.getJson(
      bucketKeys.weeklySweepLatest('discovered'),
      WeeklySweepDiscoveredReportSchema,
    );
    expect(storedDiscovered?.counts.discoveredLinks).toBe(1);
    expect(storedDiscovered?.discoveredLinks[0]?.linkUrl).toBe(
      'https://sampletown.gov/files/2026-roster.pdf',
    );

    // No-bucket fallback emits structured JSON without throwing.
    const fallbackLines: string[] = [];
    const noBucketDiscovered = await persistWeeklySweepDiscoveredReport({
      bucket: null,
      report: discoveredReport,
      logJson: (line) => fallbackLines.push(line),
    });
    expect(noBucketDiscovered.persisted).toBe(false);
    expect(fallbackLines).toHaveLength(1);
    expect(JSON.parse(fallbackLines[0] ?? '{}')).toMatchObject({
      event: 'weekly_sweep.summary',
      mode: 'discovered',
      day: '2026-12-29',
      shard: 2,
    });

    // County-docs persistence writes report, latest, and snapshot index, and reloads snapshots.
    const countyOutcomes = [
      {
        site: {
          state: 'OH',
          county: 'Sample County',
          geoid: '39001',
          host: 'samplecounty.oh.gov',
          seedUrls: ['https://samplecounty.oh.gov/DocumentCenter'],
        },
        status: 'ok' as const,
        snapshot: {
          state: 'OH',
          county: 'Sample County',
          host: 'samplecounty.oh.gov',
          walkedOn: '2026-12-29',
          pageHash: 'b'.repeat(64),
          files: [
            {
              url: 'https://samplecounty.oh.gov/DocumentCenter/View/10/2026-Officials.pdf',
              label: '2026 Elected Officials Directory',
              normalizedName: '2026 elected officials directory',
              platform: 'civicplus_document_center' as const,
              category: 'roster_directory' as const,
              isUnofficial: false,
              yearHint: 2026,
            },
          ],
        },
        diff: {
          host: 'samplecounty.oh.gov',
          changed: true,
          newFiles: [
            {
              url: 'https://samplecounty.oh.gov/DocumentCenter/View/10/2026-Officials.pdf',
              label: '2026 Elected Officials Directory',
              normalizedName: '2026 elected officials directory',
              platform: 'civicplus_document_center' as const,
              category: 'roster_directory' as const,
              isUnofficial: false,
              yearHint: 2026,
            },
          ],
          removedUrls: [],
        },
        excludedAppointed: 1,
        excludedBallotArticle: 0,
      },
    ];
    const countyReport = buildWeeklySweepCountyDocsReport({
      day: '2026-12-29',
      shard: 2,
      shardCount: WEEKLY_SWEEP_SHARD_COUNT,
      checkedAt: '2026-12-29T06:35:00.000Z',
      heldSites: 10,
      dueSites: 5,
      shardSites: 1,
      outcomes: countyOutcomes,
    });
    const savedCounty = await persistWeeklySweepCountyDocsReport({
      bucket,
      report: countyReport,
      outcomes: countyOutcomes,
    });
    expect(savedCounty.persisted).toBe(true);
    expect(savedCounty.totalSnapshots).toBe(1);

    const storedCountyReport = await bucket.getJson(
      bucketKeys.weeklySweepLatest('county-docs'),
      WeeklySweepCountyDocsReportSchema,
    );
    expect(storedCountyReport?.counts.filesFound).toBe(1);

    const storedSnapStore = await bucket.getJson(
      bucketKeys.weeklySweepCountySnapshots(),
      CountyDocSnapshotStoreSchema,
    );
    expect(Object.keys(storedSnapStore?.snapshots ?? {})).toEqual(['samplecounty.oh.gov']);

    const reloaded = await loadCountyDocSnapshotsFromBucket(bucket);
    expect(reloaded.get('samplecounty.oh.gov')?.walkedOn).toBe('2026-12-29');

    // Graceful no-bucket fallback for county-docs.
    const countyFallback: string[] = [];
    const noBucketCounty = await persistWeeklySweepCountyDocsReport({
      bucket: null,
      report: countyReport,
      outcomes: countyOutcomes,
      logJson: (line) => countyFallback.push(line),
    });
    expect(noBucketCounty.persisted).toBe(false);
    expect(countyFallback).toHaveLength(1);
    expect(JSON.parse(countyFallback[0] ?? '{}')).toMatchObject({
      event: 'weekly_sweep.summary',
      mode: 'county-docs',
      counts: { filesFound: 1 },
    });
  });

  it('includes vacancy RSS feeds in heldDiscoverySweepTargets when includeRssFeeds is enabled and runs runWeeklySweepVacancyRss cleanly', async () => {
    const withoutRss = heldDiscoverySweepTargets({ state: 'CA' });
    const withRss = heldDiscoverySweepTargets({ state: 'CA', includeRssFeeds: true });
    expect(withRss.length).toBeGreaterThan(withoutRss.length);

    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>Sample CA Local News</title>
<item>
  <title>Sample City Council member resigns from California seat</title>
  <link>https://sample-news.example.invalid/council-resignation</link>
  <description>The councilmember submitted a resignation letter in California.</description>
  <pubDate>Tue, 29 Dec 2026 12:00:00 GMT</pubDate>
</item>
</channel></rss>`;

    let fetchedCount = 0;
    const outcome = await runWeeklySweepVacancyRss({
      state: 'CA',
      fetchFn: (url) => {
        fetchedCount += 1;
        if (fetchedCount === 1) {
          return Promise.resolve({
            status: 200,
            contentType: 'application/rss+xml',
            body: sampleXml,
            finalUrl: url,
          });
        }
        return Promise.resolve({ status: 404, body: '', finalUrl: url });
      },
    });
    expect(outcome.totalNewspapers).toBeGreaterThan(0);
    expect(outcome.report.hostsAttempted).toBeGreaterThan(0);
    expect(outcome.report.hostsSucceeded).toBe(1);
    expect(outcome.report.triggers.length).toBeGreaterThanOrEqual(1);
    expect(outcome.report.triggers[0]?.changesHolderDirectly).toBe(false);
  });
});
