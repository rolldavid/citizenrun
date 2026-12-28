// VEST 2020 precinct results with shapes (PIPE-lean; D-323; CTL-81), from the Harvard Dataverse:
// the state's zipped shapefile, found through the dataset's metadata and downloaded through
// ensureDatasetFile. Only the two presidential vote fields and the shape of each precinct are read.
// The Dataverse helpers here also serve the MEDSL county presidential returns.
import { createHash } from 'node:crypto';
import mapshaper from 'mapshaper';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import type { FetchResult } from '../lib/fetch/types.ts';
import type { RunContext } from '../lib/runner.ts';
import { multiPolygonToWkb, toHex } from '../lib/wkb.ts';
import type { Position } from '../lib/wkb.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import {
  EDITION_FILES_DIR,
  EDITION_RECORD_FILE,
  datasetTempFile,
  ensureDatasetFile,
  readEditionRecord,
  rememberEditionRecord,
} from './dataset.ts';

export const SOURCE_IDS = ['vest'] as const;

export const VEST_DATASET = 'vest';
export const VEST_DOI = 'doi:10.7910/DVN/K7760H';
export const VEST_SOURCE_URL = 'https://doi.org/10.7910/DVN/K7760H';
export const DATAVERSE_URL = 'https://dataverse.harvard.edu';

const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04] as const;
const HEAD_BYTES = 4096;
/** The largest state files are well above the fetcher's default dataset limit. */
const DATAVERSE_MAX_BYTES = 2_000_000_000;
const DETAIL_CHARS = 300;
const PID_DIGITS = 6;
const DEM_FIELD = /^G20PRED/;
const REP_FIELD = /^G20PRER/;
const SHAPEFILE_PARTS = ['shp', 'shx', 'dbf', 'prj', 'cpg'] as const;
const REQUIRED_PARTS: ReadonlySet<string> = new Set(['shp', 'shx', 'dbf']);
const MIN_RING_POINTS = 4;

// --- the Dataverse ---

export type DataverseFileEntry = {
  readonly id: number;
  /** The name the Dataverse serves; an ingested table is served as `.tab`. */
  readonly name: string;
  /** The uploaded file's name when the Dataverse ingested it, else null. */
  readonly originalName: string | null;
  /** The MD5 of the uploaded file, or null when the metadata gives none. */
  readonly md5: string | null;
};

export type DataverseRelease = {
  readonly doi: string;
  /** The release date of the dataset's latest version, `YYYY-MM-DD`: the edition. */
  readonly releaseDate: string;
  readonly version: string;
  /** True when the dataset asks for a guestbook answer before a file is downloaded. */
  readonly guestbook: boolean;
  readonly files: readonly DataverseFileEntry[];
};

const DataverseDatasetSchema = z.looseObject({
  data: z.looseObject({
    guestbookId: z.int().nullable().optional(),
    latestVersion: z.looseObject({
      releaseTime: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
      versionNumber: z.int().min(0).optional(),
      versionMinorNumber: z.int().min(0).optional(),
      files: z.array(
        z.looseObject({
          dataFile: z.looseObject({
            id: z.int().min(1),
            filename: z.string().min(1).max(300),
            originalFileName: z.string().min(1).max(300).optional(),
            md5: z.string().optional(),
            checksum: z.looseObject({ type: z.string(), value: z.string() }).optional(),
          }),
        }),
      ),
    }),
  }),
});

/** A Dataverse request that did not answer with the expected body; the reason is a short code. */
export class DataverseRequestError extends Error {
  override readonly name = 'DataverseRequestError';
  readonly reason: string;

  constructor(reason: string) {
    super(`a Dataverse request failed: ${reason}`);
    this.reason = reason;
  }
}

/** The metadata URL of a dataset, by its persistent id. */
export function dataverseMetadataUrl(doi: string): string {
  return `${DATAVERSE_URL}/api/datasets/:persistentId/?persistentId=${doi}`;
}

/** The DOI URL of a dataset, by its persistent id (`doi:10...`). */
export function doiUrl(doi: string): string {
  return `https://doi.org/${doi.replace(/^doi:/, '')}`;
}

/** The dataset's latest version from its metadata JSON; throws DataverseRequestError. */
export function parseDataverseRelease(doi: string, raw: unknown): DataverseRelease {
  const parsed = DataverseDatasetSchema.safeParse(raw);
  if (!parsed.success) {
    throw new DataverseRequestError('unexpected_json');
  }
  const version = parsed.data.data.latestVersion;
  return {
    doi,
    releaseDate: version.releaseTime.slice(0, 10),
    version: `${String(version.versionNumber ?? 0)}.${String(version.versionMinorNumber ?? 0)}`,
    guestbook: typeof parsed.data.data.guestbookId === 'number',
    files: version.files.map(({ dataFile }) => ({
      id: dataFile.id,
      name: dataFile.filename,
      originalName: dataFile.originalFileName ?? null,
      md5:
        dataFile.md5 ??
        (dataFile.checksum?.type.toUpperCase() === 'MD5' ? dataFile.checksum.value : null),
    })),
  };
}

