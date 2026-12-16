// The TIGER/Line 2020 voting districts (`tiger-vtd20`) and the voting-district member of the 2020
// block assignment files (`tiger-baf2020`), read for PIPE-precincts. The state's VTD20 file is
// found by listing the layer directory; both files are downloaded through the fetcher into
// `datasets/<id>/2020/`, and both are read with their headers checked, so a changed layout fails
// the read instead of giving a wrong district or a wrong population.
import type { Readable } from 'node:stream';
import { createInterface } from 'node:readline';
import mapshaper from 'mapshaper';
import type { RunContext } from '../lib/runner.ts';
import { stateByCode } from '../lib/states.ts';
import { multiPolygonToWkb, toHex } from '../lib/wkb.ts';
import { listZip, openZipEntry } from '../lib/zip.ts';
import { readGeoJsonLayer } from '../stages/base/geometry.ts';
import {
  DatasetUnavailableError,
  DirectoryPageError,
  fetchDirectoryLinks,
  readEditionRecord,
  requireDatasetFile,
} from './dataset.ts';

export const SOURCE_IDS = ['tiger-vtd20', 'tiger-baf2020'] as const;

export const VTD_DATASET = 'tiger-vtd20';
export const BAF_DATASET = 'tiger-baf2020';
export const VTD_EDITION = '2020';
export const VTD_ROOT = 'https://www2.census.gov/geo/tiger/TIGER2020PL/LAYER/VTD/2020/';
export const BAF_ROOT = 'https://www2.census.gov/geo/docs/maps-data/data/baf2020/';

/** The attribute fields the reader needs; a file that lacks one is not the recorded layout. */
export const VTD_FIELDS = ['STATEFP20', 'COUNTYFP20', 'GEOID20', 'VTDI20', 'NAME20'] as const;
/** The header line of the block assignment file's voting-district member. */
export const BAF_VTD_HEADER = 'BLOCKID|COUNTYFP|DISTRICT';

const ZIP = /^application\/(zip|x-zip-compressed|octet-stream)\b/i;
const FIPS = /^\d{2}$/;
const COUNTY_FP = /^\d{3}$/;
const BLOCK_GEOID = /^\d{15}$/;
/**
 * A voting district code (VTDST20 or DISTRICT): six characters, letters and digits, with the
 * `-`, `.` and `/` some states' codes carry (`VTD-27`, `0011-N`, `01-.12`).
 */
const VTD_CODE = /^[0-9A-Za-z./-]{6}$/;
const NAME_MAX = 150;
const DBF_PREFIX = 32;
const DBF_FIELD = 32;
const DBF_FIELD_END = 0x0d;

/** One state's skipped codes. Retain block IDs for duplicate and block-table checks only. */
export class VtdCodeSkips {
  features = 0;
  readonly blocks = new Set<string>();
  readonly counties = new Set<string>();
}

/** A VTD20 or block assignment file whose layout or values are not the recorded ones. */
export class VtdFormatError extends Error {
  override readonly name = 'VtdFormatError';
}

/** The state's VTD20 file name (`tl_2020_<state FIPS>_vtd20.zip`). */
export function vtdFileName(stateFips: string): string {
  if (!FIPS.test(stateFips)) {
    throw new TypeError('a state FIPS code is two digits');
  }
  return `tl_2020_${stateFips}_vtd20.zip`;
}

/** The state's block assignment file name (`BlockAssign_ST<state FIPS>_<ST>.zip`). */
export function bafFileName(stateFips: string, state: string): string {
  if (!FIPS.test(stateFips) || !/^[A-Z]{2}$/.test(state)) {
    throw new TypeError('a block assignment file names a two-digit FIPS code and a state code');
  }
  return `BlockAssign_ST${stateFips}_${state}.zip`;
}

const listings = new WeakMap<RunContext, readonly string[]>();

/** The VTD20 directory's links, read once per run. */
async function vtdListing(ctx: RunContext): Promise<readonly string[]> {
  const known = listings.get(ctx);
  if (known !== undefined) {
    return known;
  }
  const links = await fetchDirectoryLinks(ctx, VTD_ROOT);
  // The directory lists thousands of files; a page that lists none of them is a rejection page.
  if (!links.some((name) => /^tl_2020_\d{2,5}_vtd20\.zip$/.test(name))) {
    throw new DirectoryPageError('no_files');
  }
  listings.set(ctx, links);
  return links;
}

