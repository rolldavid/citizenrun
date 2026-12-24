// Ward layer discovery (PIPE-ward-boundaries, D-320): for every municipality of 10,000 people or
// more whose template elects council seats by district or ward, largest first, one ArcGIS Online
// search and one Socrata catalog query through the fetcher, then each layer found is checked by
// the registration rules in order (count, labels, publisher, licence). An accepted layer becomes a
// data/boundary_sources.yaml entry; every rejected candidate is listed with its rule in
// reports/wards/<ST>.ndjson.gz. A layer is registered only by these rules, never by judgement.
// A run may have a deadline: it starts no candidate or layer after it, and the state's journal
// (reports/wards/<ST>.journal.json) keeps the candidates searched so far and every layer accepted,
// so the next run goes on where this one stopped and registers the accepted layers again.
import type { Readable } from 'node:stream';
import { SafeUrlSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { z } from 'zod';
import { registrableDomain } from '../../crawlers/discover.ts';
import { BucketJsonError } from '../../lib/bucket.ts';
import { BoundarySourceSchema } from '../../lib/data-files.ts';
import type { BoundarySource } from '../../lib/data-files.ts';
import { encodeNdjsonGz, readNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { ParsedListingRow } from '../../sources/census-gus.ts';
import { SOCRATA_CATALOG, parseCatalogPage } from '../../sources/pay/socrata-catalog.ts';
import { TitleError, fillLabel } from '../../templates/title.ts';
import type { GovernmentType, OfficeEntry, StateTemplate } from '../../templates/schema.ts';
import { appliesTo } from '../expand/offices.ts';
import { unitTypeCode } from './listing.ts';
import { WARD_MAX_BYTES, kebab } from './wards.ts';

export const SOURCE_IDS = ['arcgis-catalog', 'socrata-catalog'] as const;

/** PIPE-ward-boundaries: a municipality is searched when its listing population is at least this. */
export const WARD_MIN_POPULATION = 10_000;
export const ARCGIS_SEARCH = 'https://www.arcgis.com/sharing/rest/search';
export const ARCGIS_PORTALS = 'https://www.arcgis.com/sharing/rest/portals';
/** The largest catalog, service or metadata answer read. */
const META_MAX_BYTES = 5_000_000;
/** The layers of one service that are looked at. */
const SERVICE_LAYERS_MAX = 10;
/** The licence text a register entry can hold (BoundarySourceSchema). */
const LICENCE_MAX = 2000;
/** Recorded when the layer states no licence; only a government's own layer is ever accepted. */
export const NO_LICENCE_TEXT = 'No licence is stated on the layer.';

/** The unit kinds discovery can search. Only `city` layers have a register key (PIPE-expand step 2). */
export type DiscoverKind = 'city' | 'county' | 'school_district';

/** The office type whose by-district seats a layer of each kind stands for. */
const SEAT_OFFICE_TYPE: Readonly<Record<DiscoverKind, string>> = {
  city: 'city-council',
  county: 'county-commission',
  school_district: 'school-board',
};

/** The words after the unit's name in its catalog search. */
const SEARCH_WORDS: Readonly<Record<DiscoverKind, string>> = {
  city: 'council districts',
  county: 'county commission districts',
  school_district: 'school board districts',
};

/** The last words of a register key. */
const KEY_SUFFIX: Readonly<Record<DiscoverKind, string>> = {
  city: 'council-districts',
  county: 'commission-districts',
  school_district: 'board-districts',
};

/** Shared hosting domains: a unit website there names no government host. */
const SHARED_DOMAINS: ReadonlySet<string> = new Set(['arcgis.com', 'socrata.com']);

/** The kind words an owning organization's name must hold (PIPE-ward-boundaries). */
const GOVERNMENT_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'village',
  'county',
  'borough',
]);

/** Licence terms that ask for more than naming the publisher (share-alike, a set notice text). */
const RESTRICTIVE_LICENCE: readonly RegExp[] = [
  /share[\s-]*alike/i,
  /\bcc[\s-]*by[\s-]*(nc[\s-]*)?sa\b/i,
  /\bodbl\b/i,
  /open\s+database\s+licen[cs]e/i,
  /\bgpl\b/i,
  /copyleft/i,
  /non[\s-]*commercial/i,
  /\bcc[\s-]*by[\s-]*nc\b/i,
  /no[\s-]*deriv/i,
  /\bcc[\s-]*by[\s-]*(nc[\s-]*)?nd\b/i,
  /\b(include|reproduce|retain|display|reprint)\s+(this|the\s+following|the)\s+(notice|statement|text|disclaimer|credit\s+line)\b/i,
];

// ---------------------------------------------------------------------------------------------
// Names and hosts

/** The words a name key drops: the kind words of a unit's name, `of` and `the`. */
const DROPPED_WORDS: ReadonlySet<string> = new Set([...GOVERNMENT_WORDS, 'township', 'of', 'the']);

/**
 * A unit's or an organization's name as a key (PIPE-base-load step 10's `unitNameKey`): lower
 * case, `&` as `and`, every character outside `a-z`, `0-9` and space removed, the words `city`,
 * `town`, `village`, `township`, `county`, `borough`, `of` and `the` removed, spaces collapsed.
 */
