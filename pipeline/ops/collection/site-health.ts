// Nightly DNS site-health monitor for listed government and district hosts.
//
// Queries DNS at a gentle rate limit without making HTTP page requests:
// - Checks the alternate `www.` / apex hostname only when the primary host is silent.
// - Distinguishes `.gov` NODATA responses cleanly from NXDOMAIN while treating both as silent
//   when confirmed across two independent resolvers.
// - Queries NS records weekly (or on demand) to detect domain-seller transfers and provider moves.
// - Compares today's observation against yesterday's snapshot to classify each host:
//   1. `dead`: silent across two resolvers on two consecutive nights -> suppress link on screen
//      and queue associated units for address search.
//   2. `sold`: resolved IP matches `classifyParkedIp` or NS/CNAME matches a domain seller ->
//      immediately drop link from screen and stop reading names from that host.
//   3. `changed`: authoritative NS moved to a different hosting provider -> flag for single-page
//      verification of body name and place while preserving existing page checks.
//   4. `repaired`: previously `dead` or `sold` host now resolves cleanly to non-seller DNS.
import { Resolver } from 'node:dns/promises';
import {
  classifyParkedIp,
  classifySellerNameserver,
  classifySuspiciousDomain,
} from '../../crawlers/domain-guard.ts';

export type DnsRecordStatus = 'ok' | 'nxdomain' | 'nodata' | 'error';

export type SiteHealthStatus = 'healthy' | 'silent_once' | 'dead' | 'sold' | 'changed' | 'repaired';

export type SiteHealthAction =
  | 'none'
  | 'monitor_second_night'
  | 'queue_address_search'
  | 'drop_link_and_stop_reading'
  | 'verify_single_page'
  | 'restore_link';

export type SiteHealthTarget = {
  readonly host: string;
  readonly unitKeys: readonly string[];
};

export type DnsAddressAnswer = {
  readonly status: DnsRecordStatus;
  readonly ips: readonly string[];
  readonly cnames: readonly string[];
};

export type DnsNsAnswer = {
  readonly status: DnsRecordStatus;
  readonly nameservers: readonly string[];
};

export type SiteHealthResolver = {
  readonly name: string;
  resolveAddresses(host: string): Promise<DnsAddressAnswer>;
  resolveNs?(host: string): Promise<DnsNsAnswer>;
};

export type SiteHealthHostSnapshot = {
  readonly host: string;
  readonly unitKeys: readonly string[];
  readonly status: SiteHealthStatus;
  readonly action: SiteHealthAction;
  readonly suppressLink: boolean;
  readonly stopReadingNames: boolean;
  readonly dnsStatusPrimary: DnsRecordStatus;
  readonly dnsStatusSecondary: DnsRecordStatus;
  readonly checkedAlternate: boolean;
  readonly alternateHost: string | null;
  readonly ips: readonly string[];
  readonly cnames: readonly string[];
  readonly nameservers: readonly string[];
  readonly nsProvider: string | null;
  readonly sellerReason: string | null;
  readonly silentNights: number;
  readonly checkedAt: string;
  readonly nsCheckedAt: string | null;
};

export type SiteHealthSnapshot = {
  readonly version: 1;
  readonly runDate: string;
  readonly generatedAt: string;
  readonly entries: readonly SiteHealthHostSnapshot[];
};

export type SiteHealthCounts = {
  readonly total: number;
  readonly healthy: number;
  readonly silentOnce: number;
  readonly dead: number;
  readonly sold: number;
  readonly changed: number;
  readonly repaired: number;
};

export type SiteHealthReport = {
  readonly snapshot: SiteHealthSnapshot;
  readonly counts: SiteHealthCounts;
  readonly deadHosts: readonly string[];
  readonly soldHosts: readonly string[];
  readonly changedHosts: readonly string[];
  readonly repairedHosts: readonly string[];
  readonly suppressedHosts: readonly string[];
  readonly addressSearchQueue: readonly {
    readonly host: string;
    readonly unitKeys: readonly string[];
  }[];
  readonly verifyPageQueue: readonly {
    readonly host: string;
    readonly unitKeys: readonly string[];
    readonly previousNsProvider: string | null;
    readonly currentNsProvider: string | null;
  }[];
};