/**
 * The bucket keys of the state's VTD20 file and block assignment file, downloaded or confirmed
 * unchanged through the fetcher (dataset class); null when the VTD20 directory lists no file for
 * the state (Oregon has none). When the directory page cannot be read, the file the edition record
 * already lists is used; with none, DatasetUnavailableError.
 */
export async function ensureVtdEdition(
  ctx: RunContext,
  state: string,
): Promise<{ vtdKey: string; assignmentKey: string } | null> {
  const { fips } = stateByCode(state);
  const vtdFile = vtdFileName(fips);
  try {
    if (!(await vtdListing(ctx)).includes(vtdFile)) {
      return null;
    }
  } catch (error) {
    if (!(error instanceof DirectoryPageError)) {
      throw error;
    }
    const record = await readEditionRecord(ctx, VTD_DATASET, VTD_EDITION);
    if (record?.files.some((file) => file.name === vtdFile) !== true) {
      throw new DatasetUnavailableError(VTD_DATASET, error.reason);
    }
  }
  const vtdKey = await requireDatasetFile(ctx, {
    dataset: VTD_DATASET,
    edition: VTD_EDITION,
    url: `${VTD_ROOT}${vtdFile}`,
    file: vtdFile,
    sourceUrl: VTD_ROOT,
    expectContentType: ZIP,
  });
  const bafFile = bafFileName(fips, state);
  const assignmentKey = await requireDatasetFile(ctx, {
    dataset: BAF_DATASET,
    edition: VTD_EDITION,
    url: `${BAF_ROOT}${bafFile}`,
    file: bafFile,
    sourceUrl: BAF_ROOT,
    expectContentType: ZIP,
  });
  return { vtdKey, assignmentKey };
}

// ---------------------------------------------------------------------------------------------
// The voting districts

/** One voting district of the VTD20 file. */
export type VtdFeature = {
  readonly geoid20: string;
  readonly name20: string;
  /** `VTDI20 = 'A'`: an actual voting district; `P` is a pseudo one. */
  readonly actual: boolean;
  /** STATEFP20 and COUNTYFP20. */
  readonly countyGeoid: string;
  /** The cleaned shape as lower-case hex WKB (MultiPolygon); null when no valid polygon is left. */
  readonly wkb: string | null;
};

async function readBytes(body: Readable, limit: number | null): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of body) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    chunks.push(bytes);
    length += bytes.length;
    if (limit !== null && length >= limit) {
      body.destroy();
      break;
    }
  }
  return Buffer.concat(chunks);
}

/** The field names of a dBASE header. */
export function dbfHeaderFields(header: Uint8Array): readonly string[] {
  const bytes = Buffer.from(header);
  if (bytes.length < DBF_PREFIX) {
    throw new VtdFormatError('the attribute table has no header');
  }
  const end = Math.min(bytes.readUInt16LE(8), bytes.length);
  const names: string[] = [];
  for (let at = DBF_PREFIX; at + DBF_FIELD <= end && bytes[at] !== DBF_FIELD_END; at += DBF_FIELD) {
    const raw = bytes.subarray(at, at + 11);
    const zero = raw.indexOf(0);
    names.push(raw.subarray(0, zero === -1 ? raw.length : zero).toString('latin1'));
  }
  return names;
}

