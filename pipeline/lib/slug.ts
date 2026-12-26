// The frozen slug registries (PIPE-slugs): an identity keeps its slug for ever, and a slug once
// given is never given to another identity, retired ones included — except when a unit replaces
// exactly one office with exactly one compatible office on the same district, which carries the
// existing page address forward and retires the old identity's claim.
import { gunzipSync, gzipSync } from 'node:zlib';
import { BundleManifestSchema, BundlePointerSchema, SlugSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from './bucket.ts';
import type { DataBucket } from './bucket.ts';
import { readNdjsonGz } from './ndjson.ts';

/** Identity (or person key) to slug. */
export type SlugRegistry = ReadonlyMap<string, string>;
export type SlugKind = 'offices' | 'people';

/** Office slug request carrying optional land and type metadata for 1-to-1 slug preservation. */
export type OfficeSlugRequest = {
  readonly identity: string;
  readonly base: string;
  readonly officeTypeId?: string;
  readonly jurisdictionKey?: string;
  readonly jurisdictionKind?: string;
  readonly districtKey?: string;
};

/** Office slug request that already carries the slug assigned by its upstream stage. */
export type ClaimedOfficeSlugRequest = OfficeSlugRequest & {
  readonly slug: string;
};

/** Published office metadata from the previous full bundle, keyed by slug. */
export type PriorOfficeMeta = {
  readonly jurisdiction_key: string;
  readonly district_key: string;
  readonly office_type_id: string;
  readonly placeholder?: boolean;
};

/** A single 1-to-1 slug transfer from a retired office identity to its replacement. */
export type OfficeSlugTransfer = {
  readonly fromIdentity: string;
  readonly toIdentity: string;
  readonly slug: string;
};

/** Context for planning 1-to-1 office slug transfers. */
export type OfficeSlugTransferOptions = {
  /** Active office identities outside `requests` (e.g. from stage 2) whose slugs stay live. */
  readonly activeIdentities?: ReadonlySet<string>;
  /** Slugs already claimed by active offices outside `requests`. */
  readonly activeSlugs?: ReadonlySet<string>;
  /** Identities from the current run being replaced (e.g. placeholders replaced by inventory). */
  readonly retiredIdentities?: ReadonlySet<string>;
  /** Active offices of the previous published bundle, keyed by slug, when available. */
  readonly priorOffices?: ReadonlyMap<string, PriorOfficeMeta> | null;
};

/** The longest slug (02 offices_slug_check). */
const SLUG_MAX = 120;

const RegistryFileSchema = z.record(z.string().min(1).max(700), SlugSchema);

const PriorOfficeRowSchema = z.looseObject({
  slug: z.string(),
  jurisdiction_key: z.string(),
  district_key: z.string(),
  office_type_id: z.string(),
  placeholder: z.boolean().optional(),
});

const PLACEHOLDER_TYPE_BY_KIND: Readonly<Record<string, string>> = {
  county: 'county-commission',
  city: 'city-council',
  township: 'township-board',
  school_district: 'school-board',
  special_district: 'special-district-other',
};

const SPECIAL_DISTRICT_BOARD_TYPES: ReadonlySet<string> = new Set([
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
]);

const KNOWN_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'us-senate',
  'us-house',
  'us-president',
  'us-vice-president',
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
  'utility-commission',
  'oil-gas-land-commission',
  'insurance-commissioner',
  'labor-commissioner',
  'state-education-board',
  'university-regent',
  'state-appellate-judge',
  'county-commission',
  'county-executive',
  'sheriff',
  'district-attorney',
  'county-clerk',
  'county-treasurer',
  'county-assessor',
  'board-of-review',
  'trial-judge',
  'justice-of-the-peace',
  'county-row-other',
  'school-superintendent',
  'mayor',
  'city-council',
  'township-board',
  'township-officer',
  'city-officer',
  'school-board',
  'community-college-board',
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
  'coop-board',
  'pension-board',
  'party-precinct-committee',
  'party-committee',
]);