function failureReason(result: Exclude<FetchResult, { kind: 'ok' }>): string {
  switch (result.kind) {
    case 'disallowed':
      return result.reason;
    case 'error':
      return result.reason;
    case 'challenge':
      return 'challenge';
    case 'not_modified':
      return 'not_modified';
  }
}

const releases = new WeakMap<RunContext, Map<string, Promise<DataverseRelease>>>();

/** A dataset's latest version, read once per run (an `api` request). */
export function dataverseRelease(ctx: RunContext, doi: string): Promise<DataverseRelease> {
  let perRun = releases.get(ctx);
  if (perRun === undefined) {
    perRun = new Map();
    releases.set(ctx, perRun);
  }
  const known = perRun.get(doi);
  if (known !== undefined) {
    return known;
  }
  const found = (async () => {
    const result = await ctx.fetcher.fetch({ url: dataverseMetadataUrl(doi), class: 'api' });
    if (result.kind !== 'ok') {
      throw new DataverseRequestError(failureReason(result));
    }
    const bytes = await ctx.bucket.getBytes(result.cacheKey);
    if (bytes === null) {
      throw new DataverseRequestError('not_cached');
    }
    let raw: unknown;
    try {
      raw = JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      throw new DataverseRequestError('not_json');
    }
    return parseDataverseRelease(doi, raw);
  })();
  found.catch(() => {
    perRun.delete(doi);
  });
  perRun.set(doi, found);
  return found;
}

/** True when the bytes start with the zip local-file signature. */
export function isZip(head: Uint8Array): boolean {
  return ZIP_SIGNATURE.every((byte, i) => head[i] === byte);
}

/**
 * The body check of a Dataverse download: the first bytes look like the file (`looksRight`) and,
 * when the metadata gives one, the MD5 equals it. A guestbook page fails it.
 */
export function bodyMatches(
  head: Uint8Array,
  md5: string,
  expectedMd5: string | null,
  looksRight: (head: Uint8Array) => boolean,
): boolean {
  return looksRight(head) && (expectedMd5 === null || md5 === expectedMd5.toLowerCase());
}

async function headOf(ctx: RunContext, key: string): Promise<Uint8Array> {
  const found = await ctx.bucket.getStream(key);
  if (found === null) {
    return new Uint8Array();
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of found.body as AsyncIterable<Buffer>) {
    chunks.push(chunk);
    size += chunk.byteLength;
    if (size >= HEAD_BYTES) {
      break;
    }
  }
  found.body.destroy();
  return new Uint8Array(Buffer.concat(chunks).subarray(0, HEAD_BYTES));
}

async function md5Of(ctx: RunContext, key: string): Promise<string> {
  const found = await ctx.bucket.getStream(key);
  if (found === null) {
    return '';
  }
  const hash = createHash('md5');
  for await (const chunk of found.body as AsyncIterable<Buffer>) {
    hash.update(chunk);
  }
  return hash.digest('hex');
}

export type DataverseDownload =
  | { readonly status: 'ok'; readonly key: string; readonly edition: string; readonly file: string }
  | { readonly status: 'needs_seed' | 'failed'; readonly detail: string };

/** The name a Dataverse file is stored under: the uploaded file's name when it was ingested. */
export function storedName(file: DataverseFileEntry): string {
  return file.originalName ?? file.name;
}

/** The access URL of a file: the uploaded original of an ingested table (D-922). */
export function accessUrl(file: DataverseFileEntry): string {
  const base = `${DATAVERSE_URL}/api/access/datafile/${String(file.id)}`;
  return file.originalName === null ? base : `${base}?format=original`;
}

/**
 * Downloads (or confirms) one file of a dataset's latest version into
 * `datasets/<dataset>/<release date>/<stored name>`. A file the owner seeded is read as it is. A
 * body that fails the check (a guestbook page) is deleted and `needs_seed`; on a dataset with a
 * guestbook, a refused request is `needs_seed` too (D-922), never filled in (D-331 rule 2).
 */
