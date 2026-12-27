// Verified local-government website hygiene table: parked/for-sale domain blocklist,
// verified `.gov` replacements for parked hosts, and verified landing URLs for moved
// forwarding domains. Loaded synchronously on demand from `data/website-hygiene.json`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { dataDir } from '../lib/paths.ts';

const GovReplacementSchema = z.strictObject({
  unitId: z.string().min(1),
  state: z.string().length(2),
  kind: z.string().min(1),
  parkedHost: z.string().min(1),
  govHost: z.string().endsWith('.gov'),
});

const MovedAddressSchema = z.strictObject({
  unitId: z.string().min(1),
  state: z.string().length(2),
  kind: z.string().min(1),
  listedHost: z.string().min(1),
  landingUrl: z.url(),
});

const WrongUnitSiteSchema = z.strictObject({
  unitId: z.string().min(1),
  state: z.string().length(2),
  kind: z.string().min(1),
  wrongHost: z.string().min(1),
  reason: z.enum(['other_government', 'community_site']),
});

const WebsiteHygieneDataSchema = z.strictObject({
  version: z.literal(1),
  parkedHosts: z.array(z.string().min(1)),
  heldMovedHosts: z.array(z.string().min(1)),
  govReplacements: z.array(GovReplacementSchema),
  movedAddresses: z.array(MovedAddressSchema),
  wrongUnitSites: z.array(WrongUnitSiteSchema).optional().default([]),
});

export type GovReplacementEntry = z.infer<typeof GovReplacementSchema>;
export type MovedAddressEntry = z.infer<typeof MovedAddressSchema>;
export type WrongUnitSiteEntry = z.infer<typeof WrongUnitSiteSchema>;
export type WebsiteHygieneData = z.infer<typeof WebsiteHygieneDataSchema>;

export type WebsiteHygieneLookup = {
  readonly webAddress: string;
  readonly unitId?: string | null;
  readonly state?: string | null;
  readonly kind?: string | null;
};

export type WebsiteHygieneResolution =
  | { readonly action: 'replace_gov'; readonly url: string; readonly previousHost: string }
  | { readonly action: 'replace_moved'; readonly url: string; readonly previousHost: string }
  | {
      readonly action: 'clear_parked';
      readonly previousHost: string;
      readonly reason: 'parked_sale_page' | 'held_other_owner';
      readonly needsDiscovery: true;
    }
  | { readonly action: 'keep'; readonly url: string };

type HygieneIndex = {
  readonly data: WebsiteHygieneData;
  readonly parkedSet: ReadonlySet<string>;
  readonly heldMovedSet: ReadonlySet<string>;
  readonly govByUnit: ReadonlyMap<string, GovReplacementEntry>;
  readonly govByHost: ReadonlyMap<string, readonly GovReplacementEntry[]>;
  readonly movedByUnit: ReadonlyMap<string, MovedAddressEntry>;
  readonly movedByHost: ReadonlyMap<string, readonly MovedAddressEntry[]>;
  readonly wrongByUnit: ReadonlyMap<string, readonly WrongUnitSiteEntry[]>;
  readonly communityWrongHosts: ReadonlySet<string>;
};

let cachedIndex: HygieneIndex | null = null;