/** A registry object in the bucket that is not gzip JSON of identity to slug. */
export class SlugRegistryError extends Error {
  override readonly name = 'SlugRegistryError';
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** True when `slug` equals `base` or `base-<n>` for a collision suffix `n >= 2`. */
function slugMatchesBase(slug: string, base: string): boolean {
  if (base === '') return false;
  if (slug === base) return true;
  if (!slug.startsWith(`${base}-`)) return false;
  const suffix = slug.slice(base.length + 1);
  return /^(?:[2-9]\d*|1\d+)$/.test(suffix);
}

/**
 * Reads published offices from the full bundle the `full` pointer names, keyed by slug. Returns
 * null when there is no published full bundle or no matching offices file.
 */
export async function loadPublishedOffices(
  bucket: DataBucket,
  state?: string,
): Promise<ReadonlyMap<string, PriorOfficeMeta> | null> {
  const pointer = await bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) {
    return null;
  }
  const manifest = await bucket.readIndexFile(pointer.manifest, BundleManifestSchema);
  if (manifest === null) {
    return null;
  }
  const entries = manifest.files.filter(
    (file) =>
      file.name === 'offices' &&
      (state === undefined || file.state === null || file.state === state),
  );
  if (entries.length === 0) {
    return null;
  }
  const statePrefix = state === undefined ? null : `${state.toLowerCase()}-`;
  const bySlug = new Map<string, PriorOfficeMeta>();
  for (const entry of entries) {
    const found = await bucket.getStream(bucketKeys.bundleFile(manifest.version, entry.path));
    if (found === null) continue;
    for await (const row of readNdjsonGz(found.body, PriorOfficeRowSchema)) {
      if (statePrefix !== null && entry.state === null && !row.slug.startsWith(statePrefix)) {
        continue;
      }
      bySlug.set(row.slug, {
        jurisdiction_key: row.jurisdiction_key,
        district_key: row.district_key,
        office_type_id: row.office_type_id,
        ...(row.placeholder === undefined ? {} : { placeholder: row.placeholder }),
      });
    }
  }
  return bySlug.size === 0 ? null : bySlug;
}

type LostCandidate = {
  readonly identity: string;
  readonly slug: string;
  readonly unitKey: string;
  readonly districtKey: string;
  readonly templateKey: string | null;
  readonly officeTypeId: string | null;
  readonly isPlaceholder: boolean;
};

type GainedCandidate = {
  readonly identity: string;
  readonly base: string;
  readonly unitKey: string;
  readonly districtKey: string;
  readonly templateKey: string | null;
  readonly officeTypeId: string | null;
  readonly jurisdictionKind: string | null;
};

const WHOLE_UNIT_TIGER = /^tiger:(?:county|place|cousub|concity|unsd|elsd|scsd):\d+$/u;
const WARD_DISTRICT_KEY = /^ward:[^:]+:(.+)$/u;

/**
 * Normalizes a district key to the logical land slot within `unitKey` so an office moving between
 * a fallback district (`parent_fallback:` or `county_approx:`) and an exact boundary (`ward:` or
 * unit `tiger:`) stays in the same 1-to-1 transfer group without crossing distinct wards or
 * legislative districts.
 */
function canonicalDistrictSlot(unitKey: string, districtKey: string): string {
  const fallbackPrefix = `parent_fallback:${unitKey}:`;
  if (districtKey.startsWith(fallbackPrefix)) {
    const label = districtKey.slice(fallbackPrefix.length);
    return label === 'all' ? 'whole-unit' : `sub:${label}`;
  }
  const ward = WARD_DISTRICT_KEY.exec(districtKey);
  if (ward?.[1] !== undefined) {
    return `sub:${ward[1]}`;
  }
  if (districtKey === `county_approx:${unitKey}` || WHOLE_UNIT_TIGER.test(districtKey)) {
    return 'whole-unit';
  }
  return districtKey;
}

function parseOfficeRequest(req: OfficeSlugRequest): GainedCandidate | null {
  let unitKey = req.jurisdictionKey ?? null;
  let districtKey = req.districtKey ?? null;
  let officeTypeId = req.officeTypeId ?? null;
  let templateKey: string | null = null;
  if (req.identity.startsWith('contest:')) {
    const parts = req.identity.split('|');
    if (parts.length === 4) {
      unitKey ??= parts[1] ?? null;
      officeTypeId ??= parts[2] ?? null;
    }
  } else {
    const parts = req.identity.split('|');
    if (parts.length === 3) {
      unitKey ??= parts[0] ?? null;
      districtKey ??= parts[2] ?? null;
      const keyPart = parts[1] ?? '';
      if (keyPart !== '' && keyPart !== 'placeholder') {
        templateKey = keyPart;
      }
      if (officeTypeId === null && KNOWN_OFFICE_TYPES.has(keyPart)) {
        officeTypeId = keyPart;
      }
    }
  }
  if (unitKey === null || unitKey === '' || districtKey === null || districtKey === '') {
    return null;
  }
  return {
    identity: req.identity,
    base: req.base,
    unitKey,
    districtKey,
    templateKey,
    officeTypeId,
    jurisdictionKind: req.jurisdictionKind ?? null,
  };
}