export async function downloadDataverseFile(
  ctx: RunContext,
  opts: {
    readonly dataset: string;
    readonly release: DataverseRelease;
    readonly file: DataverseFileEntry;
    readonly looksRight: (head: Uint8Array) => boolean;
  },
): Promise<DataverseDownload> {
  const edition = opts.release.releaseDate;
  const name = storedName(opts.file);
  const url = accessUrl(opts.file);
  const where = `file=${name};doi=${opts.release.doi};url=${url}`.slice(0, DETAIL_CHARS * 2);
  const record = await readEditionRecord(ctx, opts.dataset, edition);
  const seededKey = bucketKeys.dataset(opts.dataset, edition, name);
  if (
    record?.seeded === true &&
    record.files.some((entry) => entry.name === name) &&
    (await ctx.bucket.head(seededKey)) !== null
  ) {
    return { status: 'ok', key: seededKey, edition, file: name };
  }
  const got = await ensureDatasetFile(ctx, {
    dataset: opts.dataset,
    edition,
    url,
    file: name,
    sourceUrl: doiUrl(opts.release.doi),
    maxBytes: DATAVERSE_MAX_BYTES,
  });
  if ('needsSeed' in got) {
    return { status: 'needs_seed', detail: `not_the_file;${where}` };
  }
  if ('failed' in got) {
    return opts.release.guestbook && got.failed === 'http_status'
      ? { status: 'needs_seed', detail: `guestbook;${where}` }
      : { status: 'failed', detail: `${got.failed};${where}` };
  }
  const matches = bodyMatches(
    await headOf(ctx, got.key),
    await md5Of(ctx, got.key),
    opts.file.md5,
    opts.looksRight,
  );
  if (!matches) {
    await ctx.bucket.delete([got.key]);
    return { status: 'needs_seed', detail: `not_the_file;${where}` };
  }
  return { status: 'ok', key: got.key, edition, file: name };
}

// --- shapes ---

/** The `.shp`, `.shx`, `.dbf`, `.prj` and `.cpg` members of a zipped shapefile as mapshaper inputs. */
export async function shapefileInputs(
  zipPath: string,
): Promise<{ inputs: Record<string, Uint8Array | string> } | { missing: string }> {
  const names = (await listZip(zipPath)).map((entry) => entry.name);
  const shp = names.filter((name) => name.toLowerCase().endsWith('.shp'));
  const [only] = shp;
  if (only === undefined || shp.length !== 1) {
    return { missing: shp.length === 0 ? 'shp' : 'one_shp' };
  }
  const base = only.slice(0, -'.shp'.length).toLowerCase();
  const inputs: Record<string, Uint8Array | string> = {};
  for (const part of SHAPEFILE_PARTS) {
    const name = names.find((entry) => entry.toLowerCase() === `${base}.${part}`);
    if (name === undefined) {
      if (REQUIRED_PARTS.has(part) || part === 'prj') {
        return { missing: part };
      }
      continue;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of await openZipEntry(zipPath, name)) {
      chunks.push(chunk as Buffer);
    }
    // mapshaper reads the projection and code page files as text.
    inputs[`in.${part}`] =
      part === 'prj' || part === 'cpg'
        ? Buffer.concat(chunks).toString('latin1')
        : new Uint8Array(Buffer.concat(chunks));
  }
  return { inputs };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function position(value: unknown): Position | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const [x, y] = value as unknown[];
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
    ? [x, y]
    : null;
}

function ring(value: unknown): Position[] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const points: Position[] = [];
  for (const item of value as unknown[]) {
    const p = position(item);
    if (p === null) {
      return null;
    }
    points.push(p);
  }
  const first = points[0];
  const last = points[points.length - 1];
  return points.length >= MIN_RING_POINTS &&
    first !== undefined &&
    last !== undefined &&
    first[0] === last[0] &&
    first[1] === last[1]
    ? points
    : null;
}

/** A polygon's rings; a polygon whose outer ring is not a closed ring is dropped, as is a bad hole. */
function polygon(value: unknown): Position[][] | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const rings = (value as unknown[]).map(ring);
  const [outer] = rings;
  if (outer === undefined || outer === null) {
    return null;
  }
  return rings.filter((entry): entry is Position[] => entry !== null);
}

/** A GeoJSON Polygon, MultiPolygon or collection of them as polygons; empty for anything else. */
export function geoJsonPolygons(geometry: unknown): Position[][][] {
  if (!isRecord(geometry)) {
    return [];
  }
  const coordinates = geometry['coordinates'];
  switch (geometry['type']) {
    case 'Polygon': {
      const one = polygon(coordinates);
      return one === null ? [] : [one];
    }
    case 'MultiPolygon':
      return Array.isArray(coordinates)
        ? (coordinates as unknown[])
            .map(polygon)
            .filter((entry): entry is Position[][] => entry !== null)
        : [];
    case 'GeometryCollection': {
      const members = geometry['geometries'];
      return Array.isArray(members) ? (members as unknown[]).flatMap(geoJsonPolygons) : [];
    }
    default:
      return [];
  }
}

