import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { DISCOVERED_FORBIDDEN_HOSTS } from '../lib/exa-discovered.ts';
import type { FetchRequest, FetchResult } from '../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  DEFAULT_MAX_DISCOVERED_FINANCE_PORTALS_PER_STATE,
  LocalFinanceLinkOutMetadataSchema,
  buildCuratedFinanceCoverageIndex,
  buildLocalFinanceLinkOutMetadata,
  classifyLocalFinancePortalPlatform,
  extractDiscoveredLocalFinancePortals,
  isDisallowedLocalFinanceHost,
  loadCuratedFinanceCoverageSync,
  loadDiscoveredLocalFinancePortals,
  loadDiscoveredLocalFinancePortalsSync,
  localFinanceLinkOutsForJurisdiction,
  probeDiscoveredLocalFinancePortalsForState,
  selectDiscoveredLocalFinancePortals,
  summarizeDiscoveredLocalFinancePortals,
  type DiscoveredLocalFinancePortal,
} from './discovered-local-portals.ts';

describe('discovered official local campaign finance & ethics portals index', () => {
  it('loads all verified official local finance & ethics portals while excluding forbidden, unofficial, news, and conditioned-vote hosts', async () => {
    const [asyncPortals, syncPortals] = await Promise.all([
      loadDiscoveredLocalFinancePortals(),
      Promise.resolve(loadDiscoveredLocalFinancePortalsSync()),
    ]);

    expect(syncPortals).toEqual(asyncPortals);
    expect(syncPortals.length).toBeGreaterThan(1_450);

    const summary = summarizeDiscoveredLocalFinancePortals(syncPortals);
    expect(summary.totalOfficialLoaded).toBe(syncPortals.length);
    expect(summary.stateCount).toBeGreaterThanOrEqual(48);
    expect(summary.byLane.county_local_finance).toBeGreaterThan(600);
    expect(summary.byLane.city_campaign_money).toBeGreaterThan(300);
    expect(summary.byLane.local_campaign_money).toBeGreaterThan(80);
    expect(summary.byLane.bulk_ethics_finance).toBeGreaterThan(450);

    // Deduplication against data/funding/scopes.yaml and CITY_PORTALS flags curated hosts/URLs.
    expect(summary.deduplicatedCuratedCount).toBeGreaterThan(100);
    expect(summary.netNewPortals).toBeGreaterThan(1_000);
    expect(summary.netNewPortals + summary.deduplicatedCuratedCount).toBe(
      summary.totalOfficialLoaded,
    );

    // Every forbidden host and known non-official journalism/advocacy site stays strictly excluded.
    for (const badHost of [
      ...DISCOVERED_FORBIDDEN_HOSTS,
      'countycommons.us',
      'theculpernetwork.com',
      'vtdigger.org',
      'ballotproject.org',
      'publicrecordnj.com',
      'www.salemreporter.com',
    ]) {
      expect(isDisallowedLocalFinanceHost(badHost), badHost).toBe(true);
      expect(
        syncPortals.some((p) => p.host === badHost || p.host.endsWith(`.${badHost}`)),
        badHost,
      ).toBe(false);
    }
  });

  it('classifies NetFile, SouthTech, Granicus, Socrata, CivicPlus, vendor e-file, and .gov HTML/PDF clerk portals accurately', () => {
    expect(
      classifyLocalFinancePortalPlatform({
        url: 'https://public.netfile.com/pub2/?AID=SFO',
        host: 'public.netfile.com',
        isPdf: false,
      }),
    ).toBe('netfile');
    expect(
      classifyLocalFinancePortalPlatform({
        url: 'https://public.southtechhosting.com/ExampleCity/eDisclosure/',
        host: 'public.southtechhosting.com',
        isPdf: false,
      }),
    ).toBe('southtech');
    expect(
      classifyLocalFinancePortalPlatform({
        url: 'https://example.granicus.com/CampaignFinance',
        host: 'example.granicus.com',
        isPdf: false,
      }),
    ).toBe('granicus');
    expect(
      classifyLocalFinancePortalPlatform({
        url: 'https://data.samplecity.gov/resource/ab12-cd34.json',
        host: 'data.samplecity.gov',
        isPdf: false,
      }),
    ).toBe('socrata');
    expect(
      classifyLocalFinancePortalPlatform({
        url: 'https://www.samplecity.gov/DocumentCenter/View/1234/Campaign-Reports',
        host: 'www.samplecity.gov',
        isPdf: true,
      }),
    ).toBe('civicplus_portal');
    expect(
      classifyLocalFinancePortalPlatform({
        url: 'https://www.voterfocus.com/CampaignFinance/candidate_pr.php',
        host: 'www.voterfocus.com',
        isPdf: false,
      }),
    ).toBe('vendor_efile');
    expect(
      classifyLocalFinancePortalPlatform({
        url: 'https://clerk.oakcounty.gov/campaign-finance',
        host: 'clerk.oakcounty.gov',
        isPdf: false,
      }),
    ).toBe('gov_html');
    expect(
      classifyLocalFinancePortalPlatform({
        url: 'https://clerk.oakcounty.gov/files/2026-finance-summary.pdf',
        host: 'clerk.oakcounty.gov',
        isPdf: true,
      }),
    ).toBe('gov_pdf');
  });

  it('deduplicates against data/funding/scopes.yaml and CITY_PORTALS and filters conditioned-vote districts', () => {
    const curated = loadCuratedFinanceCoverageSync();
    expect(curated.hosts.has('datahub.austintexas.gov')).toBe(true);
    expect(curated.hosts.has('www.dallasopendata.com'.replace(/^www\./u, ''))).toBe(true);
    expect(curated.hosts.has('webapp.iecdb.iowa.gov')).toBe(true);
    expect(curated.statewideLocalStates.has('WA')).toBe(true);

    const syntheticCoverage = buildCuratedFinanceCoverageIndex({
      scopes: [
        {
          scope: 'TX-AUS',
          topic_lines_live: false,
          window_rule: 'two_year_dated',
          topics_matched_on: null,
          official_hosts: ['datahub.austintexas.gov'],
          totals_as_filed: false,
          state_site_url: 'https://datahub.austintexas.gov/campaign-finance',
          itemisation_threshold_cents: 11000,
          itemisation_rule_url: 'https://www.austintexas.gov/department/campaign-finance-reports',
        },
      ],
    });

    const extracted = extractDiscoveredLocalFinancePortals(
      {
        civicLanes: [
          {
            state: 'TX',
            unitKey: 'census:176394',
            name: 'City of Austin',
            bucket: 'city_campaign_money',
            url: 'https://datahub.austintexas.gov/campaign-finance',
            host: 'datahub.austintexas.gov',
            isPdf: false,
          },
          {
            state: 'TX',
            unitKey: 'census:480888',
            name: 'Cedar Creek Irrigation District',
            bucket: 'local_campaign_money',
            url: 'https://cedarirrigation.example.gov/finance',
            host: 'cedarirrigation.example.gov',
            isPdf: false,
          },
          {
            state: 'TX',
            unitKey: 'census:480777',
            name: 'City of Cedarville',
            bucket: 'city_campaign_money',
            url: 'https://public.netfile.com/pub2/?AID=CDV',
            host: 'public.netfile.com',
            isPdf: false,
          },
        ],
        meetingPortals: [],
      },
      { curatedCoverage: syntheticCoverage, excludeCuratedDuplicates: true },
    );

    expect(extracted).toHaveLength(1);
    expect(extracted[0]).toMatchObject({
      state: 'TX',
      unitKey: 'census:480777',
      platform: 'netfile',
      coveredByCurated: null,
    });
  });

  it('rotates bounded probe slices, builds zero-PII link-out metadata, and stops per host on robots/403/429', async () => {
    expect(DEFAULT_MAX_DISCOVERED_FINANCE_PORTALS_PER_STATE).toBe(20);
    const caDay1 = selectDiscoveredLocalFinancePortals({ state: 'CA', today: '2026-12-30' });
    const caDay2 = selectDiscoveredLocalFinancePortals({ state: 'CA', today: '2026-12-31' });
    expect(caDay1).toHaveLength(20);
    expect(caDay2).toHaveLength(20);
    expect(caDay1.map((p) => p.url)).not.toEqual(caDay2.map((p) => p.url));
    expect(caDay1.every((p) => p.coveredByCurated === null)).toBe(true);

    // Structured link-out metadata indexed by canonical unitKey and county geoid.
    const syntheticPortals: DiscoveredLocalFinancePortal[] = [
      {
        state: 'CA',
        lane: 'city_campaign_money',
        platform: 'netfile',
        format: 'html',
        url: 'https://public.netfile.com/pub2/?AID=OAKF',
        host: 'public.netfile.com',
        isPdf: false,
        unitKey: 'census:160999',
        geoid: null,
        name: 'City of Oakridge',
        official: true,
        coveredByCurated: null,
      },
      {
        state: 'CA',
        lane: 'county_local_finance',
        platform: 'gov_html',
        format: 'html',
        url: 'https://clerk.pinecounty.example.gov/campaign-finance',
        host: 'clerk.pinecounty.example.gov',
        isPdf: false,
        unitKey: null,
        geoid: '06999',
        name: 'Pine County',
        official: true,
        coveredByCurated: null,
      },
      {
        state: 'CA',
        lane: 'county_local_finance',
        platform: 'gov_html',
        format: 'html',
        url: 'https://refused.county.example.gov/finance-1',
        host: 'refused.county.example.gov',
        isPdf: false,
        unitKey: null,
        geoid: '06998',
        name: 'Refused County',
        official: true,
        coveredByCurated: null,
      },
      {
        state: 'CA',
        lane: 'county_local_finance',
        platform: 'gov_pdf',
        format: 'pdf',
        url: 'https://refused.county.example.gov/finance-2.pdf',
        host: 'refused.county.example.gov',
        isPdf: true,
        unitKey: null,
        geoid: '06998',
        name: 'Refused County',
        official: true,
        coveredByCurated: null,
      },
    ];

    const allMeta = buildLocalFinanceLinkOutMetadata(syntheticPortals);
    expect(allMeta).toHaveLength(4);
    for (const meta of allMeta) {
      expect(LocalFinanceLinkOutMetadataSchema.safeParse(meta).success).toBe(true);
      expect(looksPersonal(meta.label)).toBe(false);
      expect(looksPersonal(meta.portalUrl)).toBe(false);
    }

    const byUnit = localFinanceLinkOutsForJurisdiction(
      { state: 'CA', unitKey: 'census:160999' },
      syntheticPortals,
    );
    expect(byUnit).toHaveLength(1);
    expect(byUnit[0]).toMatchObject({
      unitKey: 'census:160999',
      platform: 'netfile',
      label: 'City of Oakridge Campaign Finance Portal (NetFile)',
      official: true,
    });

    const byGeoid = localFinanceLinkOutsForJurisdiction(
      { state: 'CA', geoid: '06999' },
      syntheticPortals,
    );
    expect(byGeoid).toHaveLength(1);
    expect(byGeoid[0]?.portalUrl).toBe('https://clerk.pinecounty.example.gov/campaign-finance');

    // Polite probe helper stops per host on robots disallow / 403 / 429.
    const bucket = createMemoryBucket();
    const baseFetcher = fakeFetcher(bucket, {
      'https://public.netfile.com/pub2/?AID=OAKF': { body: '', contentType: 'text/html' },
      'https://clerk.pinecounty.example.gov/campaign-finance': {
        body: '',
        contentType: 'text/html',
      },
    });
    const requested: string[] = [];
    const fetcher = {
      ...baseFetcher,
      async fetch(req: FetchRequest): Promise<FetchResult> {
        requested.push(req.url);
        if (req.url.includes('refused.county.example.gov')) {
          return { kind: 'disallowed', reason: 'blocked_host' };
        }
        return baseFetcher.fetch(req);
      },
    };
    const ctx = fixtureContext({
      fetcher,
      bucket,
      now: new Date('2026-12-30T12:00:00.000Z'),
    });

    const probe = await probeDiscoveredLocalFinancePortalsForState(ctx, 'CA', {
      portals: syntheticPortals,
      maxPortals: 10,
    });
    expect(probe.okCount).toBe(2);
    expect(probe.refusedCount).toBe(1);
    expect(probe.errorCount).toBe(0);
    expect(requested.filter((u) => u.includes('refused.county.example.gov'))).toHaveLength(1);
  });
});