export type RunSiteHealthOptions = {
  readonly targets: readonly SiteHealthTarget[];
  readonly yesterday: SiteHealthSnapshot | null;
  readonly now: Date;
  readonly primaryResolver: SiteHealthResolver;
  readonly secondaryResolver: SiteHealthResolver;
  /** Maximum hosts queried per second; defaults to 4 (gentle rate limit). */
  readonly hostsPerSecond?: number | undefined;
  /** Force weekly NS lookup regardless of weekday/interval. */
  readonly includeNs?: boolean | undefined;
  /** Days between NS lookups; defaults to 7 (weekly). */
  readonly nsIntervalDays?: number | undefined;
  readonly sleep?: ((ms: number) => Promise<void>) | undefined;
};

const DEFAULT_HOSTS_PER_SECOND = 4;
const DEFAULT_NS_INTERVAL_DAYS = 7;
const MS_PER_DAY = 86_400_000;

/** Normalizes a host or URL into a lower-case bare hostname without trailing dot or port. */
export function normalizeHealthHost(hostOrUrl: string): string {
  const trimmed = hostOrUrl.trim().toLowerCase();
  if (trimmed === '') return '';
  if (trimmed.includes('://')) {
    try {
      return new URL(trimmed).hostname.toLowerCase().replace(/\.+$/u, '');
    } catch {
      return '';
    }
  }
  return (trimmed.split(/[/?#]/u, 1)[0] ?? '').replace(/:\d+$/u, '').replace(/\.+$/u, '');
}

/** Returns the alternate `www.` or apex hostname for a host (null when not applicable). */
export function alternateWwwHost(host: string): string | null {
  const clean = normalizeHealthHost(host);
  if (clean === '' || !clean.includes('.')) return null;
  if (clean.startsWith('www.')) {
    const bare = clean.slice(4);
    return bare.includes('.') ? bare : null;
  }
  return `www.${clean}`;
}

/**
 * Extracts the apex/registrable domain used for NS queries so `www.city.gov` queries NS on
 * `city.gov` rather than failing on the `www.` subdomain.
 */
export function nsQueryDomain(host: string): string {
  const clean = normalizeHealthHost(host);
  if (clean.startsWith('www.')) {
    const bare = clean.slice(4);
    if (bare.includes('.')) return bare;
  }
  return clean;
}

/**
 * Extracts a canonical DNS provider fingerprint from a sorted list of authoritative nameservers
 * (using the registrable two-label suffix of each NS host, e.g. `cloudflare.com`, `awsdns-12.org`
 * -> `awsdns`). Returns null when no nameservers were observed.
 */
export function deriveNsProvider(nameservers: readonly string[]): string | null {
  const roots = new Set<string>();
  for (const raw of nameservers) {
    const clean = raw.trim().toLowerCase().replace(/\.+$/u, '');
    if (clean === '') continue;
    if (/(?:^|\.)awsdns-\d+\.(?:com|net|org|co\.uk)$/u.test(clean)) {
      roots.add('awsdns');
      continue;
    }
    const labels = clean.split('.').filter((l) => l !== '');
    if (labels.length < 2) {
      roots.add(clean);
      continue;
    }
    const base = `${labels.at(-2) ?? ''}.${labels.at(-1) ?? ''}`;
    if (/^domaincontrol\.com$/u.test(base)) {
      roots.add('godaddy');
    } else if (/^ns\d*\.cloudflare\.com$/u.test(clean) || base === 'cloudflare.com') {
      roots.add('cloudflare.com');
    } else {
      roots.add(base);
    }
  }
  if (roots.size === 0) return null;
  return [...roots].sort().join(',');
}

/**
 * Classifies whether a DNS lookup answer represents silence (`nxdomain` or `nodata` with no IPs
 * and no CNAMEs). Unclaimed `.gov` domains answer `NODATA` rather than `NXDOMAIN`, so both are
 * treated cleanly as silent without treating `.gov` `NODATA` as a resolver transport error.
 */
export function isSilentDnsAnswer(answer: DnsAddressAnswer): boolean {
  if (answer.ips.length > 0 || answer.cnames.length > 0) return false;
  return answer.status === 'nxdomain' || answer.status === 'nodata';
}

function detectSellerSignal(input: {
  readonly ips: readonly string[];
  readonly cnames: readonly string[];
  readonly nameservers: readonly string[];
}): string | null {
  for (const ip of input.ips) {
    const parked = classifyParkedIp(ip);
    if (parked !== null) {
      return `parked_ip:${parked}`;
    }
  }
  for (const ns of input.nameservers) {
    const sellerNs = classifySellerNameserver(ns);
    if (sellerNs !== null) {
      return `seller_ns:${sellerNs}`;
    }
  }
  for (const cname of input.cnames) {
    const sellerCname = classifySellerNameserver(cname);
    if (sellerCname !== null) {
      return `seller_cname:${sellerCname}`;
    }
    const suspicious = classifySuspiciousDomain(cname);
    if (suspicious?.reason === 'parked_domain') {
      return `parked_cname:${suspicious.detail}`;
    }
  }
  return null;
}

function shouldCheckNs(
  previous: SiteHealthHostSnapshot | undefined,
  now: Date,
  forceIncludeNs: boolean | undefined,
  intervalDays: number,
): boolean {
  if (forceIncludeNs === true) return true;
  if (forceIncludeNs === false) return false;
  // Default weekly NS cadence: run on Sunday UTC or when >= intervalDays have elapsed since last NS check.
  if (previous?.nsCheckedAt == null) return true;
  const prevMs = Date.parse(previous.nsCheckedAt);
  if (Number.isNaN(prevMs)) return true;
  if (now.getTime() - prevMs >= intervalDays * MS_PER_DAY) return true;
  return (
    now.getUTCDay() === 0 && previous.nsCheckedAt.slice(0, 10) !== now.toISOString().slice(0, 10)
  );
}

function dedupeSorted(values: readonly string[]): string[] {
  return [
    ...new Set(
      values.map((v) => v.trim().toLowerCase().replace(/\.+$/u, '')).filter((v) => v !== ''),
    ),
  ].sort();
}

function dedupeIps(values: readonly string[]): string[] {
  return [...new Set(values.map((v) => v.trim()).filter((v) => v !== ''))].sort();
}

async function queryResolverPair(
  host: string,
  primary: SiteHealthResolver,
  secondary: SiteHealthResolver,
): Promise<{
  readonly primary: DnsAddressAnswer;
  readonly secondary: DnsAddressAnswer;
  readonly ips: readonly string[];
  readonly cnames: readonly string[];
  readonly silentBoth: boolean;
}> {
  const [pAns, sAns] = await Promise.all([
    primary.resolveAddresses(host),
    secondary.resolveAddresses(host),
  ]);
  const ips = dedupeIps([...pAns.ips, ...sAns.ips]);
  const cnames = dedupeSorted([...pAns.cnames, ...sAns.cnames]);
  const silentBoth = isSilentDnsAnswer(pAns) && isSilentDnsAnswer(sAns);
  return { primary: pAns, secondary: sAns, ips, cnames, silentBoth };
}

/**
 * Evaluates a single host's DNS observations against yesterday's snapshot without network I/O.
 */
export function evaluateSiteHealthTransition(input: {
  readonly host: string;
  readonly unitKeys: readonly string[];
  readonly primaryStatus: DnsRecordStatus;
  readonly secondaryStatus: DnsRecordStatus;
  readonly silentBothResolvers: boolean;
  readonly checkedAlternate: boolean;
  readonly alternateHost: string | null;
  readonly ips: readonly string[];
  readonly cnames: readonly string[];
  readonly nameservers: readonly string[];
  readonly checkedNsThisRun: boolean;
  readonly yesterday: SiteHealthHostSnapshot | undefined;
  readonly checkedAt: string;
}): SiteHealthHostSnapshot {
  const prev = input.yesterday;
  const effectiveNs = input.checkedNsThisRun
    ? dedupeSorted(input.nameservers)
    : (prev?.nameservers ?? []);
  const nsCheckedAt = input.checkedNsThisRun ? input.checkedAt : (prev?.nsCheckedAt ?? null);
  const currentNsProvider = deriveNsProvider(effectiveNs);
  const previousNsProvider = prev?.nsProvider ?? null;

  const sellerReason = detectSellerSignal({
    ips: input.ips,
    cnames: input.cnames,
    nameservers: effectiveNs,
  });

  if (sellerReason !== null) {
    return {
      host: input.host,
      unitKeys: [...input.unitKeys],
      status: 'sold',
      action: 'drop_link_and_stop_reading',
      suppressLink: true,
      stopReadingNames: true,
      dnsStatusPrimary: input.primaryStatus,
      dnsStatusSecondary: input.secondaryStatus,
      checkedAlternate: input.checkedAlternate,
      alternateHost: input.alternateHost,
      ips: [...input.ips],
      cnames: [...input.cnames],
      nameservers: effectiveNs,
      nsProvider: currentNsProvider,
      sellerReason,
      silentNights: 0,
      checkedAt: input.checkedAt,
      nsCheckedAt,
    };
  }

  if (input.silentBothResolvers) {
    const prevSilent = prev?.silentNights ?? 0;
    const silentNights = prevSilent + 1;
    const isDead = silentNights >= 2;
    return {
      host: input.host,
      unitKeys: [...input.unitKeys],
      status: isDead ? 'dead' : 'silent_once',
      action: isDead ? 'queue_address_search' : 'monitor_second_night',
      suppressLink: isDead,
      stopReadingNames: isDead,
      dnsStatusPrimary: input.primaryStatus,
      dnsStatusSecondary: input.secondaryStatus,
      checkedAlternate: input.checkedAlternate,
      alternateHost: input.alternateHost,
      ips: [],
      cnames: [],
      nameservers: effectiveNs,
      nsProvider: currentNsProvider,
      sellerReason: null,
      silentNights,
      checkedAt: input.checkedAt,
      nsCheckedAt,
    };
  }

  const hadHealthyAnswer = input.ips.length > 0 || input.cnames.length > 0;
  if (hadHealthyAnswer && (prev?.status === 'dead' || prev?.status === 'sold')) {
    return {
      host: input.host,
      unitKeys: [...input.unitKeys],
      status: 'repaired',
      action: 'restore_link',
      suppressLink: false,
      stopReadingNames: false,
      dnsStatusPrimary: input.primaryStatus,
      dnsStatusSecondary: input.secondaryStatus,
      checkedAlternate: input.checkedAlternate,
      alternateHost: input.alternateHost,
      ips: [...input.ips],
      cnames: [...input.cnames],
      nameservers: effectiveNs,
      nsProvider: currentNsProvider,
      sellerReason: null,
      silentNights: 0,
      checkedAt: input.checkedAt,
      nsCheckedAt,
    };
  }

  const nsMoved =
    input.checkedNsThisRun &&
    previousNsProvider !== null &&
    currentNsProvider !== null &&
    previousNsProvider !== currentNsProvider;

  if (nsMoved) {
    return {
      host: input.host,
      unitKeys: [...input.unitKeys],
      status: 'changed',
      action: 'verify_single_page',
      suppressLink: false,
      stopReadingNames: false,
      dnsStatusPrimary: input.primaryStatus,
      dnsStatusSecondary: input.secondaryStatus,
      checkedAlternate: input.checkedAlternate,
      alternateHost: input.alternateHost,
      ips: [...input.ips],
      cnames: [...input.cnames],
      nameservers: effectiveNs,
      nsProvider: currentNsProvider,
      sellerReason: null,
      silentNights: 0,
      checkedAt: input.checkedAt,
      nsCheckedAt,
    };
  }

  // Transient resolver error on one or both resolvers without confirmed silence preserves prior state.
  if (
    !hadHealthyAnswer &&
    prev !== undefined &&
    (prev.status === 'dead' || prev.status === 'sold')
  ) {
    return {
      ...prev,
      unitKeys: [...input.unitKeys],
      dnsStatusPrimary: input.primaryStatus,
      dnsStatusSecondary: input.secondaryStatus,
      checkedAt: input.checkedAt,
    };
  }

  return {
    host: input.host,
    unitKeys: [...input.unitKeys],
    status: 'healthy',
    action: 'none',
    suppressLink: false,
    stopReadingNames: false,
    dnsStatusPrimary: input.primaryStatus,
    dnsStatusSecondary: input.secondaryStatus,
    checkedAlternate: input.checkedAlternate,
    alternateHost: input.alternateHost,
    ips: [...input.ips],
    cnames: [...input.cnames],
    nameservers: effectiveNs,
    nsProvider: currentNsProvider,
    sellerReason: null,
    silentNights: 0,
    checkedAt: input.checkedAt,
    nsCheckedAt,
  };
}

/**
 * Runs the nightly DNS site-health monitor across all targets at a gentle rate limit, comparing
 * today against yesterday's snapshot and producing queues and counts (`dead`, `sold`, `changed`,
 * `repaired`).
 */
export async function runSiteHealthCheck(options: RunSiteHealthOptions): Promise<SiteHealthReport> {
  const rate = Math.max(0.5, options.hostsPerSecond ?? DEFAULT_HOSTS_PER_SECOND);
  const minSpacingMs = Math.ceil(1000 / rate);
  const nsIntervalDays = options.nsIntervalDays ?? DEFAULT_NS_INTERVAL_DAYS;
  const sleep =
    options.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        setTimeout(resolve, ms);
      }));

  const yesterdayByHost = new Map<string, SiteHealthHostSnapshot>();
  for (const row of options.yesterday?.entries ?? []) {
    yesterdayByHost.set(normalizeHealthHost(row.host), row);
  }

  // Merge duplicate hosts while keeping unit keys sorted and unique.
  const mergedTargets = new Map<string, Set<string>>();
  for (const target of options.targets) {
    const host = normalizeHealthHost(target.host);
    if (host === '') continue;
    let units = mergedTargets.get(host);
    if (units === undefined) {
      units = new Set<string>();
      mergedTargets.set(host, units);
    }
    for (const unitKey of target.unitKeys) {
      if (unitKey.trim() !== '') units.add(unitKey.trim());
    }
  }

  const orderedHosts = [...mergedTargets.keys()].sort();
  const checkedAt = options.now.toISOString();
  const runDate = checkedAt.slice(0, 10);

  const entries: SiteHealthHostSnapshot[] = [];
  for (let i = 0; i < orderedHosts.length; i += 1) {
    if (i > 0) {
      await sleep(minSpacingMs);
    }
    const host = orderedHosts[i];
    if (host === undefined) continue;
    const unitKeys = [...(mergedTargets.get(host) ?? [])].sort();
    const prev = yesterdayByHost.get(host);

    let result = await queryResolverPair(host, options.primaryResolver, options.secondaryResolver);
    let checkedAlternate = false;
    let alternateHost: string | null = null;

    // Only check the alternate `www.` / apex form when the primary hostname is silent!
    if (result.silentBoth) {
      const alt = alternateWwwHost(host);
      if (alt !== null) {
        checkedAlternate = true;
        alternateHost = alt;
        const altResult = await queryResolverPair(
          alt,
          options.primaryResolver,
          options.secondaryResolver,
        );
        if (!altResult.silentBoth) {
          result = altResult;
        }
      }
    }

    const doNs = shouldCheckNs(prev, options.now, options.includeNs, nsIntervalDays);
    let nameservers: string[] = [];
    if (doNs && options.primaryResolver.resolveNs !== undefined) {
      const nsHost = nsQueryDomain(host);
      const nsAns = await options.primaryResolver.resolveNs(nsHost);
      nameservers = [...nsAns.nameservers];
      if (nameservers.length === 0 && options.secondaryResolver.resolveNs !== undefined) {
        const secNs = await options.secondaryResolver.resolveNs(nsHost);
        nameservers = [...secNs.nameservers];
      }
    }

    entries.push(
      evaluateSiteHealthTransition({
        host,
        unitKeys,
        primaryStatus: result.primary.status,
        secondaryStatus: result.secondary.status,
        silentBothResolvers: result.silentBoth,
        checkedAlternate,
        alternateHost,
        ips: result.ips,
        cnames: result.cnames,
        nameservers,
        checkedNsThisRun: doNs,
        yesterday: prev,
        checkedAt,
      }),
    );
  }

  const deadHosts: string[] = [];
  const soldHosts: string[] = [];
  const changedHosts: string[] = [];
  const repairedHosts: string[] = [];
  const suppressedHosts: string[] = [];
  const addressSearchQueue: { readonly host: string; readonly unitKeys: readonly string[] }[] = [];
  const verifyPageQueue: {
    readonly host: string;
    readonly unitKeys: readonly string[];
    readonly previousNsProvider: string | null;
    readonly currentNsProvider: string | null;
  }[] = [];

  let healthy = 0;
  let silentOnce = 0;
  for (const entry of entries) {
    if (entry.suppressLink) suppressedHosts.push(entry.host);
    switch (entry.status) {
      case 'healthy':
        healthy += 1;
        break;
      case 'silent_once':
        silentOnce += 1;
        break;
      case 'dead':
        deadHosts.push(entry.host);
        addressSearchQueue.push({ host: entry.host, unitKeys: entry.unitKeys });
        break;
      case 'sold':
        soldHosts.push(entry.host);
        break;
      case 'changed':
        changedHosts.push(entry.host);
        verifyPageQueue.push({
          host: entry.host,
          unitKeys: entry.unitKeys,
          previousNsProvider: yesterdayByHost.get(entry.host)?.nsProvider ?? null,
          currentNsProvider: entry.nsProvider,
        });
        break;
      case 'repaired':
        repairedHosts.push(entry.host);
        break;
    }
  }

  return {
    snapshot: {
      version: 1,
      runDate,
      generatedAt: checkedAt,
      entries,
    },
    counts: {
      total: entries.length,
      healthy,
      silentOnce,
      dead: deadHosts.length,
      sold: soldHosts.length,
      changed: changedHosts.length,
      repaired: repairedHosts.length,
    },
    deadHosts,
    soldHosts,
    changedHosts,
    repairedHosts,
    suppressedHosts,
    addressSearchQueue,
    verifyPageQueue,
  };
}