/** A GeoJSON geometry as hex WKB of a MultiPolygon (a Polygon as one part); '' when it has none. */
export function geometryWkbHex(geometry: unknown): string {
  const polygons = geoJsonPolygons(geometry);
  return polygons.length === 0 ? '' : toHex(multiPolygonToWkb(polygons));
}

/** The features of a GeoJSON FeatureCollection as properties and geometry. */
export function geoJsonFeatures(
  json: unknown,
): { properties: Record<string, unknown>; geometry: unknown }[] {
  if (!isRecord(json) || json['type'] !== 'FeatureCollection' || !Array.isArray(json['features'])) {
    return [];
  }
  return (json['features'] as unknown[]).map((feature) =>
    isRecord(feature)
      ? {
          properties: isRecord(feature['properties']) ? feature['properties'] : {},
          geometry: feature['geometry'],
        }
      : { properties: {}, geometry: null },
  );
}

/** Parses one mapshaper output file. */
export function outputJson(file: Uint8Array | string): unknown {
  return JSON.parse(
    typeof file === 'string' ? file : Buffer.from(file).toString('utf8'),
  ) as unknown;
}

// --- VEST ---

export type VestPrecinct = {
  readonly pid: string;
  readonly dem: number;
  readonly rep: number;
  readonly wkbHex: string;
};

export type VestState =
  | {
      readonly status: 'ok';
      readonly precincts: readonly VestPrecinct[];
      readonly totals: { dem: number; rep: number };
      readonly edition: string;
    }
  | {
      readonly status: 'needs_seed' | 'not_found' | 'failed' | 'columns' | 'votes';
      readonly detail: string;
    };

/** The one field matching ^G20PRED and the one matching ^G20PRER (PIPE-lean); not exactly one of each is an error. */
export function pickVoteFields(
  fields: readonly string[],
): { dem: string; rep: string } | { error: 'dem_count' | 'rep_count'; found: readonly string[] } {
  const dem = fields.filter((field) => DEM_FIELD.test(field));
  const rep = fields.filter((field) => REP_FIELD.test(field));
  if (dem.length !== 1 || dem[0] === undefined) {
    return { error: 'dem_count', found: dem };
  }
  if (rep.length !== 1 || rep[0] === undefined) {
    return { error: 'rep_count', found: rep };
  }
  return { dem: dem[0], rep: rep[0] };
}

/** A vote count: a finite number at least 0, or null. */
function voteValue(value: unknown): number | null {
  const number =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value.trim())
        : Number.NaN;
  return Number.isFinite(number) && number >= 0 ? number : null;
}

/** `p` and the feature's zero-based index padded to six digits (precinct names are not unique keys). */
export function precinctId(index: number): string {
  return `p${String(index).padStart(PID_DIGITS, '0')}`;
}

/**
 * The precincts of a state's features: the two vote fields of `pickVoteFields` and the shape, and
 * nothing else. A feature with no shape keeps its votes (wkbHex ''). Fields that are not one of
 * each are `columns`; a vote that is not a finite number at least 0 is `votes`, never 0.
 */
export function vestFromFeatures(
  features: readonly { properties: Readonly<Record<string, unknown>>; geometry: unknown }[],
):
  | Omit<Extract<VestState, { status: 'ok' }>, 'edition'>
  | { status: 'columns' | 'votes'; detail: string } {
  const fields = pickVoteFields(Object.keys(features[0]?.properties ?? {}));
  if ('error' in fields) {
    return {
      status: 'columns',
      detail: `${fields.error}:${fields.found.join(',')}`.slice(0, DETAIL_CHARS),
    };
  }
  const precincts: VestPrecinct[] = [];
  const totals = { dem: 0, rep: 0 };
  let bad = 0;
  features.forEach((feature, index) => {
    const dem = voteValue(feature.properties[fields.dem]);
    const rep = voteValue(feature.properties[fields.rep]);
    if (dem === null || rep === null) {
      bad += 1;
      return;
    }
    totals.dem += dem;
    totals.rep += rep;
    precincts.push({ pid: precinctId(index), dem, rep, wkbHex: geometryWkbHex(feature.geometry) });
  });
  if (bad > 0) {
    return { status: 'votes', detail: `precincts=${String(bad)}` };
  }
  return { status: 'ok', precincts, totals };
}