function parseLostEntry(
  identity: string,
  slug: string,
  prior: PriorOfficeMeta | undefined,
): LostCandidate | null {
  if (identity.startsWith('contest:')) {
    const parts = identity.split('|');
    if (parts.length !== 4) return null;
    const unitKey = prior?.jurisdiction_key ?? parts[1] ?? '';
    const districtKey = prior?.district_key ?? '';
    if (unitKey === '' || districtKey === '') return null;
    return {
      identity,
      slug,
      unitKey,
      districtKey,
      templateKey: null,
      officeTypeId: prior?.office_type_id ?? parts[2] ?? null,
      isPlaceholder: prior?.placeholder === true,
    };
  }
  const parts = identity.split('|');
  if (parts.length !== 3) return null;
  const partUnit = parts[0] ?? '';
  const keyPart = parts[1] ?? '';
  const partDistrict = parts[2] ?? '';
  const unitKey = prior?.jurisdiction_key ?? partUnit;
  const districtKey = prior?.district_key ?? partDistrict;
  if (unitKey === '' || districtKey === '') return null;
  const isPlaceholder = keyPart === 'placeholder' || prior?.placeholder === true;
  const templateKey = keyPart === '' || keyPart === 'placeholder' ? null : keyPart;
  const officeTypeId = prior?.office_type_id ?? (KNOWN_OFFICE_TYPES.has(keyPart) ? keyPart : null);
  return {
    identity,
    slug,
    unitKey,
    districtKey,
    templateKey,
    officeTypeId,
    isPlaceholder,
  };
}

function compatibleTransfer(lost: LostCandidate, gained: GainedCandidate): boolean {
  if (lost.isPlaceholder) {
    const oldType =
      lost.officeTypeId ??
      (gained.jurisdictionKind !== null
        ? (PLACEHOLDER_TYPE_BY_KIND[gained.jurisdictionKind] ?? null)
        : null);
    if (gained.officeTypeId !== null && oldType !== null) {
      if (oldType === gained.officeTypeId) return true;
      if (
        oldType === 'special-district-other' &&
        SPECIAL_DISTRICT_BOARD_TYPES.has(gained.officeTypeId)
      ) {
        return true;
      }
      if (
        oldType === 'school-board' &&
        gained.jurisdictionKind === 'school_district' &&
        gained.officeTypeId === 'community-college-board'
      ) {
        return true;
      }
      return false;
    }
    return slugMatchesBase(lost.slug, gained.base);
  }
  if (lost.officeTypeId !== null && gained.officeTypeId !== null) {
    const sameType = lost.officeTypeId === gained.officeTypeId;
    const specialUpgrade =
      lost.officeTypeId === 'special-district-other' &&
      SPECIAL_DISTRICT_BOARD_TYPES.has(gained.officeTypeId);
    if (!sameType && !specialUpgrade) {
      return false;
    }
  }
  if (
    lost.templateKey !== null &&
    gained.templateKey !== null &&
    lost.templateKey === gained.templateKey &&
    lost.districtKey !== gained.districtKey
  ) {
    return true;
  }
  return slugMatchesBase(lost.slug, gained.base);
}

function compatibleClaimedTransfer(lost: LostCandidate, gained: GainedCandidate): boolean {
  if (compatibleTransfer(lost, gained)) {
    return true;
  }
  if (lost.isPlaceholder) {
    const oldType =
      lost.officeTypeId ??
      (gained.jurisdictionKind !== null
        ? (PLACEHOLDER_TYPE_BY_KIND[gained.jurisdictionKind] ?? null)
        : null);
    if (gained.officeTypeId !== null && oldType !== null) {
      if (oldType === gained.officeTypeId) return true;
      if (
        oldType === 'special-district-other' &&
        SPECIAL_DISTRICT_BOARD_TYPES.has(gained.officeTypeId)
      ) {
        return true;
      }
      if (
        oldType === 'school-board' &&
        gained.jurisdictionKind === 'school_district' &&
        gained.officeTypeId === 'community-college-board'
      ) {
        return true;
      }
    }
    return false;
  }
  if (lost.officeTypeId === null || gained.officeTypeId === null) {
    return false;
  }
  return (
    lost.officeTypeId === gained.officeTypeId ||
    (lost.officeTypeId === 'special-district-other' &&
      SPECIAL_DISTRICT_BOARD_TYPES.has(gained.officeTypeId))
  );
}