/**
 * True when a listed host should be suppressed from screen links based on the latest site-health
 * snapshot (either silent for two consecutive nights across two resolvers or detected as sold).
 */
export function shouldSuppressSiteLink(
  hostOrUrl: string,
  snapshot: SiteHealthSnapshot | null | undefined,
): boolean {
  if (snapshot == null) return false;
  const host = normalizeHealthHost(hostOrUrl);
  if (host === '') return false;
  const found = snapshot.entries.find((e) => normalizeHealthHost(e.host) === host);
  return found?.suppressLink === true;
}

/** Formats a single-line counts summary for CI logs (`dead`, `sold`, `changed`, `repaired`). */
export function formatSiteHealthSummary(report: SiteHealthReport): string {
  const { total, healthy, silentOnce, dead, sold, changed, repaired } = report.counts;
  return (
    `site_health run=${report.snapshot.runDate} total=${String(total)} healthy=${String(healthy)} ` +
    `silent_once=${String(silentOnce)} dead=${String(dead)} sold=${String(sold)} ` +
    `changed=${String(changed)} repaired=${String(repaired)}`
  );
}

function classifyNodeDnsError(error: unknown): DnsRecordStatus {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  if (code === 'ENOTFOUND' || code === 'NXDOMAIN') return 'nxdomain';
  if (code === 'ENODATA' || code === 'NODATA') return 'nodata';
  return 'error';
}