export function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]/g, '')
    .split(' ')
    .filter((word) => word !== '' && !DROPPED_WORDS.has(word))
    .join(' ');
}

/** True when `text`, keyed, holds every word of `key` in order as whole words. */
function containsKey(text: string, key: string): boolean {
  return key !== '' && ` ${nameKey(text)} `.includes(` ${key} `);
}

function hostOf(url: string | null): string | null {
  if (url === null) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** True when `host` has the registrable domain of `website` (a unit's validated website). */
export function sameGovernmentHost(host: string, website: string | null): boolean {
  const siteHost = hostOf(website);
  if (siteHost === null) return false;
  // A locality name under a state's .us zone (fixture.ca.us) is itself the government's domain.
  const stripped = registrableDomain(siteHost);
  const domain = /^[a-z]{2}\.us$/.test(stripped) ? siteHost : stripped;
  if (SHARED_DOMAINS.has(domain) || !domain.includes('.')) return false;
  const layerHost = host.toLowerCase();
  return layerHost === domain || layerHost.endsWith(`.${domain}`);
}

/** True when the organization's name, keyed, contains `key` and the name holds a kind word. */
export function governmentOrganization(orgName: string, key: string): boolean {
  const words = orgName.toLowerCase().split(/[^a-z0-9]+/);
  return containsKey(orgName, key) && words.some((word) => GOVERNMENT_WORDS.has(word));
}

/** A licence or description as one line of plain text: tags removed, entities decoded. */
export function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .split('')
    .map((ch) => (ch.charCodeAt(0) <= 0x1f || ch.charCodeAt(0) === 0x7f ? ' ' : ch))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------------------------
// Candidates

/** A county, municipality or school unit of the state as discovery reads it. */
export type WardUnit = {
  readonly key: string; // census:<PID6>
  readonly kind: DiscoverKind;
  readonly name: string;
  readonly population: number | null;
  readonly censusActive: boolean | null;
  readonly unitTypeCode: number | null;
  readonly schoolLevel: string | null;
  /** FIPS_STATE + FIPS_COUNTY. */
  readonly countyGeoid: string | null;
  /** FIPS_STATE + FIPS_PLACE (municipalities). */
  readonly placeGeoid: string | null;
  /** The validated website (PIPE-base-load step 10). */
  readonly website: string | null;
};

function isDiscoverKind(kind: string): kind is DiscoverKind {
  return kind === 'city' || kind === 'county' || kind === 'school_district';
}

/** The state's counties, municipalities and school units from stage 1's jurisdictions and the listing. */
export function wardUnits(
  state: string,
  jurisdictions: readonly BJurisdiction[],
  listing: ReadonlyMap<string, ParsedListingRow>,
): WardUnit[] {
  const units: WardUnit[] = [];
  for (const jurisdiction of jurisdictions) {
    if (jurisdiction.state !== state || !isDiscoverKind(jurisdiction.kind)) continue;
    const listed =
      jurisdiction.census_id === null ? null : (listing.get(jurisdiction.census_id) ?? null);
    units.push({
      key: jurisdiction.source_key,
      kind: jurisdiction.kind,
      name: jurisdiction.name,
      population: jurisdiction.population,
      censusActive: jurisdiction.census_active,
      unitTypeCode:
        listed !== null && listed.tab === 'General Purpose' ? unitTypeCode(listed.unit_type) : null,
      schoolLevel: listed?.school_level_description ?? null,
      countyGeoid:
        listed !== null && listed.fips_county !== null
          ? `${listed.fips_state}${listed.fips_county}`
          : null,
      placeGeoid:
        listed !== null && listed.fips_place !== null
          ? `${listed.fips_state}${listed.fips_place}`
          : null,
      website: jurisdiction.website,
    });
  }
  return units;
}

/** One set of ward labels a layer must give exactly, with the prefixes a bare number may take. */
export type LabelSet = {
  readonly labels: readonly string[];
  readonly prefixes: readonly string[];
};

export type WardCandidate = {
  readonly state: string;
  readonly unitKey: string;
  readonly kind: DiscoverKind;
  /** The place GEOID of a municipality, the county GEOID of a county, null for a school unit. */
  readonly geoid: string | null;
  readonly name: string;
  readonly nameKey: string;
  readonly population: number;
  readonly website: string | null;
  /** The unit's county, for the publisher rule; null for a county itself. */
  readonly county: {
    readonly name: string;
    readonly nameKey: string;
    readonly website: string | null;
  } | null;
  /** The union of the seat entries' labels first, then each entry's own when there are several. */
  readonly labelSets: readonly LabelSet[];
};

/** A label with its last number (or its last single letter) removed, when that leaves a prefix. */
function labelPrefix(label: string): string | null {
  const match = /^(.*?\D)(\d+|[A-Z])$/.exec(label);
  return match?.[1] === undefined ? null : match[1];
}

function labelSet(labels: readonly string[]): LabelSet {
  const prefixes = new Set<string>(['']);
  for (const label of labels) {
    const prefix = labelPrefix(label);
    if (prefix !== null) prefixes.add(prefix);
  }
  return { labels, prefixes: [...prefixes].sort() };
}

/** The labels an entry gives (`label_pattern` for n = 1..district_count), null when it gives none. */
function entryLabels(entry: OfficeEntry): string[] | null {
  const { arrangement, district_count: count, label_pattern: pattern } = entry.seats;
  if (
    (arrangement !== 'by_district' && arrangement !== 'mixed') ||
    count === null ||
    pattern === null
  ) {
    return null;
  }
  const labels: string[] = [];
  try {
    for (let n = 1; n <= count.value; n += 1) labels.push(fillLabel(pattern, n));
  } catch (error) {
    if (error instanceof TitleError) return null;
    throw error;
  }
  return labels;
}

function setKey(labels: readonly string[]): string {
  return labels.map(kebab).sort().join('|');
}

function seatLabelSets(
  type: GovernmentType,
  typeIndex: number,
  kind: DiscoverKind,
  unit: WardUnit,
): LabelSet[] {
  const perEntry: string[][] = [];
  type.offices.forEach((entry, i) => {
    if (entry.office_type !== SEAT_OFFICE_TYPE[kind] || entry.placeholder === true) return;
    const path = `government_types.${String(typeIndex)}.offices.${String(i)}`;
    if (!appliesTo(entry, path, unit.name, unit.population, unit.key, [unit.placeGeoid])) return;
    const labels = entryLabels(entry);
    if (labels !== null && labels.length > 0) perEntry.push(labels);
  });
  if (perEntry.length === 0) return [];
  const union: string[] = [];
  const seen = new Set<string>();
  for (const label of perEntry.flat()) {
    if (!seen.has(kebab(label))) {
      seen.add(kebab(label));
      union.push(label);
    }
  }
  const sets: LabelSet[] = [];
  const keys = new Set<string>();
  for (const labels of [union, ...(perEntry.length > 1 ? perEntry : [])]) {
    const key = setKey(labels);
    if (!keys.has(key)) {
      keys.add(key);
      sets.push(labelSet(labels));
    }
  }
  return sets;
}

/**
 * The units to search, largest first (PIPE-ward-boundaries): municipalities (and, when asked, counties and school
 * units) of 10,000 people or more, active in the listing, whose matched government type has a
 * seat entry elected by district or ward (`by_district` or `mixed`) that applies to the unit.
 */
export function wardCandidates(
  state: string,
  template: Pick<StateTemplate, 'government_types'>,
  listing: readonly WardUnit[],
  kinds: readonly DiscoverKind[] = ['city'],
): WardCandidate[] {
  const counties = new Map<string, WardUnit>();
  for (const unit of listing) {
    if (unit.kind === 'county' && unit.countyGeoid !== null) counties.set(unit.countyGeoid, unit);
  }
  const out: WardCandidate[] = [];
  for (const unit of listing) {
    if (!kinds.includes(unit.kind) || unit.censusActive === false) continue;
    if (unit.population === null || unit.population < WARD_MIN_POPULATION) continue;
    const geoid =
      unit.kind === 'city' ? unit.placeGeoid : unit.kind === 'county' ? unit.countyGeoid : null;
    if (unit.kind !== 'school_district' && geoid === null) continue;
    const typeIndex = governmentTypeIndex(template.government_types, unit);
    const type = template.government_types[typeIndex];
    if (type === undefined || !type.elected.value) continue;
    const labelSets = seatLabelSets(type, typeIndex, unit.kind, unit);
    if (labelSets.length === 0) continue;
    const county =
      unit.kind === 'county' || unit.countyGeoid === null
        ? null
        : (counties.get(unit.countyGeoid) ?? null);
    out.push({
      state,
      unitKey: unit.key,
      kind: unit.kind,
      geoid,
      name: unit.name,
      nameKey: nameKey(unit.name),
      population: unit.population,
      website: unit.website,
      county:
        county === null
          ? null
          : { name: county.name, nameKey: nameKey(county.name), website: county.website },
      labelSets,
    });
  }
  out.sort((a, b) => b.population - a.population || byteOrder(a.unitKey, b.unitKey));
  return out;
}

/** PIPE-expand step 1: the first government type of the unit's kind whose narrowing holds. */
function governmentTypeIndex(types: readonly GovernmentType[], unit: WardUnit): number {
  return types.findIndex(
    (type) =>
      type.kind === unit.kind &&
      (type.unit_type_codes === null ||
        (unit.unitTypeCode !== null && type.unit_type_codes.includes(unit.unitTypeCode))) &&
      (type.school_levels === null ||
        (unit.schoolLevel !== null && type.school_levels.includes(unit.schoolLevel))),
  );
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

// ---------------------------------------------------------------------------------------------
// The registration rules

/** One layer a catalog search found, with what its metadata and GeoJSON said. */
export type DiscoveredLayer = {
  readonly source: 'arcgis' | 'socrata';
  readonly title: string;
  /** The GeoJSON download the register entry names. */
  readonly url: string;
  /** The features the layer's metadata counts; null when it could not say. */
  readonly featureCount: number | null;
  /** The layer's field names, in its order. */
  readonly fields: readonly string[];
  /** The downloaded GeoJSON; null when it was not downloaded. */
  readonly geojson: unknown;
  /** The ArcGIS item's owning organization name; null when not read (Socrata, or a government host). */
  readonly orgName: string | null;
  /** The layer's licence as stated, in plain text; null when it states none. */
  readonly licence: string | null;
};

export type AcceptResult =
  | { readonly ok: true; readonly entry: BoundarySource }
  | { readonly ok: false; readonly rule: string };

type FeatureProps = Readonly<Record<string, unknown>>;

function featureProperties(geojson: unknown): FeatureProps[] | null {
  if (typeof geojson !== 'object' || geojson === null) return null;
  const features = (geojson as { features?: unknown }).features;
  if (!Array.isArray(features)) return null;
  const out: FeatureProps[] = [];
  for (const feature of features as unknown[]) {
    const properties =
      typeof feature === 'object' && feature !== null
        ? (feature as { properties?: unknown }).properties
        : null;
    if (typeof properties !== 'object' || properties === null) return null;
    out.push(properties as FeatureProps);
  }
  return out;
}

/** Row-number and key fields a GIS layer adds; their values are never ward labels. */
const ID_FIELD = /^(objectid|object_id|fid|oid|gid|id|globalid|esri_oid|shape(_.*)?)$/i;

/**
 * The field and prefix whose labels are exactly the set's (as kebab forms, one feature each). A
 * field that writes the labels whole wins over one that needs a prefix; when two fields give the
 * features different labels, no field is chosen.
 */
function labelMatch(
  features: readonly FeatureProps[],
  fields: readonly string[],
  set: LabelSet,
): { field: string; prefix: string } | null {
  const wanted = new Set(set.labels.map(kebab));
  const matches: { field: string; prefix: string; assignment: string }[] = [];
  for (const field of fields) {
    if (ID_FIELD.test(field)) continue;
    for (const prefix of set.prefixes) {
      const got: string[] = [];
      for (const properties of features) {
        const value = properties[field];
        if (typeof value !== 'string' && typeof value !== 'number') break;
        const label = kebab(`${prefix}${String(value).trim()}`);
        if (label === '' || got.includes(label) || !wanted.has(label)) break;
        got.push(label);
      }
      if (got.length === features.length && got.length === wanted.size) {
        matches.push({ field, prefix, assignment: got.join('|') });
      }
    }
  }
  const whole = matches.filter((match) => match.prefix === '');
  const chosen = whole.length > 0 ? whole : matches;
  const [first] = chosen;
  if (first === undefined || chosen.some((match) => match.assignment !== first.assignment)) {
    return null;
  }
  return { field: first.field, prefix: first.prefix };
}

/** The register key: `<st>-<the unit's name key>-<kind words>`. */
export function entryKey(city: Pick<WardCandidate, 'state' | 'nameKey' | 'kind'>): string {
  return `${city.state.toLowerCase()}-${kebab(city.nameKey)}-${KEY_SUFFIX[city.kind]}`.slice(
    0,
    100,
  );
}

/**
 * PIPE-ward-boundaries' registration rules, in order: `count` (the metadata's feature count is the number of the
 * unit's ward labels), `labels` (one field, with or without the labels' own prefix, gives every
 * feature one of the template's labels, each once), `publisher` (the layer's host has the
 * registrable domain of the unit's or its county's validated website, or the ArcGIS item's
 * owning organization is that government by name), `licence` (no share-alike, no set notice).
 */
export function acceptLayer(
  layer: DiscoveredLayer,
  city: WardCandidate,
  retrievedOn: string,
): AcceptResult {
  const sets = city.labelSets.filter((set) => set.labels.length === layer.featureCount);
  if (sets.length === 0) return { ok: false, rule: 'count' };
  const features = featureProperties(layer.geojson);
  if (features === null || features.length !== layer.featureCount) {
    return { ok: false, rule: 'count' };
  }
  const fields = layer.fields.length > 0 ? layer.fields : Object.keys(features[0] ?? {});
  let label: { field: string; prefix: string } | null = null;
  for (const set of sets) {
    label = labelMatch(features, fields, set);
    if (label !== null) break;
  }
  if (label === null) return { ok: false, rule: 'labels' };
  const publisher = publisherOf(layer, city);
  if (publisher === null) return { ok: false, rule: 'publisher' };
  const licence = layer.licence === null ? null : plainText(layer.licence);
  if (licence !== null && licence !== '') {
    if (licence.length > LICENCE_MAX || RESTRICTIVE_LICENCE.some((re) => re.test(licence))) {
      return { ok: false, rule: 'licence' };
    }
  }
  const entry: BoundarySource = {
    key: entryKey(city),
    place_geoid: city.geoid ?? '',
    url: layer.url,
    publisher: publisher.slice(0, 200),
    licence_text: licence === null || licence === '' ? NO_LICENCE_TEXT : licence,
    retrieved_on: retrievedOn,
    label_field: label.field,
    ...(label.prefix === '' ? {} : { label_prefix: label.prefix }),
    format: 'geojson',
  };
  return { ok: true, entry };
}

/** The government that publishes the layer by the publisher rule, or null when neither test holds. */
function publisherOf(layer: DiscoveredLayer, city: WardCandidate): string | null {
  const host = hostOf(layer.url);
  if (host !== null) {
    if (sameGovernmentHost(host, city.website)) return city.name;
    if (city.county !== null && sameGovernmentHost(host, city.county.website)) {
      return city.county.name;
    }
  }
  if (layer.source === 'arcgis' && layer.orgName !== null) {
    if (
      governmentOrganization(layer.orgName, city.nameKey) ||
      (city.county !== null && governmentOrganization(layer.orgName, city.county.nameKey))
    ) {
      return plainText(layer.orgName);
    }
  }
  return null;
}

/** True when the layer's host alone passes the publisher rule, so no organization is read. */
function hostPasses(url: string, city: WardCandidate): boolean {
  const host = hostOf(url);
  return (
    host !== null &&
    (sameGovernmentHost(host, city.website) ||
      (city.county !== null && sameGovernmentHost(host, city.county.website)))
  );
}

// ---------------------------------------------------------------------------------------------
// Requests

/** A host the crawl policy refused for the day: the candidates after it wait for the next run. */
class CappedError extends Error {
  override readonly name = 'CappedError';
}

/** A request that gave no usable answer; `reason` names why. */
class UnreadableError extends Error {
  override readonly name = 'UnreadableError';
  readonly reason: string;

  constructor(reason: string) {
    super(`unreadable: ${reason}`);
    this.reason = reason;
  }
}

async function readAll(body: Readable, max: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let total = 0;
  for await (const chunk of body) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    total += part.length;
    if (total > max) throw new UnreadableError('too_large');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** One `api` request through the fetcher's policy, read as JSON; the body is never cached. */
async function getJson(
  ctx: Pick<RunContext, 'fetcher'>,
  url: string,
  maxBytes: number,
): Promise<unknown> {
  const read: { bytes: Buffer | null } = { bytes: null };
  const result = await ctx.fetcher.stream(
    { url, class: 'api', headers: { Accept: 'application/json' }, maxBytes },
    async (body) => {
      read.bytes = await readAll(body, maxBytes);
      return 'done';
    },
  );
  if (result.kind === 'disallowed' && result.reason === 'daily_cap') {
    throw new CappedError(url);
  }
  if (result.kind !== 'streamed') {
    throw new UnreadableError(
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  if (result.status !== 200 || read.bytes === null) throw new UnreadableError('http_status');
  try {
    return JSON.parse(read.bytes.toString('utf8')) as unknown;
  } catch {
    throw new UnreadableError('not_json');
  }
}

function safeHttps(url: string): string | null {
  const upgraded = url
    .trim()
    .replace(/^http:\/\//i, 'https://')
    .replace(/\/+$/, '');
  return SafeUrlSchema.safeParse(upgraded).success ? upgraded : null;
}

const ArcgisSearchSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      title: z.string().nullish(),
      type: z.string().nullish(),
      url: z.string().nullish(),
      orgId: z.string().nullish(),
      licenseInfo: z.string().nullish(),
    }),
  ),
});

const ServiceSchema = z.object({
  layers: z.array(z.object({ id: z.int().min(0), geometryType: z.string().nullish() })).nullish(),
});

const LayerQuerySchema = z.object({
  fields: z.array(z.object({ name: z.string() })).nullish(),
  features: z.array(z.object({ attributes: z.record(z.string(), z.unknown()).nullish() })),
  exceededTransferLimit: z.boolean().nullish(),
});

const PortalSchema = z.object({ name: z.string().min(1) });

/** The ArcGIS Online search of one unit (PIPE-ward-boundaries' query). */
export function arcgisSearchUrl(city: Pick<WardCandidate, 'nameKey' | 'kind'>): string {
  const q = `${city.nameKey} ${SEARCH_WORDS[city.kind]} type:"Feature Service"`;
  return `${ARCGIS_SEARCH}?${new URLSearchParams({ q, f: 'json' }).toString()}`;
}

/** The Socrata catalog query of one unit, maps only. */
export function socrataSearchUrl(city: Pick<WardCandidate, 'nameKey' | 'kind'>): string {
  const q = `${city.nameKey} ${SEARCH_WORDS[city.kind]}`;
  return `${SOCRATA_CATALOG}?${new URLSearchParams({ q, only: 'maps' }).toString()}`;
}

const LAYER_URL = /\/(FeatureServer|MapServer)\/(\d+)$/i;
const SERVICE_URL = /\/(FeatureServer|MapServer)$/i;

/** The polygon layer URLs an item names: its own layer, or its service's layers. */
async function itemLayers(ctx: Pick<RunContext, 'fetcher'>, url: string): Promise<string[]> {
  if (LAYER_URL.test(url)) return [url];
  if (!SERVICE_URL.test(url)) return [];
  const parsed = ServiceSchema.safeParse(await getJson(ctx, `${url}?f=json`, META_MAX_BYTES));
  if (!parsed.success) throw new UnreadableError('invalid_service');
  return (parsed.data.layers ?? [])
    .filter((layer) => layer.geometryType == null || layer.geometryType === 'esriGeometryPolygon')
    .slice(0, SERVICE_LAYERS_MAX)
    .map((layer) => `${url}/${String(layer.id)}`);
}

/** Candidate layers before their download: where to read them and what the catalog said. */
type Found = {
  readonly source: 'arcgis' | 'socrata';
  readonly title: string;
  readonly metaUrl: string;
  readonly url: string;
  readonly orgId: string | null;
  readonly fields: readonly string[];
  readonly licence: string | null;
};

async function arcgisFound(
  ctx: Pick<RunContext, 'fetcher'>,
  city: WardCandidate,
): Promise<Found[]> {
  const parsed = ArcgisSearchSchema.safeParse(
    await getJson(ctx, arcgisSearchUrl(city), META_MAX_BYTES),
  );
  if (!parsed.success) throw new UnreadableError('invalid_search');
  const found: Found[] = [];
  for (const item of parsed.data.results) {
    if (item.type !== 'Feature Service' && item.type !== 'Map Service') continue;
    const url = item.url == null ? null : safeHttps(item.url);
    if (url === null) continue;
    let layers: string[];
    try {
      layers = await itemLayers(ctx, url);
    } catch (error) {
      if (error instanceof UnreadableError) continue;
      throw error;
    }
    for (const layer of layers) {
      found.push({
        source: 'arcgis',
        title: item.title ?? item.id,
        metaUrl: `${layer}/query?where=1%3D1&outFields=*&returnGeometry=false&f=json`,
        url: `${layer}/query?where=1%3D1&outFields=*&f=geojson`,
        orgId: item.orgId ?? null,
        fields: [],
        licence: item.licenseInfo ?? null,
      });
    }
  }
  return found;
}

async function socrataFound(
  ctx: Pick<RunContext, 'fetcher'>,
  city: WardCandidate,
): Promise<Found[]> {
  const results = parseCatalogPage(await getJson(ctx, socrataSearchUrl(city), META_MAX_BYTES));
  return results.map((result) => ({
    source: 'socrata' as const,
    title: result.name,
    metaUrl: `https://${result.domain}/resource/${result.datasetId}.json?$select=count(*)`,
    url: `https://${result.domain}/resource/${result.datasetId}.geojson`,
    orgId: null,
    fields: result.columns.map((column) => column.field).filter((field) => field !== ''),
    licence: result.licence,
  }));
}

/** The metadata's feature count and fields. */
async function layerMeta(
  ctx: Pick<RunContext, 'fetcher'>,
  found: Found,
): Promise<{ count: number | null; fields: readonly string[] }> {
  const json = await getJson(ctx, found.metaUrl, META_MAX_BYTES);
  if (found.source === 'arcgis') {
    const parsed = LayerQuerySchema.safeParse(json);
    if (!parsed.success) throw new UnreadableError('invalid_metadata');
    return {
      count: parsed.data.exceededTransferLimit === true ? null : parsed.data.features.length,
      fields: (parsed.data.fields ?? []).map((field) => field.name),
    };
  }
  const first: unknown = Array.isArray(json) ? (json[0] as unknown) : null;
  const value: unknown =
    typeof first === 'object' && first !== null
      ? Object.values(first as Readonly<Record<string, unknown>>)[0]
      : undefined;
  const count = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return { count: Number.isInteger(count) && count >= 0 ? count : null, fields: found.fields };
}

// ---------------------------------------------------------------------------------------------
// The run

/** One line of reports/wards/<ST>.ndjson.gz: a candidate layer that was not registered, and why. */
export type WardReportRow = {
  readonly state: string;
  readonly unit_key: string;
  readonly kind: DiscoverKind;
  readonly geoid: string | null;
  readonly name: string;
  readonly population: number;
  readonly source: 'arcgis' | 'socrata' | null;
  readonly layer_url: string | null;
  /**
   * `count`, `labels`, `publisher`, `licence` (the registration rules); `unreadable` (a request gave no usable
   * answer, `detail` says why); `no_layer` (neither catalog found one); `registered` (the place
   * already has an entry); `daily_cap` (the host's daily cap was reached: the next run searches
   * it); `register_key` (accepted, but the register holds only municipalities' layers).
   */
  readonly rule: string;
  readonly detail: string | null;
};

export type WardDiscovery = {
  /** The entries to add to data/boundary_sources.yaml, sorted by `place_geoid`. */
  readonly accepted: readonly BoundarySource[];
  /** The report of the pass: the rows of the candidates it skipped as searched, then this run's. */
  readonly report: readonly WardReportRow[];
  readonly reportKey: string;
  /** The unit keys this run searched to the end, in search order (a candidate a daily cap or the deadline cut short is not one). */
  readonly searched: readonly string[];
  /** True when the deadline came before every candidate was searched. */
  readonly stopped: boolean;
};

/** `reports/wards/<ST>.ndjson.gz`. */
export function wardReportKey(state: string): string {
  if (!/^[A-Z]{2}$/.test(state)) throw new RangeError('not a state code');
  return `reports/wards/${state}.ndjson.gz`;
}

/** `reports/wards/<ST>.journal.json`. */
export function wardJournalKey(state: string): string {
  if (!/^[A-Z]{2}$/.test(state)) throw new RangeError('not a state code');
  return `reports/wards/${state}.journal.json`;
}

/** The most unit keys and layers a journal holds: far more candidates than any state has. */
const JOURNAL_MAX = 20_000;

/**
 * A state's discovery across runs. A pass searches every candidate once, over as many runs as its
 * deadlines need; `searched` holds the unit keys the pass has searched, and `complete` that it has
 * searched them all, so the next run starts a new pass. `accepted` keeps every layer any pass
 * accepted: a run in a fresh checkout registers them again before it searches, so a layer found
 * once is never lost to a register file that was not committed.
 */
export const WardJournalSchema = z.strictObject({
  state: z.string().regex(/^[A-Z]{2}$/),
  pass_started: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  complete: z.boolean(),
  searched: z.array(z.string().min(1).max(80)).max(JOURNAL_MAX),
  accepted: z.array(BoundarySourceSchema).max(JOURNAL_MAX),
});
export type WardJournal = z.infer<typeof WardJournalSchema>;

/** The state's journal; null when there is none, or when it cannot be read (the next pass starts afresh). */
export async function readWardJournal(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  state: string,
): Promise<WardJournal | null> {
  try {
    const journal = await ctx.bucket.getJson(wardJournalKey(state), WardJournalSchema);
    return journal?.state === state ? journal : null;
  } catch (error) {
    if (!(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('wards.journal_unreadable', { state });
    return null;
  }
}

/**
 * The journal after a run: the pass goes on unless the last one was complete, the run's searched
 * units are added to it, and the run's accepted layers join the kept ones (a place keeps its
 * first layer).
 */
export function nextWardJournal(
  previous: WardJournal | null,
  run: {
    readonly state: string;
    readonly today: string;
    readonly candidates: readonly Pick<WardCandidate, 'unitKey'>[];
    readonly searched: readonly string[];
    readonly accepted: readonly BoundarySource[];
  },
): WardJournal {
  const resumed = previous !== null && !previous.complete;
  const searched = [...new Set([...(resumed ? previous.searched : []), ...run.searched])];
  const done = new Set(searched);
  const accepted = [...(previous?.accepted ?? [])];
  const places = new Set(
    accepted
      .map((entry) => entry.place_geoid)
      .filter((geoid): geoid is string => geoid !== undefined),
  );
  for (const entry of run.accepted) {
    if (entry.place_geoid !== undefined) {
      if (places.has(entry.place_geoid)) continue;
      places.add(entry.place_geoid);
    }
    accepted.push(entry);
  }
  return {
    state: run.state,
    pass_started: resumed ? previous.pass_started : run.today,
    complete: run.candidates.every((candidate) => done.has(candidate.unitKey)),
    searched,
    accepted: accepted.sort(
      (a, b) => byteOrder(a.place_geoid ?? '', b.place_geoid ?? '') || byteOrder(a.key, b.key),
    ),
  };
}

const WardReportRowSchema: z.ZodType<WardReportRow> = z.strictObject({
  state: z.string(),
  unit_key: z.string(),
  kind: z.enum(['city', 'county', 'school_district']),
  geoid: z.string().nullable(),
  name: z.string(),
  population: z.number(),
  source: z.enum(['arcgis', 'socrata']).nullable(),
  layer_url: z.string().nullable(),
  rule: z.string(),
  detail: z.string().nullable(),
});

/** The rows of the state's last report; none when there is no report or it cannot be read. */
export async function readWardReport(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  state: string,
): Promise<WardReportRow[]> {
  const stored = await ctx.bucket.getStream(wardReportKey(state));
  if (stored === null) return [];
  const rows: WardReportRow[] = [];
  try {
    for await (const row of readNdjsonGz(stored.body, WardReportRowSchema)) rows.push(row);
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    ctx.log.warn('wards.report_unreadable', { state, error: error.name });
    return [];
  }
  return rows;
}

/**
 * Searches both catalogs for each candidate, largest first, and checks each layer found by the
 * registration rules; the first layer that passes every rule is the unit's. A place that already
 * has an entry is not searched. When a catalog's daily cap is reached, the candidates after it are
 * searched in the other catalog only, and when both are capped they are listed `daily_cap`.
 * A candidate in `skip` was searched by an earlier run of the pass: it is not searched again and
 * its rows of `previousReport` are kept. No candidate or layer request starts once `clock()` has
 * reached `deadline`; a candidate the deadline cuts short leaves no row and is not searched.
 */
export async function discoverWards(
  ctx: Pick<RunContext, 'fetcher' | 'bucket' | 'log' | 'today'>,
  input: {
    readonly state: string;
    readonly candidates: readonly WardCandidate[];
    readonly registered: readonly BoundarySource[];
    readonly skip?: ReadonlySet<string>;
    readonly previousReport?: readonly WardReportRow[];
    /** Milliseconds since the epoch; null or absent for no deadline. */
    readonly deadline?: number | null;
    readonly clock?: () => number;
  },
): Promise<WardDiscovery> {
  const registeredPlaces = new Set(
    input.registered
      .map((entry) => entry.place_geoid)
      .filter((geoid): geoid is string => geoid !== undefined),
  );
  const usedKeys = new Set(input.registered.map((entry) => entry.key));
  const orgNames = new Map<string, string | null>();
  const capped = { arcgis: false, socrata: false };
  const accepted: BoundarySource[] = [];
  const skip = input.skip ?? new Set<string>();
  const report: WardReportRow[] = (input.previousReport ?? []).filter((row) =>
    skip.has(row.unit_key),
  );
  const searched: string[] = [];
  const clock = input.clock ?? Date.now;
  const deadline = input.deadline ?? null;
  const late = (): boolean => deadline !== null && clock() >= deadline;
  let stopped = false;

  for (const city of input.candidates) {
    if (skip.has(city.unitKey)) continue;
    if (late()) {
      stopped = true;
      break;
    }
    const rowsBefore = report.length;
    const acceptedBefore = accepted.length;
    let cut = false;
    const row = (
      rule: string,
      layer: { source: 'arcgis' | 'socrata'; url: string } | null,
      detail: string | null = null,
    ): void => {
      report.push({
        state: input.state,
        unit_key: city.unitKey,
        kind: city.kind,
        geoid: city.geoid,
        name: city.name,
        population: city.population,
        source: layer?.source ?? null,
        layer_url: layer?.url ?? null,
        rule,
        detail,
      });
    };
    if (city.kind === 'city' && city.geoid !== null && registeredPlaces.has(city.geoid)) {
      row('registered', null);
      searched.push(city.unitKey);
      continue;
    }
    if (capped.arcgis && capped.socrata) {
      row('daily_cap', null);
      continue;
    }
    const found: Found[] = [];
    for (const source of ['arcgis', 'socrata'] as const) {
      if (capped[source]) continue;
      try {
        const layers =
          source === 'arcgis' ? await arcgisFound(ctx, city) : await socrataFound(ctx, city);
        for (const layer of layers) {
          if (!found.some((other) => other.url === layer.url)) found.push(layer);
        }
      } catch (error) {
        if (error instanceof CappedError) {
          capped[source] = true;
          row('daily_cap', { source, url: source === 'arcgis' ? ARCGIS_SEARCH : SOCRATA_CATALOG });
        } else if (error instanceof UnreadableError) {
          row('unreadable', null, `${source}:${error.reason}`);
        } else {
          throw error;
        }
      }
    }
    if (found.length === 0) {
      if (!report.slice(rowsBefore).some((r) => r.unit_key === city.unitKey)) {
        row('no_layer', null);
      }
      if (!report.slice(rowsBefore).some((r) => r.rule === 'daily_cap')) {
        searched.push(city.unitKey);
      }
      continue;
    }
    let done = false;
    for (const layer of found) {
      if (done) break;
      if (late()) {
        cut = true;
        break;
      }
      try {
        const meta = await layerMeta(ctx, layer);
        if (!city.labelSets.some((set) => set.labels.length === meta.count)) {
          row('count', layer, meta.count === null ? 'not counted' : String(meta.count));
          continue;
        }
        const geojson = await getJson(ctx, layer.url, WARD_MAX_BYTES);
        let orgName: string | null = null;
        if (layer.source === 'arcgis' && layer.orgId !== null && !hostPasses(layer.url, city)) {
          orgName = await organizationName(ctx, layer.orgId, orgNames);
        }
        const result = acceptLayer(
          {
            source: layer.source,
            title: layer.title,
            url: layer.url,
            featureCount: meta.count,
            fields: meta.fields,
            geojson,
            orgName,
            licence: layer.licence,
          },
          city,
          ctx.today,
        );
        if (!result.ok) {
          row(result.rule, layer);
          continue;
        }
        done = true;
        const parsed = BoundarySourceSchema.safeParse(result.entry);
        if (!parsed.success || city.kind !== 'city') {
          row('register_key', layer);
          continue;
        }
        let entry = parsed.data;
        if (usedKeys.has(entry.key) && entry.place_geoid !== undefined) {
          entry = { ...entry, key: `${entry.key}-${entry.place_geoid}` };
        }
        usedKeys.add(entry.key);
        accepted.push(entry);
      } catch (error) {
        if (error instanceof CappedError) {
          row('daily_cap', layer);
        } else if (error instanceof UnreadableError) {
          row('unreadable', layer, error.reason);
        } else {
          throw error;
        }
      }
    }
    if (cut) {
      // The deadline came within the candidate: the next run searches it whole.
      report.splice(rowsBefore);
      for (const entry of accepted.splice(acceptedBefore)) usedKeys.delete(entry.key);
      stopped = true;
      break;
    }
    if (!report.slice(rowsBefore).some((r) => r.rule === 'daily_cap')) {
      searched.push(city.unitKey);
    }
  }

  accepted.sort(
    (a, b) => byteOrder(a.place_geoid ?? '', b.place_geoid ?? '') || byteOrder(a.key, b.key),
  );
  const reportKey = wardReportKey(input.state);
  await ctx.bucket.putBytes(reportKey, encodeNdjsonGz(report), 'application/x-ndjson');
  ctx.log.info('wards.discovered', {
    state: input.state,
    candidates: input.candidates.length,
    searched: searched.length,
    skipped: input.candidates.filter((city) => skip.has(city.unitKey)).length,
    accepted: accepted.length,
    rejected: report.length,
    stopped,
  });
  return { accepted, report, reportKey, searched, stopped };
}

/** The owning organization's name, one portal request per organization a run. */
async function organizationName(
  ctx: Pick<RunContext, 'fetcher'>,
  orgId: string,
  cache: Map<string, string | null>,
): Promise<string | null> {
  if (!/^[A-Za-z0-9]{1,40}$/.test(orgId)) return null;
  if (!cache.has(orgId)) {
    let name: string | null = null;
    try {
      const parsed = PortalSchema.safeParse(
        await getJson(ctx, `${ARCGIS_PORTALS}/${orgId}?f=json`, META_MAX_BYTES),
      );
      name = parsed.success ? parsed.data.name : null;
    } catch (error) {
      if (!(error instanceof UnreadableError)) throw error;
    }
    cache.set(orgId, name);
  }
  return cache.get(orgId) ?? null;
}