/**
 * Reconciles stage-assigned 1-to-1 office slug transfers that the global planner could not pair
 * unambiguously — for example when a later stage step adds or removes another office on the same
 * land slot, or when jurisdiction display normalization or charter enrichment changes the slug
 * base after assignment. Enforces the exact same guardrails: the old identity is retired and is
 * the sole registry holder of the slug, only one fresh office claims the slug, prior-office gating
 * holds, and both identities occupy the same unit and canonical district slot with compatible types.
 */
export function reconcileClaimedOfficeSlugTransfers(
  registry: SlugRegistry,
  requests: readonly ClaimedOfficeSlugRequest[],
  options: OfficeSlugTransferOptions = {},
): readonly OfficeSlugTransfer[] {
  if (registry.size === 0 || requests.length === 0) {
    return [];
  }
  const slugHolders = new Map<string, number>();
  const holderBySlug = new Map<string, string>();
  for (const [identity, slug] of registry) {
    slugHolders.set(slug, (slugHolders.get(slug) ?? 0) + 1);
    holderBySlug.set(slug, identity);
  }
  const retired = options.retiredIdentities ?? new Set<string>();
  const activeIds = new Set<string>();
  for (const req of requests) {
    if (!retired.has(req.identity)) activeIds.add(req.identity);
  }
  for (const id of options.activeIdentities ?? []) {
    if (!retired.has(id)) activeIds.add(id);
  }
  const claimCount = new Map<string, number>();
  const freshRequests: ClaimedOfficeSlugRequest[] = [];
  const seenFresh = new Set<string>();
  for (const req of requests) {
    if (registry.has(req.identity) || seenFresh.has(req.identity)) continue;
    seenFresh.add(req.identity);
    claimCount.set(req.slug, (claimCount.get(req.slug) ?? 0) + 1);
    freshRequests.push(req);
  }
  if (freshRequests.length === 0) {
    return [];
  }
  const priorOffices = options.priorOffices ?? null;
  const hasPrior = priorOffices !== null && priorOffices.size > 0;
  const transfers: OfficeSlugTransfer[] = [];
  for (const req of freshRequests) {
    if ((claimCount.get(req.slug) ?? 0) !== 1) continue;
    if ((slugHolders.get(req.slug) ?? 0) !== 1) continue;
    const fromIdentity = holderBySlug.get(req.slug);
    if (fromIdentity === undefined || activeIds.has(fromIdentity)) continue;
    const prior = priorOffices?.get(req.slug);
    if (hasPrior && prior === undefined) continue;
    const lost = parseLostEntry(fromIdentity, req.slug, prior);
    const gained = parseOfficeRequest(req);
    if (lost === null || gained === null) continue;
    if (lost.unitKey !== gained.unitKey) continue;
    if (
      canonicalDistrictSlot(lost.unitKey, lost.districtKey) !==
      canonicalDistrictSlot(gained.unitKey, gained.districtKey)
    ) {
      continue;
    }
    if (!compatibleClaimedTransfer(lost, gained)) continue;
    transfers.push({ fromIdentity, toIdentity: gained.identity, slug: req.slug });
  }
  return transfers.sort((a, b) => byteOrder(a.toIdentity, b.toIdentity));
}

/**
 * Plans strictly 1-to-1 office slug transfers from retired registry identities to newly created
 * replacement identities on the same unit and district with a compatible office type. Never steals
 * a slug still used by an active office, never transfers across districts or incompatible types,
 * and never transfers when 2+ lost or 2+ gained offices match within the same group.
 */