/** The archive's one shapefile, as mapshaper inputs `in.shp`, `in.shx`, `in.dbf`, ... */
async function shapefileInputs(zipPath: string): Promise<Record<string, Uint8Array>> {
  let names: string[];
  try {
    names = (await listZip(zipPath)).map((entry) => entry.name);
  } catch (error) {
    throw new VtdFormatError(
      `the voting district file is not a readable zip: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  }
  const shp = names.filter((name) => name.toLowerCase().endsWith('.shp'));
  const [only] = shp;
  if (only === undefined || shp.length !== 1) {
    throw new VtdFormatError(`the archive holds ${String(shp.length)} .shp files, not one`);
  }
  const base = only.slice(0, -'.shp'.length).toLowerCase();
  const member = (part: string) => names.find((name) => name.toLowerCase() === `${base}.${part}`);
  const dbf = member('dbf');
  if (dbf === undefined) {
    throw new VtdFormatError('the archive has no .dbf file');
  }
  // The header first: a layout change fails before the shapes are read.
  const fields = dbfHeaderFields(await readBytes(await openZipEntry(zipPath, dbf), 65_536));
  const missing = VTD_FIELDS.filter((field) => !fields.includes(field));
  if (missing.length > 0) {
    throw new VtdFormatError(`the attribute table lacks ${missing.join(', ')}`);
  }
  const inputs: Record<string, Uint8Array> = {};
  for (const part of ['shp', 'shx', 'dbf', 'prj', 'cpg']) {
    const name = member(part);
    if (name === undefined) {
      if (part === 'shx') {
        throw new VtdFormatError('the archive has no .shx file');
      }
      continue;
    }
    inputs[`in.${part}`] = await readBytes(await openZipEntry(zipPath, name), null);
  }
  return inputs;
}

function fieldText(properties: Record<string, unknown>, field: string): string {
  const value = properties[field];
  return typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '';
}

type Attributes = Omit<VtdFeature, 'wkb'>;

/** True when the text holds U+0000 to U+001F or U+007F, which no district name may. */
function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** Check every attribute and the GEOID20 prefix before deciding whether to skip its code. */
function attributes(properties: Record<string, unknown>): Attributes {
  const state = fieldText(properties, 'STATEFP20');
  const county = fieldText(properties, 'COUNTYFP20');
  const geoid20 = fieldText(properties, 'GEOID20');
  const flag = fieldText(properties, 'VTDI20');
  const name20 = fieldText(properties, 'NAME20');
  if (!FIPS.test(state) || !COUNTY_FP.test(county)) {
    throw new VtdFormatError(
      'a voting district has no two-digit STATEFP20 or three-digit COUNTYFP20',
    );
  }
  if (!geoid20.startsWith(`${state}${county}`)) {
    throw new VtdFormatError(`GEOID20 ${geoid20.slice(0, 20)} is not its state, county and code`);
  }
  if (flag !== 'A' && flag !== 'P') {
    throw new VtdFormatError(
      `voting district ${geoid20} has VTDI20 ${flag.slice(0, 4)}, not A or P`,
    );
  }
  if (name20 === '' || name20.length > NAME_MAX || hasControl(name20)) {
    throw new VtdFormatError(`voting district ${geoid20} has no usable NAME20`);
  }
  return { geoid20, name20, actual: flag === 'A', countyGeoid: `${state}${county}` };
}

function outputJson(output: Record<string, Uint8Array | string>): unknown {
  const file = output['out.json'];
  if (file === undefined) {
    throw new VtdFormatError('the voting district layer gave no features');
  }
  return JSON.parse(
    typeof file === 'string' ? file : Buffer.from(file).toString('utf8'),
  ) as unknown;
}

function featuresOf(json: unknown): unknown[] {
  const features =
    typeof json === 'object' && json !== null && 'features' in json ? json.features : null;
  if (!Array.isArray(features)) {
    throw new VtdFormatError('the voting district layer gave no features');
  }
  return features;
}

function featureProperties(feature: unknown): Record<string, unknown> {
  const properties =
    typeof feature === 'object' && feature !== null && 'properties' in feature
      ? feature.properties
      : null;
  return typeof properties === 'object' && properties !== null
    ? (properties as Record<string, unknown>)
    : {};
}

/**
 * The voting districts of a VTD20 zip at `zipPath`, in GEOID20 order: the header checked, each
 * feature's attributes checked, unsupported codes counted and omitted. Each retained shape is
 * read in EPSG:4326 and cleaned once on the seven-place grid (PIPE-geometry steps 1 and 2).
 * Pseudo districts are included with
 * `actual: false`; a feature left with no valid polygon has `wkb: null`.
 */
export async function* readVtd(
  zipPath: string,
  skipped = new VtdCodeSkips(),
): AsyncIterable<VtdFeature> {
  const inputs = await shapefileInputs(zipPath);
  const encoding = 'in.cpg' in inputs ? '' : ' encoding=utf8';
  let json: unknown;
  try {
    json = outputJson(
      await mapshaper.applyCommands(`-i in.shp${encoding} -o out.json format=geojson`, inputs),
    );
  } catch (error) {
    if (error instanceof VtdFormatError) throw error;
    throw new VtdFormatError(
      `the voting district layer could not be read: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  }
  const seen = new Set<string>();
  const valid: Attributes[] = [];
  const features: unknown[] = [];
  for (const feature of featuresOf(json)) {
    const read = attributes(featureProperties(feature));
    if (seen.has(read.geoid20)) {
      throw new VtdFormatError('a voting district GEOID20 appears twice');
    }
    seen.add(read.geoid20);
    if (!VTD_CODE.test(read.geoid20.slice(5))) {
      skipped.features += 1;
      skipped.counties.add(read.countyGeoid);
      continue;
    }
    valid.push(read);
    features.push(feature);
  }
  if (seen.size === 0) throw new VtdFormatError('the voting district layer gave no features');
  if (features.length === 0) return;
  const cleaned = await readGeoJsonLayer(
    { type: 'FeatureCollection', features },
    {
      layer: 'vtd20',
      fields: { id: 'GEOID20', name: 'NAME20' },
    },
  );
  const shapes = new Map<string, string>();
  for (const feature of cleaned.features) {
    shapes.set(feature.geoid, toHex(multiPolygonToWkb(feature.coords)));
  }
  const ordered = valid.sort((a, b) =>
    a.geoid20 < b.geoid20 ? -1 : a.geoid20 > b.geoid20 ? 1 : 0,
  );
  for (const feature of ordered) {
    yield { ...feature, wkb: shapes.get(feature.geoid20) ?? null };
  }
}

// ---------------------------------------------------------------------------------------------
// The block assignment

/**
 * The block-to-voting-district map of a block assignment zip at `zipPath`: its one
 * `BlockAssign_ST<fips>_<ST>_VTD.txt` member, whose header must be `BLOCKID|COUNTYFP|DISTRICT`.
 * The voting district of a block is its GEOID20: the block's state FIPS code, COUNTYFP and
 * DISTRICT. A row whose COUNTYFP is not its block's county, a block listed twice or a malformed
 * row throws VtdFormatError. Unsupported district codes are counted and left unassigned.
 */
export async function readVtdBlockAssignment(
  zipPath: string,
  skipped = new VtdCodeSkips(),
): Promise<Map<string, string>> {
  let names: string[];
  try {
    names = (await listZip(zipPath)).map((entry) => entry.name);
  } catch (error) {
    throw new VtdFormatError(
      `the block assignment file is not a readable zip: ${error instanceof Error ? error.message : 'unknown error'}`,
    );
  }
  const members = names.filter((name) => /^BlockAssign_ST\d{2}_[A-Z]{2}_VTD\.txt$/.test(name));
  const [member] = members;
  if (member === undefined || members.length !== 1) {
    throw new VtdFormatError(
      `the block assignment file holds ${String(members.length)} voting district members, not one`,
    );
  }
  const lines = createInterface({
    input: await openZipEntry(zipPath, member),
    crlfDelay: Infinity,
  });
  const assignment = new Map<string, string>();
  let header: string | null = null;
  let line = 0;
  for await (const raw of lines) {
    line += 1;
    if (header === null) {
      // trim() also drops a leading byte order mark (U+FEFF).
      header = raw.trim();
      if (header !== BAF_VTD_HEADER) {
        lines.close();
        throw new VtdFormatError(`the voting district member's header is ${header.slice(0, 80)}`);
      }
      continue;
    }
    const text = raw.trim();
    if (text === '') continue;
    const [block, county, district, extra] = text.split('|');
    if (
      extra !== undefined ||
      block === undefined ||
      county === undefined ||
      district === undefined ||
      !BLOCK_GEOID.test(block) ||
      !COUNTY_FP.test(county)
    ) {
      lines.close();
      throw new VtdFormatError(`line ${String(line)} of the voting district member is malformed`);
    }
    if (block.slice(2, 5) !== county) {
      lines.close();
      throw new VtdFormatError(`block ${block} is not in county ${county}`);
    }
    if (assignment.has(block) || skipped.blocks.has(block)) {
      lines.close();
      throw new VtdFormatError(`block ${block} is assigned twice`);
    }
    if (!VTD_CODE.test(district)) {
      skipped.blocks.add(block);
      skipped.counties.add(block.slice(0, 5));
      continue;
    }
    assignment.set(block, `${block.slice(0, 5)}${district}`);
  }
  if (header === null) {
    throw new VtdFormatError('the voting district member is empty');
  }
  return assignment;
}