/** Builds a Node.js `dns/promises` resolver pinned to a specific recursive DNS server IP. */
export function createNodeDnsResolver(name: string, serverIp: string): SiteHealthResolver {
  const resolver = new Resolver({ timeout: 5000, tries: 1 });
  resolver.setServers([serverIp]);
  return {
    name,
    async resolveAddresses(host: string): Promise<DnsAddressAnswer> {
      const ips: string[] = [];
      const cnames: string[] = [];
      let status: DnsRecordStatus = 'nodata';
      try {
        const v4 = await resolver.resolve4(host);
        ips.push(...v4);
        status = 'ok';
      } catch (error) {
        status = classifyNodeDnsError(error);
      }
      if (ips.length === 0) {
        try {
          const v6 = await resolver.resolve6(host);
          ips.push(...v6);
          if (v6.length > 0) status = 'ok';
        } catch (error) {
          const v6Status = classifyNodeDnsError(error);
          if (status === 'error' && (v6Status === 'nxdomain' || v6Status === 'nodata')) {
            status = v6Status;
          }
        }
      }
      try {
        const cn = await resolver.resolveCname(host);
        cnames.push(...cn);
        if (cn.length > 0) status = 'ok';
      } catch {
        // CNAME absence is normal for apex domains and A-record hosts.
      }
      return { status, ips, cnames };
    },
    async resolveNs(host: string): Promise<DnsNsAnswer> {
      try {
        const ns = await resolver.resolveNs(host);
        return { status: ns.length > 0 ? 'ok' : 'nodata', nameservers: ns };
      } catch (error) {
        return { status: classifyNodeDnsError(error), nameservers: [] };
      }
    },
  };
}