/** Normalizes a host or URL to a bare lowercase hostname without leading `www.`. */
export function normalizeHygieneHost(hostOrUrl: string): string | null {
  const trimmed = hostOrUrl.trim().toLowerCase();
  if (trimmed === '') return null;
  let host = trimmed;
  if (trimmed.includes('://')) {
    try {
      host = new URL(trimmed).hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    host = (trimmed.split(/[/?#]/u, 1)[0] ?? '').replace(/:\d+$/u, '');
  }
  host = host.replace(/\.+$/u, '').replace(/^www\./u, '');
  return host.includes('.') ? host : null;
}

function normalizeUnitId(unitId: string | null | undefined): string | null {
  if (!unitId) return null;
  const trimmed = unitId.trim();
  if (trimmed === '') return null;
  return trimmed.startsWith('census:') ? trimmed.slice('census:'.length) : trimmed;
}

function normalizeKind(kind: string | null | undefined): string | null {
  if (!kind) return null;
  const lower = kind.trim().toLowerCase();
  if (lower === 'school_district') return 'school';
  if (lower === 'special_district') return 'special';
  return lower || null;
}

function loadIndex(): HygieneIndex {
  if (cachedIndex !== null) return cachedIndex;
  const raw = readFileSync(join(dataDir(), 'website-hygiene.json'), 'utf8');
  const data = WebsiteHygieneDataSchema.parse(JSON.parse(raw));
  const parkedSet = new Set(data.parkedHosts.map((h) => h.toLowerCase()));
  const heldMovedSet = new Set(data.heldMovedHosts.map((h) => h.toLowerCase()));
  const govByUnit = new Map<string, GovReplacementEntry>();
  const govByHost = new Map<string, GovReplacementEntry[]>();
  for (const entry of data.govReplacements) {
    govByUnit.set(entry.unitId, entry);
    const list = govByHost.get(entry.parkedHost) ?? [];
    list.push(entry);
    govByHost.set(entry.parkedHost, list);
  }
  const movedByUnit = new Map<string, MovedAddressEntry>();
  const movedByHost = new Map<string, MovedAddressEntry[]>();
  for (const entry of data.movedAddresses) {
    movedByUnit.set(entry.unitId, entry);
    const list = movedByHost.get(entry.listedHost) ?? [];
    list.push(entry);
    movedByHost.set(entry.listedHost, list);
  }
  const wrongByUnit = new Map<string, WrongUnitSiteEntry[]>();
  const communityWrongHosts = new Set<string>();
  for (const entry of data.wrongUnitSites) {
    const wrongHost = entry.wrongHost.toLowerCase();
    const list = wrongByUnit.get(entry.unitId) ?? [];
    list.push({ ...entry, wrongHost });
    wrongByUnit.set(entry.unitId, list);
    if (entry.reason === 'community_site') {
      communityWrongHosts.add(wrongHost);
    }
  }
  cachedIndex = {
    data,
    parkedSet,
    heldMovedSet,
    govByUnit,
    govByHost,
    movedByUnit,
    movedByHost,
    wrongByUnit,
    communityWrongHosts,
  };
  return cachedIndex;
}

/** Loads the validated `data/website-hygiene.json` table. */
export function loadWebsiteHygieneData(): WebsiteHygieneData {
  return loadIndex().data;
}

/** True when `hostOrUrl` is a verified parked/for-sale or hijacked-forward domain. */
export function isKnownParkedHost(hostOrUrl: string): boolean {
  const host = normalizeHygieneHost(hostOrUrl);
  if (host === null) return false;
  const { parkedSet, heldMovedSet } = loadIndex();
  return parkedSet.has(host) || heldMovedSet.has(host);
}

/**
 * Looks up a verified `.gov` replacement for a parked host. Matches by unit ID first, then by
 * parked host filtered by state and unit kind when provided so namesake units of different kinds
 * (e.g. town vs village) never cross-match.
 */
export function lookupGovReplacement(input: {
  readonly hostOrUrl: string;
  readonly unitId?: string | null;
  readonly state?: string | null;
  readonly kind?: string | null;
}): string | null {
  const host = normalizeHygieneHost(input.hostOrUrl);
  if (host === null) return null;
  const idx = loadIndex();
  const unitId = normalizeUnitId(input.unitId);
  if (unitId !== null) {
    const byUnit = idx.govByUnit.get(unitId);
    if (byUnit !== undefined && byUnit.parkedHost === host) {
      return `https://${byUnit.govHost}/`;
    }
  }
  const candidates = idx.govByHost.get(host);
  if (!candidates || candidates.length === 0) return null;
  const state = input.state?.trim().toUpperCase() || null;
  const kind = normalizeKind(input.kind);
  const filtered = candidates.filter(
    (entry) => (state === null || entry.state === state) && (kind === null || entry.kind === kind),
  );
  if (filtered.length !== 1 || filtered[0] === undefined) return null;
  return `https://${filtered[0].govHost}/`;
}

/**
 * Looks up a verified landing URL for a moved forwarding domain. Matches by unit ID first, then
 * by unique host + optional state/kind filter.
 */
export function lookupMovedAddress(input: {
  readonly hostOrUrl: string;
  readonly unitId?: string | null;
  readonly state?: string | null;
  readonly kind?: string | null;
}): string | null {
  const host = normalizeHygieneHost(input.hostOrUrl);
  if (host === null) return null;
  const idx = loadIndex();
  const unitId = normalizeUnitId(input.unitId);
  if (unitId !== null) {
    const byUnit = idx.movedByUnit.get(unitId);
    if (byUnit !== undefined && byUnit.listedHost === host) {
      return byUnit.landingUrl;
    }
  }
  const candidates = idx.movedByHost.get(host);
  if (!candidates || candidates.length === 0) return null;
  const state = input.state?.trim().toUpperCase() || null;
  const kind = normalizeKind(input.kind);
  const filtered = candidates.filter(
    (entry) => (state === null || entry.state === state) && (kind === null || entry.kind === kind),
  );
  const uniqueUrls = new Set(filtered.map((e) => e.landingUrl));
  if (uniqueUrls.size !== 1) return null;
  return filtered[0]?.landingUrl ?? null;
}

/**
 * Resolves a listed government website against the verified website-hygiene rules:
 * 1) If the host is parked and has a verified live `.gov` replacement, returns `replace_gov`.
 * 2) If the host is a verified moved forwarder, returns `replace_moved`.
 * 3) If the host is parked/for-sale or held due to another owner/visitor site, returns
 *    `clear_parked` with `needsDiscovery: true` so the caller hands the unit to discovery in the
 *    same run rather than leaving it empty or displaying a sale page.
 * 4) Otherwise keeps the original address.
 */
export function resolveWebsiteHygiene(input: WebsiteHygieneLookup): WebsiteHygieneResolution {
  const host = normalizeHygieneHost(input.webAddress);
  if (host === null) return { action: 'keep', url: input.webAddress };

  const idx = loadIndex();
  const unitId = normalizeUnitId(input.unitId);
  if (unitId !== null) {
    const wrongEntries = idx.wrongByUnit.get(unitId);
    if (wrongEntries?.some((entry) => entry.wrongHost === host)) {
      return {
        action: 'clear_parked',
        previousHost: host,
        reason: 'held_other_owner',
        needsDiscovery: true,
      };
    }
  }
  if (idx.communityWrongHosts.has(host)) {
    return {
      action: 'clear_parked',
      previousHost: host,
      reason: 'held_other_owner',
      needsDiscovery: true,
    };
  }

  const govUrl = lookupGovReplacement({
    hostOrUrl: host,
    unitId: input.unitId ?? null,
    state: input.state ?? null,
    kind: input.kind ?? null,
  });
  if (govUrl !== null) {
    return { action: 'replace_gov', url: govUrl, previousHost: host };
  }

  const movedUrl = lookupMovedAddress({
    hostOrUrl: host,
    unitId: input.unitId ?? null,
    state: input.state ?? null,
    kind: input.kind ?? null,
  });
  if (movedUrl !== null) {
    return { action: 'replace_moved', url: movedUrl, previousHost: host };
  }

  const { parkedSet, heldMovedSet } = loadIndex();
  if (heldMovedSet.has(host)) {
    return {
      action: 'clear_parked',
      previousHost: host,
      reason: 'held_other_owner',
      needsDiscovery: true,
    };
  }
  if (parkedSet.has(host)) {
    return {
      action: 'clear_parked',
      previousHost: host,
      reason: 'parked_sale_page',
      needsDiscovery: true,
    };
  }

  return { action: 'keep', url: input.webAddress };
}