export function planOfficeSlugTransfers(
  registry: SlugRegistry,
  requests: readonly OfficeSlugRequest[],
  options: OfficeSlugTransferOptions = {},
): readonly OfficeSlugTransfer[] {
  if (registry.size === 0 || requests.length === 0) {
    return [];
  }
  const slugHolders = new Map<string, number>();
  for (const slug of registry.values()) {
    slugHolders.set(slug, (slugHolders.get(slug) ?? 0) + 1);
  }
  const retired = options.retiredIdentities ?? new Set<string>();
  const activeIds = new Set<string>();
  for (const req of requests) {
    if (!retired.has(req.identity)) activeIds.add(req.identity);
  }
  for (const id of options.activeIdentities ?? []) {
    if (!retired.has(id)) activeIds.add(id);
  }
  const activeSlugs = new Set<string>(options.activeSlugs ?? []);
  for (const id of activeIds) {
    const slug = registry.get(id);
    if (slug !== undefined) activeSlugs.add(slug);
  }

  const gainedByLand = new Map<string, GainedCandidate[]>();
  const seenFresh = new Set<string>();
  for (const req of requests) {
    if (registry.has(req.identity) || seenFresh.has(req.identity)) continue;
    seenFresh.add(req.identity);
    const parsed = parseOfficeRequest(req);
    if (parsed === null) continue;
    const landKey = `${parsed.unitKey}\0${canonicalDistrictSlot(parsed.unitKey, parsed.districtKey)}`;
    const list = gainedByLand.get(landKey) ?? [];
    list.push(parsed);
    gainedByLand.set(landKey, list);
  }
  if (gainedByLand.size === 0) {
    return [];
  }

  const priorOffices = options.priorOffices ?? null;
  const hasPrior = priorOffices !== null && priorOffices.size > 0;
  const lostByLand = new Map<string, LostCandidate[]>();
  for (const [identity, slug] of registry) {
    if (activeIds.has(identity) || activeSlugs.has(slug)) continue;
    if ((slugHolders.get(slug) ?? 0) > 1) continue;
    const prior = priorOffices?.get(slug);
    if (hasPrior && prior === undefined) continue;
    const parsed = parseLostEntry(identity, slug, prior);
    if (parsed === null) continue;
    const landKey = `${parsed.unitKey}\0${canonicalDistrictSlot(parsed.unitKey, parsed.districtKey)}`;
    if (!gainedByLand.has(landKey)) continue;
    const list = lostByLand.get(landKey) ?? [];
    list.push(parsed);
    lostByLand.set(landKey, list);
  }

  const transfers: OfficeSlugTransfer[] = [];
  for (const [landKey, gained] of gainedByLand) {
    const lost = lostByLand.get(landKey);
    if (lost === undefined || lost.length === 0) continue;
    const compatLostFor = new Map<string, LostCandidate[]>();
    const compatGainedFor = new Map<string, GainedCandidate[]>();
    for (const g of gained) {
      for (const l of lost) {
        if (!compatibleTransfer(l, g)) continue;
        const lostList = compatLostFor.get(g.identity) ?? [];
        lostList.push(l);
        compatLostFor.set(g.identity, lostList);
        const gainedList = compatGainedFor.get(l.identity) ?? [];
        gainedList.push(g);
        compatGainedFor.set(l.identity, gainedList);
      }
    }
    for (const g of gained) {
      const matchingLost = compatLostFor.get(g.identity);
      if (matchingLost?.length !== 1) continue;
      const candidate = matchingLost[0];
      if (candidate === undefined) continue;
      if (compatGainedFor.get(candidate.identity)?.length !== 1) continue;
      transfers.push({
        fromIdentity: candidate.identity,
        toIdentity: g.identity,
        slug: candidate.slug,
      });
    }
  }
  return transfers.sort((a, b) => byteOrder(a.toIdentity, b.toIdentity));
}

/** Applies planned transfers to a registry, retiring each old identity's claim on its slug. */
export function applyOfficeSlugTransfers(
  registry: SlugRegistry,
  transfers: readonly OfficeSlugTransfer[],
): SlugRegistry {
  if (transfers.length === 0) {
    return registry;
  }
  const next = new Map(registry);
  for (const transfer of transfers) {
    next.delete(transfer.fromIdentity);
    next.set(transfer.toIdentity, transfer.slug);
  }
  return next;
}

/** Assigns office slugs, preserving addresses across strictly 1-to-1 replacements. */
export function assignOfficeSlugs(
  registry: SlugRegistry,
  requests: readonly OfficeSlugRequest[],
  options: OfficeSlugTransferOptions = {},
): {
  registry: SlugRegistry;
  assigned: ReadonlyMap<string, string>;
  transfers: readonly OfficeSlugTransfer[];
  failures: readonly string[];
} {
  const transfers = planOfficeSlugTransfers(registry, requests, options);
  const effective =
    transfers.length === 0 ? registry : applyOfficeSlugTransfers(registry, transfers);
  const result = assignSlugs(effective, requests);
  return { ...result, transfers };
}