/** The state's file name in the VEST dataset. */
export function vestFileName(state: string): string {
  return `${state.toLowerCase()}_2020.zip`;
}

function errorText(error: unknown): string {
  return (error instanceof Error ? error.message : 'unknown error').slice(0, DETAIL_CHARS);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

async function readVestZip(ctx: RunContext, key: string, edition: string): Promise<VestState> {
  const temp = await datasetTempFile(ctx, key, '.zip');
  let json: unknown;
  try {
    const parts = await shapefileInputs(temp.path);
    if ('missing' in parts) {
      return { status: 'failed', detail: `no_${parts.missing}` };
    }
    try {
      const output = await mapshaper.applyCommands(
        '-i in.shp encoding=utf8 -proj wgs84 -o out.json format=geojson precision=0.0000001',
        parts.inputs,
      );
      const out = output['out.json'];
      if (out === undefined) {
        return { status: 'failed', detail: 'no_output' };
      }
      json = outputJson(out);
    } catch (error) {
      return { status: 'failed', detail: `shapefile:${errorText(error)}` };
    }
  } finally {
    await temp.remove();
  }
  const read = vestFromFeatures(geoJsonFeatures(json));
  return read.status === 'ok' ? { ...read, edition } : read;
}

/**
 * Falls back to the newest already-stored VEST edition in the bucket for `state` when the Harvard
 * Dataverse metadata or file host does not answer.
 */
async function loadStoredVestState(
  ctx: RunContext,
  state: string,
  reason: string,
): Promise<VestState | null> {
  const wanted = vestFileName(state);
  const prefix = `${bucketKeys.datasetsRoot()}${VEST_DATASET}/`;
  const editions = new Set<string>();
  for await (const obj of ctx.bucket.list(prefix)) {
    const rest = obj.key.slice(prefix.length);
    const slash = rest.indexOf('/');
    if (slash <= 0) continue;
    const edition = rest.slice(0, slash);
    const rel = rest.slice(slash + 1);
    if (
      rel === EDITION_RECORD_FILE ||
      rel.startsWith(`${EDITION_FILES_DIR}/`) ||
      rel.includes('/')
    ) {
      continue;
    }
    if (rel === wanted) {
      editions.add(edition);
    }
  }
  const ordered = [...editions].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  for (const edition of ordered) {
    const key = bucketKeys.dataset(VEST_DATASET, edition, wanted);
    const info = await ctx.bucket.head(key);
    if (info === null) continue;
    if (!isZip(await headOf(ctx, key))) continue;
    const record = await readEditionRecord(ctx, VEST_DATASET, edition);
    if (record === null) {
      rememberEditionRecord(ctx, {
        dataset: VEST_DATASET,
        edition,
        downloaded_on: ISO_DATE.test(edition)
          ? edition
          : info.lastModified.toISOString().slice(0, 10),
        source_url: VEST_SOURCE_URL,
        seeded: false,
        files: [],
      });
    }
    const read = await readVestZip(ctx, key, edition);
    if (read.status !== 'ok') continue;
    ctx.log.warn('vest.stored_edition_fallback', {
      dataset: VEST_DATASET,
      edition,
      state,
      reason,
    });
    return read;
  }
  return null;
}

/**
 * The state's VEST precincts: found through the dataset's metadata, downloaded (or confirmed)
 * through ensureDatasetFile, checked (zip signature and MD5), and read with mapshaper in WGS84 from
 * the file's `.prj`. Falls back to the newest stored edition in the bucket when Dataverse does not
 * answer.
 */
export async function loadVestState(ctx: RunContext, state: string): Promise<VestState> {
  let release: DataverseRelease;
  try {
    release = await dataverseRelease(ctx, VEST_DOI);
  } catch (error) {
    if (error instanceof DataverseRequestError) {
      const stored = await loadStoredVestState(ctx, state, `metadata:${error.reason}`);
      if (stored !== null) return stored;
      return { status: 'failed', detail: `metadata:${error.reason}` };
    }
    throw error;
  }
  const wanted = vestFileName(state);
  const file = release.files.find((entry) => storedName(entry) === wanted);
  if (file === undefined) {
    return { status: 'not_found', detail: `no_file:${wanted}` };
  }
  const got = await downloadDataverseFile(ctx, {
    dataset: VEST_DATASET,
    release,
    file,
    looksRight: isZip,
  });
  if (got.status !== 'ok') {
    if (got.status === 'failed') {
      const stored = await loadStoredVestState(ctx, state, got.detail);
      if (stored !== null) return stored;
    }
    return got;
  }
  return readVestZip(ctx, got.key, got.edition);
}
