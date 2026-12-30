import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../../lib/bucket.ts';
import {
  SITE_HEALTH_LATEST_SNAPSHOT_KEY,
  collectRepoSiteHealthTargets,
  runSiteHealthCli,
  siteHealthReportKey,
} from './site-health-cli.ts';
import {
  alternateWwwHost,
  deriveNsProvider,
  formatSiteHealthSummary,
  runSiteHealthCheck,
  shouldSuppressSiteLink,
  type DnsAddressAnswer,
  type DnsNsAnswer,
  type SiteHealthResolver,
  type SiteHealthTarget,
} from './site-health.ts';

type FakeZone = {
  readonly primary: Readonly<Record<string, DnsAddressAnswer>>;
  readonly secondary: Readonly<Record<string, DnsAddressAnswer>>;
  readonly ns?: Readonly<Record<string, DnsNsAnswer>>;
};

function makeResolvers(zone: FakeZone): {
  readonly primary: SiteHealthResolver;
  readonly secondary: SiteHealthResolver;
  readonly queriedHosts: string[];
  readonly nsQueries: string[];
} {
  const queriedHosts: string[] = [];
  const nsQueries: string[] = [];
  const primary: SiteHealthResolver = {
    name: 'primary-test',
    resolveAddresses(host: string): Promise<DnsAddressAnswer> {
      queriedHosts.push(host);
      return Promise.resolve(zone.primary[host] ?? { status: 'nxdomain', ips: [], cnames: [] });
    },
    resolveNs(host: string): Promise<DnsNsAnswer> {
      nsQueries.push(host);
      return Promise.resolve(zone.ns?.[host] ?? { status: 'nodata', nameservers: [] });
    },
  };
  const secondary: SiteHealthResolver = {
    name: 'secondary-test',
    resolveAddresses(host: string): Promise<DnsAddressAnswer> {
      return Promise.resolve(zone.secondary[host] ?? { status: 'nxdomain', ips: [], cnames: [] });
    },
    resolveNs(host: string): Promise<DnsNsAnswer> {
      return Promise.resolve(zone.ns?.[host] ?? { status: 'nodata', nameservers: [] });
    },
  };
  return { primary, secondary, queriedHosts, nsQueries };
}