/** Reads `pipeline-state/slugs/<kind>.json.gz`; an absent object is an empty registry. */
export async function loadSlugRegistry(bucket: DataBucket, kind: SlugKind): Promise<SlugRegistry> {
  const bytes = await bucket.getBytes(bucketKeys.slugs(kind));
  if (bytes === null) {
    return new Map();
  }
  let raw: unknown;
  try {
    raw = JSON.parse(gunzipSync(bytes).toString('utf8'));
  } catch {
    throw new SlugRegistryError(`the ${kind} slug registry is not gzip JSON`);
  }
  const parsed = RegistryFileSchema.safeParse(raw);
  if (!parsed.success) {
    throw new SlugRegistryError(`the ${kind} slug registry fails its schema`);
  }
  return new Map(Object.entries(parsed.data));
}

/** `<jurisdiction key>|<template office key or office type>|<district key>` */
export function officeIdentity(
  jurisdictionKey: string,
  templateKeyOrType: string,
  districtKey: string,
): string {
  return `${jurisdictionKey}|${templateKeyOrType}|${districtKey}`;
}

/**
 * Gives each wanted identity its slug. A registered identity keeps its slug. New identities are
 * taken in byte order of identity; each gets its base when no registry entry and no earlier
 * assignment holds it, else the base with the smallest free suffix `-2`, `-3`, ... A slug over 120
 * characters, or one that fails SlugSchema, is a failure and is not assigned.
 */
export function assignSlugs(
  registry: SlugRegistry,
  wanted: readonly { identity: string; base: string }[],
): { registry: SlugRegistry; assigned: ReadonlyMap<string, string>; failures: readonly string[] } {
  const next = new Map(registry);
  const taken = new Set(registry.values());
  const assigned = new Map<string, string>();
  const failures: string[] = [];
  const fresh = new Map<string, string>();
  for (const { identity, base } of wanted) {
    const known = registry.get(identity);
    if (known !== undefined) {
      assigned.set(identity, known);
    } else if (!fresh.has(identity)) {
      fresh.set(identity, base);
    }
  }
  for (const identity of [...fresh.keys()].sort(byteOrder)) {
    const base = fresh.get(identity) ?? '';
    let slug = base;
    for (let n = 2; taken.has(slug); n++) {
      slug = `${base}-${String(n)}`;
    }
    if (slug.length > SLUG_MAX || !SlugSchema.safeParse(slug).success) {
      failures.push(identity);
      continue;
    }
    taken.add(slug);
    next.set(identity, slug);
    assigned.set(identity, slug);
  }
  return { registry: next, assigned, failures };
}

/**
 * PIPE-slugs for people: a person whose `source_key` the registry holds keeps its registered slug
 * whatever its name now gives. A person's key is frozen on the name it was first read with (D-1016),
 * so a source that later adds a middle initial or a suffix keeps the key and would otherwise make a
 * new slug from the longer name. Most stages that write people make `personSlug(name, key)` without
 * the registry; the bundle writer applies it once over all of them. `kept` counts the rows changed.
 */
export function keepRegisteredSlugs<
  T extends { readonly source_key: string; readonly slug: string },
>(rows: readonly T[], registry: SlugRegistry): { rows: T[]; kept: number } {
  let kept = 0;
  const out = rows.map((row) => {
    const registered = registry.get(row.source_key);
    if (registered === undefined || registered === row.slug) return row;
    kept += 1;
    return { ...row, slug: registered };
  });
  return { rows: out, kept };
}

/** Writes the registry as gzip JSON with its keys in byte order and a fixed gzip header. */
export async function saveSlugRegistry(
  bucket: DataBucket,
  kind: SlugKind,
  registry: SlugRegistry,
): Promise<void> {
  const ordered: Record<string, string> = {};
  for (const identity of [...registry.keys()].sort(byteOrder)) {
    ordered[identity] = registry.get(identity) ?? '';
  }
  const bytes = gzipSync(JSON.stringify(ordered), { level: 9 });
  // MTIME 0 and OS unknown, so the same registry always gives the same bytes.
  bytes.fill(0, 4, 8);
  bytes[9] = 0xff;
  await bucket.putBytes(
    bucketKeys.slugs(kind),
    new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength),
    'application/gzip',
  );
}