describe('nightly DNS site-health monitor', () => {
  it('marks a host dead only after two consecutive silent nights across two resolvers and handles .gov NODATA cleanly', async () => {
    const targets: readonly SiteHealthTarget[] = [
      { host: 'silent-town.example.gov', unitKeys: ['census:900001'] },
      { host: 'alive-city.example.gov', unitKeys: ['census:900002'] },
    ];
    const zone: FakeZone = {
      primary: {
        // Free .gov host returns NODATA rather than NXDOMAIN.
        'silent-town.example.gov': { status: 'nodata', ips: [], cnames: [] },
        'www.silent-town.example.gov': { status: 'nodata', ips: [], cnames: [] },
        'alive-city.example.gov': { status: 'ok', ips: ['198.51.100.10'], cnames: [] },
      },
      secondary: {
        'silent-town.example.gov': { status: 'nodata', ips: [], cnames: [] },
        'www.silent-town.example.gov': { status: 'nodata', ips: [], cnames: [] },
        'alive-city.example.gov': { status: 'ok', ips: ['198.51.100.10'], cnames: [] },
      },
      ns: {
        'alive-city.example.gov': {
          status: 'ok',
          nameservers: ['ns1.cloudflare.com', 'ns2.cloudflare.com'],
        },
      },
    };

    const night1Resolvers = makeResolvers(zone);
    const sleeps: number[] = [];
    const night1 = await runSiteHealthCheck({
      targets,
      yesterday: null,
      now: new Date('2026-12-28T04:27:00Z'),
      primaryResolver: night1Resolvers.primary,
      secondaryResolver: night1Resolvers.secondary,
      hostsPerSecond: 4,
      includeNs: true,
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
    });

    // Alternate www. is checked ONLY for the silent host, never for the healthy host.
    expect(night1Resolvers.queriedHosts).toEqual([
      'alive-city.example.gov',
      'silent-town.example.gov',
      'www.silent-town.example.gov',
    ]);
    expect(sleeps).toEqual([250]);

    // First silent night: monitored, not yet dead or suppressed.
    expect(night1.counts).toEqual({
      total: 2,
      healthy: 1,
      silentOnce: 1,
      dead: 0,
      sold: 0,
      changed: 0,
      repaired: 0,
    });
    expect(shouldSuppressSiteLink('https://silent-town.example.gov/', night1.snapshot)).toBe(false);
    expect(night1.addressSearchQueue).toEqual([]);

    // Second consecutive silent night across both resolvers -> dead, suppressed, queued for address search.
    const night2Resolvers = makeResolvers(zone);
    const night2 = await runSiteHealthCheck({
      targets,
      yesterday: night1.snapshot,
      now: new Date('2026-12-29T04:27:00Z'),
      primaryResolver: night2Resolvers.primary,
      secondaryResolver: night2Resolvers.secondary,
      includeNs: false,
      sleep: () => Promise.resolve(),
    });

    expect(night2.counts).toEqual({
      total: 2,
      healthy: 1,
      silentOnce: 0,
      dead: 1,
      sold: 0,
      changed: 0,
      repaired: 0,
    });
    expect(night2.deadHosts).toEqual(['silent-town.example.gov']);
    expect(night2.addressSearchQueue).toEqual([
      { host: 'silent-town.example.gov', unitKeys: ['census:900001'] },
    ]);
    expect(shouldSuppressSiteLink('https://silent-town.example.gov/council', night2.snapshot)).toBe(
      true,
    );
    expect(shouldSuppressSiteLink('https://alive-city.example.gov/', night2.snapshot)).toBe(false);
    expect(formatSiteHealthSummary(night2)).toContain('dead=1 sold=0 changed=0 repaired=0');
  });

  it('detects sold domains immediately via classifyParkedIp and seller nameservers and drops the link', async () => {
    const targets: readonly SiteHealthTarget[] = [
      { host: 'parked-ip-town.example.org', unitKeys: ['census:900010'] },
      { host: 'seller-ns-district.example.org', unitKeys: ['census:900011'] },
    ];
    const resolvers = makeResolvers({
      primary: {
        // 3.33.130.190 is a verified GoDaddy sale-page IP in domain-guard.ts.
        'parked-ip-town.example.org': { status: 'ok', ips: ['3.33.130.190'], cnames: [] },
        'seller-ns-district.example.org': { status: 'ok', ips: ['198.51.100.44'], cnames: [] },
      },
      secondary: {
        'parked-ip-town.example.org': { status: 'ok', ips: ['3.33.130.190'], cnames: [] },
        'seller-ns-district.example.org': { status: 'ok', ips: ['198.51.100.44'], cnames: [] },
      },
      ns: {
        'parked-ip-town.example.org': { status: 'ok', nameservers: ['ns1.example-dns.net'] },
        'seller-ns-district.example.org': {
          status: 'ok',
          nameservers: ['ns1.parkingcrew.net', 'ns2.parkingcrew.net'],
        },
      },
    });

    const report = await runSiteHealthCheck({
      targets,
      yesterday: null,
      now: new Date('2026-12-29T04:27:00Z'),
      primaryResolver: resolvers.primary,
      secondaryResolver: resolvers.secondary,
      includeNs: true,
      sleep: () => Promise.resolve(),
    });

    expect(report.counts.sold).toBe(2);
    expect(report.soldHosts).toEqual([
      'parked-ip-town.example.org',
      'seller-ns-district.example.org',
    ]);
    for (const entry of report.snapshot.entries) {
      expect(entry.suppressLink).toBe(true);
      expect(entry.stopReadingNames).toBe(true);
      expect(entry.action).toBe('drop_link_and_stop_reading');
    }
    expect(report.snapshot.entries[0]?.sellerReason).toContain('parked_ip:GoDaddy sale page');
    expect(report.snapshot.entries[1]?.sellerReason).toBe('seller_ns:parkingcrew.net');
    expect(shouldSuppressSiteLink('parked-ip-town.example.org', report.snapshot)).toBe(true);
  });

  it('flags NS provider moves as changed for single-page verification and marks recovered hosts repaired', async () => {
    const targets: readonly SiteHealthTarget[] = [
      { host: 'moved-village.example.gov', unitKeys: ['census:900020'] },
      { host: 'recovered-town.example.gov', unitKeys: ['census:900021'] },
    ];

    const day1 = await runSiteHealthCheck({
      targets,
      yesterday: {
        version: 1,
        runDate: '2026-12-21',
        generatedAt: '2026-12-21T04:27:00.000Z',
        entries: [
          {
            host: 'moved-village.example.gov',
            unitKeys: ['census:900020'],
            status: 'healthy',
            action: 'none',
            suppressLink: false,
            stopReadingNames: false,
            dnsStatusPrimary: 'ok',
            dnsStatusSecondary: 'ok',
            checkedAlternate: false,
            alternateHost: null,
            ips: ['198.51.100.20'],
            cnames: [],
            nameservers: ['ns1.domaincontrol.com', 'ns2.domaincontrol.com'],
            nsProvider: 'godaddy',
            sellerReason: null,
            silentNights: 0,
            checkedAt: '2026-12-21T04:27:00.000Z',
            nsCheckedAt: '2026-12-21T04:27:00.000Z',
          },
          {
            host: 'recovered-town.example.gov',
            unitKeys: ['census:900021'],
            status: 'dead',
            action: 'queue_address_search',
            suppressLink: true,
            stopReadingNames: true,
            dnsStatusPrimary: 'nxdomain',
            dnsStatusSecondary: 'nxdomain',
            checkedAlternate: true,
            alternateHost: 'www.recovered-town.example.gov',
            ips: [],
            cnames: [],
            nameservers: [],
            nsProvider: null,
            sellerReason: null,
            silentNights: 2,
            checkedAt: '2026-12-21T04:27:00.000Z',
            nsCheckedAt: '2026-12-21T04:27:00.000Z',
          },
        ],
      },
      now: new Date('2026-12-28T04:27:00Z'),
      ...(() => {
        const r = makeResolvers({
          primary: {
            'moved-village.example.gov': { status: 'ok', ips: ['203.0.113.55'], cnames: [] },
            'recovered-town.example.gov': { status: 'ok', ips: ['203.0.113.99'], cnames: [] },
          },
          secondary: {
            'moved-village.example.gov': { status: 'ok', ips: ['203.0.113.55'], cnames: [] },
            'recovered-town.example.gov': { status: 'ok', ips: ['203.0.113.99'], cnames: [] },
          },
          ns: {
            'moved-village.example.gov': {
              status: 'ok',
              nameservers: ['ns-101.awsdns-12.com', 'ns-202.awsdns-34.org'],
            },
            'recovered-town.example.gov': {
              status: 'ok',
              nameservers: ['ns1.cloudflare.com'],
            },
          },
        });
        return { primaryResolver: r.primary, secondaryResolver: r.secondary };
      })(),
      sleep: () => Promise.resolve(),
    });

    expect(day1.counts).toEqual({
      total: 2,
      healthy: 0,
      silentOnce: 0,
      dead: 0,
      sold: 0,
      changed: 1,
      repaired: 1,
    });
    expect(day1.changedHosts).toEqual(['moved-village.example.gov']);
    expect(day1.verifyPageQueue).toEqual([
      {
        host: 'moved-village.example.gov',
        unitKeys: ['census:900020'],
        previousNsProvider: 'godaddy',
        currentNsProvider: 'awsdns',
      },
    ]);
    expect(day1.repairedHosts).toEqual(['recovered-town.example.gov']);
    expect(shouldSuppressSiteLink('moved-village.example.gov', day1.snapshot)).toBe(false);
    expect(shouldSuppressSiteLink('recovered-town.example.gov', day1.snapshot)).toBe(false);
  });

  it('recovers via alternate www. host when apex is silent and normalizes NS provider fingerprints', async () => {
    expect(alternateWwwHost('city.example.gov')).toBe('www.city.example.gov');
    expect(alternateWwwHost('www.city.example.gov')).toBe('city.example.gov');
    expect(deriveNsProvider(['ns-12.awsdns-01.com.', 'ns-99.awsdns-55.co.uk.'])).toBe('awsdns');

    const resolvers = makeResolvers({
      primary: {
        'apex-silent.example.gov': { status: 'nodata', ips: [], cnames: [] },
        'www.apex-silent.example.gov': { status: 'ok', ips: ['198.51.100.77'], cnames: [] },
      },
      secondary: {
        'apex-silent.example.gov': { status: 'nodata', ips: [], cnames: [] },
        'www.apex-silent.example.gov': { status: 'ok', ips: ['198.51.100.77'], cnames: [] },
      },
    });
    const report = await runSiteHealthCheck({
      targets: [{ host: 'apex-silent.example.gov', unitKeys: ['census:900030'] }],
      yesterday: null,
      now: new Date('2026-12-29T04:27:00Z'),
      primaryResolver: resolvers.primary,
      secondaryResolver: resolvers.secondary,
      includeNs: false,
      sleep: () => Promise.resolve(),
    });

    expect(report.counts.healthy).toBe(1);
    expect(report.counts.dead).toBe(0);
    expect(report.snapshot.entries[0]?.checkedAlternate).toBe(true);
    expect(report.snapshot.entries[0]?.alternateHost).toBe('www.apex-silent.example.gov');
  });

  it('collects real hosts from repository registers and persists consecutive snapshots via CLI bucket mode', async () => {
    const repoTargets = await collectRepoSiteHealthTargets();
    expect(repoTargets.length).toBeGreaterThan(1000);
    expect(repoTargets.every((t) => t.host.includes('.') && t.unitKeys.length > 0)).toBe(true);

    const store = new Map<string, Uint8Array>();
    const fakeBucket = {
      getBytes: (key: string) => Promise.resolve(store.get(key) ?? null),
      putBytes: (key: string, body: Uint8Array) => {
        store.set(key, body);
        return Promise.resolve();
      },
    } as unknown as DataBucket;

    const resolvers = makeResolvers({
      primary: {
        'silent-town.example.gov': { status: 'nxdomain', ips: [], cnames: [] },
        'www.silent-town.example.gov': { status: 'nxdomain', ips: [], cnames: [] },
      },
      secondary: {
        'silent-town.example.gov': { status: 'nxdomain', ips: [], cnames: [] },
        'www.silent-town.example.gov': { status: 'nxdomain', ips: [], cnames: [] },
      },
    });
    const outputLines: string[] = [];

    const code1 = await runSiteHealthCli(['--from-repo', '--bucket', '--rate', '10'], {
      now: () => new Date('2026-12-28T04:27:00Z'),
      collectRepoTargets: () =>
        Promise.resolve([{ host: 'silent-town.example.gov', unitKeys: ['source:test-1'] }]),
      makeBucket: () => fakeBucket,
      primaryResolver: resolvers.primary,
      secondaryResolver: resolvers.secondary,
      sleep: () => Promise.resolve(),
      writeStdout: (line) => outputLines.push(line),
    });
    expect(code1).toBe(0);
    expect(store.has(SITE_HEALTH_LATEST_SNAPSHOT_KEY)).toBe(true);
    expect(store.has(siteHealthReportKey('2026-12-28'))).toBe(true);
    expect(outputLines[0]).toContain('silent_once=1');

    const code2 = await runSiteHealthCli(['--from-repo', '--bucket', '--rate', '10'], {
      now: () => new Date('2026-12-29T04:27:00Z'),
      collectRepoTargets: () =>
        Promise.resolve([{ host: 'silent-town.example.gov', unitKeys: ['source:test-1'] }]),
      makeBucket: () => fakeBucket,
      primaryResolver: resolvers.primary,
      secondaryResolver: resolvers.secondary,
      sleep: () => Promise.resolve(),
      writeStdout: (line) => outputLines.push(line),
    });
    expect(code2).toBe(0);
    expect(store.has(siteHealthReportKey('2026-12-29'))).toBe(true);
    expect(outputLines[1]).toContain('dead=1');
  });
});
