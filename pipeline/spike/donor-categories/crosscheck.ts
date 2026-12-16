// The OpenSecrets cross-check (D-946; `spike-donors --part crosscheck`). It reads the bulk tables
// the owner downloaded, from a folder outside the repository only, and is never fed into a bundle:
// nothing is fetched, nothing goes to the bucket, `data/` or a report. Each row is read in memory and
// only its employer text, occupation text and category code are kept for the comparison; a
// contributor is counted (up to five) by a salted hash of name and ZIP code, the salt drawn per run
// and never written. The sector map and the result are plan files, written outside the repository
// (or under its git-ignored `plans/` folder), because the other side's codes and names are its own
// licensed work.
import { createHmac, randomBytes } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { DONOR_PROMPT_VERSION } from '@citizenrun/ai';
import { z } from 'zod';
import {
  DONOR_CATEGORY_CODE,
  loadCategoryFiles,
  naicsOfCode,
  naicsWithin,
} from '../../lib/data-files-categories.ts';
import type { CategoryFiles } from '../../lib/data-files-categories.ts';
import type { RunContext } from '../../lib/runner.ts';
import { DataFileError, parseYamlWith } from '../../lib/yaml.ts';
import { readZipSequential } from '../../lib/zip-stream.ts';
import { readCategoryCache } from '../../money/categories/cache.ts';
import type { CategoryCache } from '../../money/categories/cache.ts';
import { classifyWithLookup } from '../../money/categories/classify.ts';
import { employerKey, normaliseText } from '../../money/categories/employer-key.ts';

// --- The individual contributions table's layout (pipe-quoted text, comma-separated) ---

/** Fields per row of the individual contributions table. */
export const INDIV_FIELD_COUNT = 23;
const F_CYCLE = 0;
const F_CONTRIB = 3;
const F_REALCODE = 7;
const F_ZIP = 13;
const F_OCCUPATION = 20;
const F_EMPLOYER = 21;

/** Employer keys used by at least this many rows are sampled; a disagreeing key is listed only
 * when at least this many distinct contributors used it (D-946, SMALL_GROUP_MIN). */
export const FIVE = 5;
/** The sample: employer keys drawn, weighted by rows. */
export const SAMPLE_SIZE = 2000;
/** A sector whose agreement is below this share (in tenths of a percent) is a rules follow-up. */
export const FOLLOW_UP_BELOW_PERMILLE = 800;
/** More bad lines than this share fail the read, as the bulk readers do. */
export const BAD_LINE_LIMIT = 0.001;
/** Distinct employer keys counted in the first pass; later new keys are counted as beyond the cap. */
export const MAX_KEYS = 5_000_000;
/** How deep under `--dir` the tables are looked for. */
const MAX_DEPTH = 3;
const SALT_BYTES = 32;
const ZIP_DIGITS = 5;
const NOT_DIGIT = /\D/g;
const CATCODE = /^[A-Z0-9]{5}$/;
const SECTOR_KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const CODES_TABLE = /^crp_categories\.(txt|csv)$/;

export type CrosscheckReason =
  | 'dir_inside_repository'
  | 'map_inside_repository'
  | 'out_inside_repository'
  | 'dir_missing'
  | 'indivs_missing'
  | 'indivs_ambiguous'
  | 'codes_missing'
  | 'codes_ambiguous'
  | 'codes_layout'
  | 'bad_lines'
  | 'map_invalid';

export class CrosscheckError extends Error {
  override readonly name = 'CrosscheckError';
  readonly reason: CrosscheckReason;
  constructor(reason: CrosscheckReason) {
    super(reason);
    this.reason = reason;
  }
}

// --- Paths: the tables and the plan files stay outside the repository ---

/** `~/x` read as the home folder's `x`; every path made absolute. */
export function expandPath(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith(`~${sep}`) || path.startsWith('~/')) return join(homedir(), path.slice(2));
  return resolve(path);
}

/** The path with symbolic links resolved as far as it exists; the rest appended as written. */
async function realPathOf(path: string): Promise<string> {
  const absolute = resolve(path);
  const rest: string[] = [];
  let probe = absolute;
  for (;;) {
    if (existsSync(probe)) return join(await realpath(probe), ...rest.reverse());
    const parent = dirname(probe);
    if (parent === probe) return absolute;
    rest.push(basename(probe));
    probe = parent;
  }
}

function within(folder: string, path: string): boolean {
  return path === folder || path.startsWith(folder.endsWith(sep) ? folder : `${folder}${sep}`);
}

/** The code repository that holds `path` (the nearest folder above it with `pnpm-workspace.yaml`). */
export function repositoryOf(path: string): string | null {
  let dir = path;
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** True when `path` lies in a code repository: anywhere inside it for the downloaded tables. */
export async function insideRepository(path: string): Promise<boolean> {
  return repositoryOf(await realPathOf(expandPath(path))) !== null;
}

/** True when a plan file may be read or written at `path`: outside the repository, or under its
 * git-ignored `plans/` folder. */
export async function isPlanPath(path: string): Promise<boolean> {
  const real = await realPathOf(expandPath(path));
  const root = repositoryOf(real);
  return root === null || within(join(root, 'plans'), real);
}

// --- The sector map (a plan file) ---

const TheirSectorSchema = z.string().trim().min(1).max(200);
const OurCodeSchema = z.string().regex(DONOR_CATEGORY_CODE, 'not a scheme code');

export const SectorMapSchema = z.strictObject({
  map_version: z.string().min(1).max(40),
  /** False until the map's names were read against the downloaded codes table. */
  checked_against_codes_table: z.boolean(),
  /** The credit line the other side's terms ask for; heads the result. */
  credit: z.string().trim().min(10).max(500),
  sectors: z
    .array(
      z.strictObject({
        key: z.string().regex(SECTOR_KEY),
        their_sectors: z.array(TheirSectorSchema).max(20),
        their_catcodes: z.array(z.string().regex(CATCODE)).max(200).default([]),
        ours: z.array(OurCodeSchema).max(64),
      }),
    )
    .min(1)
    .max(40),
  /** Their sectors outside the comparison: their rows in them are counted, not compared. */
  skipped_their_sectors: z.array(TheirSectorSchema).max(40).default([]),
  /** Our codes outside the comparison: rows we put in them are counted, not compared. */
  skipped_ours: z.array(OurCodeSchema).max(64).default([]),
});
export type SectorMap = z.infer<typeof SectorMapSchema>;

/** A row outside the comparison on one side. */
const SKIP = Symbol('skip');
type Side = string | typeof SKIP;

type ResolvedMap = {
  readonly map: SectorMap;
  readonly ours: ReadonlyMap<string, Side>;
  readonly theirSectors: ReadonlyMap<string, Side>;
  readonly theirCatcodes: ReadonlyMap<string, string>;
};

function duplicates(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const value of values) (seen.has(value) ? twice : seen).add(value);
  return [...twice].sort();
}

/** Our scheme code's side of the map: its own entry, else its nearest NAICS ancestor's. */
function resolveOurCode(code: string, direct: ReadonlyMap<string, Side>): Side | undefined {
  const found = direct.get(code);
  if (found !== undefined) return found;
  const digits = naicsOfCode(code);
  if (digits === null) return undefined;
  let best: { side: Side; length: number } | null = null;
  for (const [other, side] of direct) {
    const naics = naicsOfCode(other);
    if (naics === null || naics === digits || !naicsWithin(digits, naics)) continue;
    const length = naics.replace('-', '').length;
    if (best === null || length > best.length) best = { side, length };
  }
  return best?.side;
}

/**
 * Checks the map against our scheme and their codes table: every scheme code and every sector of
 * the table falls on one side or is skipped, each once. Problems name only map keys, our codes and
 * the map's own names; they go to the plan file.
 */
export function resolveSectorMap(
  map: SectorMap,
  files: CategoryFiles,
  codes: ReadonlyMap<string, string>,
): { resolved: ResolvedMap; problems: string[] } {
  const problems: string[] = [];
  const keys = map.sectors.map((sector) => sector.key);
  for (const key of duplicates(keys)) problems.push(`sector key ${key} is listed twice`);
  const ourList = [...map.sectors.flatMap((sector) => sector.ours), ...map.skipped_ours];
  for (const code of duplicates(ourList)) problems.push(`our code ${code} is mapped twice`);
  const theirList = [
    ...map.sectors.flatMap((sector) => sector.their_sectors),
    ...map.skipped_their_sectors,
  ];
  for (const name of duplicates(theirList)) problems.push(`their sector "${name}" is mapped twice`);
  for (const code of duplicates(map.sectors.flatMap((sector) => sector.their_catcodes))) {
    problems.push(`their code ${code} is mapped twice`);
  }

  const direct = new Map<string, Side>();
  for (const sector of map.sectors) for (const code of sector.ours) direct.set(code, sector.key);
  for (const code of map.skipped_ours) direct.set(code, SKIP);
  const schemeCodes = new Set(files.scheme.categories.map((category) => category.code));
  for (const code of direct.keys()) {
    if (!schemeCodes.has(code)) problems.push(`our code ${code} is not in the scheme`);
  }
  const ours = new Map<string, Side>();
  for (const code of schemeCodes) {
    const side = resolveOurCode(code, direct);
    if (side === undefined) problems.push(`our code ${code} is not mapped`);
    else ours.set(code, side);
  }

  const theirSectors = new Map<string, Side>();
  for (const sector of map.sectors) {
    for (const name of sector.their_sectors) theirSectors.set(name, sector.key);
  }
  for (const name of map.skipped_their_sectors) theirSectors.set(name, SKIP);
  const tableSectors = new Set(codes.values());
  for (const name of [...tableSectors].sort()) {
    if (!theirSectors.has(name)) problems.push(`their sector "${name}" is not mapped`);
  }
  const theirCatcodes = new Map<string, string>();
  for (const sector of map.sectors) {
    for (const code of sector.their_catcodes) {
      if (!codes.has(code)) problems.push(`their code ${code} is not in the codes table`);
      theirCatcodes.set(code, sector.key);
    }
  }
  return { resolved: { map, ours, theirSectors, theirCatcodes }, problems };
}

/** The map's names that the codes table does not print (reported, not a problem). */
function unusedNames(map: SectorMap, codes: ReadonlyMap<string, string>): string[] {
  const tableSectors = new Set(codes.values());
  return [...map.sectors.flatMap((sector) => sector.their_sectors), ...map.skipped_their_sectors]
    .filter((name) => !tableSectors.has(name))
    .sort();
}

// --- The tables ---

/**
 * One line of the individual contributions table: text fields between `|` marks, numbers bare,
 * comma-separated. Null when the line does not split.
 */
export function splitOpenSecretsLine(line: string): string[] | null {
  const fields: string[] = [];
  const n = line.length;
  let i = 0;
  for (;;) {
    if (line[i] === '|') {
      const end = line.indexOf('|', i + 1);
      if (end < 0) return null;
      fields.push(line.slice(i + 1, end));
      i = end + 1;
    } else {
      const comma = line.indexOf(',', i);
      const end = comma < 0 ? n : comma;
      fields.push(line.slice(i, end));
      i = end;
    }
    if (i >= n) return fields;
    if (line[i] !== ',') return null;
    i += 1;
    if (i === n) {
      fields.push('');
      return fields;
    }
  }
}

/**
 * The category codes table: tab-separated, any preamble before its header row (whose first cell is
 * `Catcode`); each code with the sector its `Sector` column prints.
 */
export function parseCodesTable(text: string): Map<string, string> {
  const lines = text.split(/\r?\n/);
  const headerAt = lines.findIndex(
    (line) => line.split('\t')[0]?.trim().toLowerCase() === 'catcode',
  );
  if (headerAt < 0) throw new CrosscheckError('codes_layout');
  const header = (lines[headerAt] ?? '').split('\t').map((cell) => cell.trim().toLowerCase());
  const sectorAt = header.indexOf('sector');
  if (sectorAt < 0) throw new CrosscheckError('codes_layout');
  const codes = new Map<string, string>();
  for (const line of lines.slice(headerAt + 1)) {
    const cells = line.split('\t');
    const code = (cells[0] ?? '').trim().toUpperCase();
    const sector = (cells[sectorAt] ?? '').trim();
    if (code === '' || sector === '') continue;
    if (!CATCODE.test(code)) throw new CrosscheckError('codes_layout');
    codes.set(code, sector);
  }
  if (codes.size === 0) throw new CrosscheckError('codes_layout');
  return codes;
}

type IndivsSource =
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'zip'; readonly path: string; readonly entry: string };

async function listFiles(dir: string, depth: number): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isFile()) found.push(path);
    else if (entry.isDirectory() && depth < MAX_DEPTH)
      found.push(...(await listFiles(path, depth + 1)));
  }
  return found.sort();
}

/**
 * The cycle's individual contributions table (`indivs<yy>.txt`, or that entry of
 * `CampaignFin<yy>.zip`) and the category codes table, under `dir`.
 */
export async function findTables(
  dir: string,
  cycle: number,
): Promise<{ indivs: IndivsSource; codes: string }> {
  if (!existsSync(dir)) throw new CrosscheckError('dir_missing');
  const files = await listFiles(dir, 0);
  const yy = String(cycle % 100).padStart(2, '0');
  const entry = `indivs${yy}.txt`;
  const texts = files.filter((path) => basename(path).toLowerCase() === entry);
  const zips = files.filter((path) => basename(path).toLowerCase() === `campaignfin${yy}.zip`);
  const codes = files.filter((path) => CODES_TABLE.test(basename(path).toLowerCase()));
  if (codes.length === 0) throw new CrosscheckError('codes_missing');
  if (codes.length > 1) throw new CrosscheckError('codes_ambiguous');
  const codesPath = codes[0] ?? '';
  if (texts.length > 1 || (texts.length === 0 && zips.length > 1)) {
    throw new CrosscheckError('indivs_ambiguous');
  }
  const text = texts[0];
  if (text !== undefined) return { indivs: { kind: 'file', path: text }, codes: codesPath };
  const zip = zips[0];
  if (zip !== undefined) return { indivs: { kind: 'zip', path: zip, entry }, codes: codesPath };
  throw new CrosscheckError('indivs_missing');
}

type LineCount = { total: number; bad: number };

async function eachLine(body: Readable, onLine: (line: string) => void): Promise<void> {
  body.setEncoding('latin1');
  const lines = createInterface({ input: body, crlfDelay: Infinity });
  for await (const line of lines) onLine(line);
}

/** Streams the table once; `onRow` receives each well-formed row of the cycle. */
async function readRows(
  source: IndivsSource,
  cycle: number,
  onRow: (fields: readonly string[]) => void,
): Promise<LineCount> {
  const count: LineCount = { total: 0, bad: 0 };
  const cycleText = String(cycle);
  const onLine = (raw: string) => {
    if (raw.trim() === '') return;
    count.total += 1;
    const fields = splitOpenSecretsLine(raw);
    if (fields === null || fields.length !== INDIV_FIELD_COUNT || fields[F_CYCLE] !== cycleText) {
      count.bad += 1;
      return;
    }
    onRow(fields);
  };
  if (source.kind === 'file') {
    await eachLine(createReadStream(source.path), onLine);
  } else {
    const body = createReadStream(source.path);
    try {
      const zip = await readZipSequential(body, async (name, open) => {
        if (basename(name).toLowerCase() !== source.entry) return 'skip';
        await eachLine(open(), onLine);
        return 'stop';
      });
      if (!zip.stopped) throw new CrosscheckError('indivs_missing');
    } finally {
      body.destroy();
    }
  }
  if (count.bad > count.total * BAD_LINE_LIMIT) throw new CrosscheckError('bad_lines');
  return count;
}

function textOrNull(value: string | undefined): string | null {
  const trimmed = (value ?? '').trim();
  return trimmed === '' ? null : trimmed;
}

// --- The sample ---

/** FNV-1a over a string's UTF-16 units, continuing from `state`; 32 bits. */
function fnv(text: string, state: number): number {
  let h = state;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

const TWO_21 = 0x200000;
const LOW_21 = 0x1fffff;
const TWO_53 = 2 ** 53;

/** A seeded uniform draw in (0, 1) for one key, the same whatever order the keys come in. */
function uniform(seed: string, key: string): number {
  const high = fnv(key, fnv('\u0000', fnv(seed, 0x811c9dc5)));
  const low = fnv(seed, fnv('\u0000', fnv(key, 0x01000193)));
  return (high * TWO_21 + (low & LOW_21) + 0.5) / TWO_53;
}

/**
 * A weighted draw without replacement (exponential keys: ln(u) / weight, largest first) of up to
 * `size` keys used by at least five rows; ties fall to the key's text order.
 */
export function drawSample(
  rows: ReadonlyMap<string, number>,
  seed: string,
  size: number,
): { sample: Set<string>; eligible: number } {
  const scored: { key: string; score: number }[] = [];
  for (const [key, count] of rows) {
    if (count >= FIVE) scored.push({ key, score: Math.log(uniform(seed, key)) / count });
  }
  scored.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return {
    sample: new Set(scored.slice(0, size).map((entry) => entry.key)),
    eligible: scored.length,
  };
}

// --- The comparison ---

export type SectorFigures = {
  /** Their rows in this sector. */
  rows: number;
  /** Of those, rows we classified into a mapped sector. */
  compared: number;
  agree: number;
  /** Rows we did not classify. */
  notClassified: number;
  /** Rows we put in a skipped code. */
  oursSkipped: number;
};

type KeyTally = {
  agree: number;
  disagree: number;
  ours: Map<string, number>;
  theirs: Map<string, number>;
  contributors: Set<string>;
};

export type DisagreeingKey = {
  readonly key: string;
  readonly compared: number;
  readonly ours: string;
  readonly theirs: string;
};

export type CrosscheckResult = {
  readonly cycle: number;
  readonly seed: string;
  readonly lines: LineCount;
  readonly keys: {
    readonly counted: number;
    readonly beyondCap: number;
    readonly eligible: number;
  };
  readonly sampled: number;
  readonly sampleRows: number;
  readonly theirUnknown: number;
  readonly theirSkipped: number;
  readonly sectors: ReadonlyMap<string, SectorFigures>;
  readonly overall: { readonly compared: number; readonly agree: number };
  readonly disagreeing: readonly DisagreeingKey[];
};

function bump(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** The most frequent key; ties fall to the key's text order. */
function majority(counts: ReadonlyMap<string, number>): string {
  let best: [string, number] | null = null;
  for (const entry of counts) {
    if (best === null || entry[1] > best[1] || (entry[1] === best[1] && entry[0] < best[0])) {
      best = entry;
    }
  }
  return best?.[0] ?? '';
}

export type CrosscheckInputs = {
  readonly cycle: number;
  readonly indivs: IndivsSource;
  readonly codes: ReadonlyMap<string, string>;
  readonly map: ResolvedMap;
  readonly files: CategoryFiles;
  readonly cache: CategoryCache;
  readonly salt: Buffer;
  readonly sampleSize: number;
};

/** Two streams of the table: employer keys counted, then the sample compared row by row. */
export async function crosscheck(inputs: CrosscheckInputs): Promise<CrosscheckResult> {
  const { files, map, codes } = inputs;
  const lookup = {
    files,
    cache: inputs.cache,
    schemeVersion: files.scheme.scheme_version,
    promptVersion: DONOR_PROMPT_VERSION,
  };

  const rows = new Map<string, number>();
  let beyondCap = 0;
  const lines = await readRows(inputs.indivs, inputs.cycle, (fields) => {
    const key = employerKey(textOrNull(fields[F_EMPLOYER]), files);
    if (key === null) return;
    const count = rows.get(key);
    if (count !== undefined) rows.set(key, count + 1);
    else if (rows.size < MAX_KEYS) rows.set(key, 1);
    else beyondCap += 1;
  });
  const seed = `crosscheck-${String(inputs.cycle)}`;
  const counted = rows.size;
  const { sample, eligible } = drawSample(rows, seed, inputs.sampleSize);
  rows.clear();

  const sectors = new Map<string, SectorFigures>();
  for (const sector of map.map.sectors) {
    sectors.set(sector.key, { rows: 0, compared: 0, agree: 0, notClassified: 0, oursSkipped: 0 });
  }
  const tallies = new Map<string, KeyTally>();
  let sampleRows = 0;
  let theirUnknown = 0;
  let theirSkipped = 0;
  await readRows(inputs.indivs, inputs.cycle, (fields) => {
    const employer = textOrNull(fields[F_EMPLOYER]);
    const key = employerKey(employer, files);
    if (key === null || !sample.has(key)) return;
    sampleRows += 1;
    let tally = tallies.get(key);
    if (tally === undefined) {
      tally = {
        agree: 0,
        disagree: 0,
        ours: new Map(),
        theirs: new Map(),
        contributors: new Set(),
      };
      tallies.set(key, tally);
    }
    if (tally.contributors.size < FIVE) {
      const zip = (fields[F_ZIP] ?? '').replace(NOT_DIGIT, '').slice(0, ZIP_DIGITS);
      const name = normaliseText(fields[F_CONTRIB] ?? '');
      tally.contributors.add(
        createHmac('sha256', inputs.salt).update(`${name}|${zip}`, 'utf8').digest('base64'),
      );
    }
    const catcode = (fields[F_REALCODE] ?? '').trim().toUpperCase();
    const sector = codes.get(catcode);
    const theirs: Side | undefined =
      map.theirCatcodes.get(catcode) ??
      (sector === undefined ? undefined : map.theirSectors.get(sector));
    if (theirs === undefined) {
      theirUnknown += 1;
      return;
    }
    if (theirs === SKIP) {
      theirSkipped += 1;
      return;
    }
    const figures = sectors.get(theirs);
    if (figures === undefined) return;
    figures.rows += 1;
    const code = classifyWithLookup(
      { kind: 'individual', employer, occupation: textOrNull(fields[F_OCCUPATION]) },
      lookup,
    ).code;
    const ours = code === null ? undefined : map.ours.get(code);
    if (ours === undefined) {
      figures.notClassified += 1;
      return;
    }
    if (ours === SKIP) {
      figures.oursSkipped += 1;
      return;
    }
    figures.compared += 1;
    bump(tally.ours, ours);
    bump(tally.theirs, theirs);
    if (ours === theirs) {
      figures.agree += 1;
      tally.agree += 1;
    } else {
      tally.disagree += 1;
    }
  });

  const disagreeing: DisagreeingKey[] = [];
  for (const [key, tally] of tallies) {
    if (tally.disagree > tally.agree && tally.contributors.size >= FIVE) {
      disagreeing.push({
        key,
        compared: tally.agree + tally.disagree,
        ours: majority(tally.ours),
        theirs: majority(tally.theirs),
      });
    }
    tally.contributors.clear();
  }
  disagreeing.sort((a, b) => b.compared - a.compared || (a.key < b.key ? -1 : 1));
  let compared = 0;
  let agree = 0;
  for (const figures of sectors.values()) {
    compared += figures.compared;
    agree += figures.agree;
  }
  return {
    cycle: inputs.cycle,
    seed,
    lines,
    keys: { counted, beyondCap, eligible },
    sampled: sample.size,
    sampleRows,
    theirUnknown,
    theirSkipped,
    sectors,
    overall: { compared, agree },
    disagreeing,
  };
}

// --- The plan record ---

/** Agreement in tenths of a percent, rounded half up; null with nothing compared. */
export function permille(agree: number, compared: number): number | null {
  return compared === 0 ? null : Math.floor((agree * 1000) / compared + 0.5);
}

function percent(value: number | null): string {
  return value === null ? 'n/a' : `${String(Math.floor(value / 10))}.${String(value % 10)}%`;
}

function cell(text: string): string {
  return text.replace(/\|/g, '\\|');
}

/** The result as a Markdown plan record, headed with the map's credit line. */
export function renderCrosscheck(result: CrosscheckResult, map: SectorMap, readOn: string): string {
  const out: string[] = [];
  out.push(map.credit, '');
  out.push(`# Donor category cross-check, cycle ${String(result.cycle)}`, '');
  out.push(
    `Read on ${readOn}. Sector map ${map.map_version}` +
      (map.checked_against_codes_table ? '.' : ' (names not yet checked against the codes table).'),
    `Sample: ${String(result.sampled)} of ${String(result.keys.eligible)} employer keys used by ` +
      `${String(FIVE)} or more rows, drawn weighted by rows with seed \`${result.seed}\`.`,
    '',
  );
  out.push(
    '| Lines read | Bad lines | Employer keys | Beyond the key cap | Rows in the sample | ' +
      'Their code not in the table | Their sector skipped | Compared | Agree | Agreement |',
  );
  out.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  out.push(
    `| ${String(result.lines.total)} | ${String(result.lines.bad)} | ${String(result.keys.counted)} | ` +
      `${String(result.keys.beyondCap)} | ${String(result.sampleRows)} | ` +
      `${String(result.theirUnknown)} | ${String(result.theirSkipped)} | ` +
      `${String(result.overall.compared)} | ${String(result.overall.agree)} | ` +
      `${percent(permille(result.overall.agree, result.overall.compared))} |`,
    '',
  );
  out.push('## Agreement by sector (their category as the reference)', '');
  out.push(
    '| Sector | Rows | Compared | Agree | Agreement | Not classified by us | ' +
      'In a skipped code of ours | Follow-up |',
  );
  out.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const [key, figures] of result.sectors) {
    const share = permille(figures.agree, figures.compared);
    out.push(
      `| ${cell(key)} | ${String(figures.rows)} | ${String(figures.compared)} | ` +
        `${String(figures.agree)} | ${percent(share)} | ${String(figures.notClassified)} | ` +
        `${String(figures.oursSkipped)} | ` +
        `${share !== null && share < FOLLOW_UP_BELOW_PERMILLE ? 'below 80%' : ''} |`,
    );
  }
  out.push('', `## Employer keys that disagree (${String(FIVE)} or more contributors)`, '');
  if (result.disagreeing.length === 0) {
    out.push('None.');
  } else {
    out.push('| Employer key | Rows compared | Our sector | Their sector |');
    out.push('| --- | --- | --- | --- |');
    for (const row of result.disagreeing) {
      out.push(
        `| ${cell(row.key)} | ${String(row.compared)} | ${cell(row.ours)} | ${cell(row.theirs)} |`,
      );
    }
  }
  out.push('');
  return out.join('\n');
}

/** The map's problems as a plan record, so the map can be put right before a rerun. */
function renderProblems(
  map: SectorMap,
  problems: readonly string[],
  unused: readonly string[],
): string {
  return [
    map.credit,
    '',
    '# Donor category cross-check: the sector map does not fit',
    '',
    ...problems.map((problem) => `- ${problem}`),
    ...(unused.length === 0
      ? []
      : [
          '',
          'Names in the map that the codes table does not print:',
          '',
          ...unused.map((n) => `- ${n}`),
        ]),
    '',
  ].join('\n');
}

// --- The command part ---

export type CrosscheckOptions = {
  readonly cycle: number;
  readonly dir: string;
  readonly map: string;
  /** The plan record; beside the map as `opensecrets-crosscheck-<cycle>.md` when null. */
  readonly out: string | null;
};

export type CrosscheckDeps = {
  readonly files?: CategoryFiles;
  readonly cache?: CategoryCache;
  readonly randomBytes?: (size: number) => Buffer;
  readonly sampleSize?: number;
};

/** The record's path for these options. */
export function crosscheckOutPath(opts: CrosscheckOptions): string {
  return opts.out === null
    ? join(dirname(expandPath(opts.map)), `opensecrets-crosscheck-${String(opts.cycle)}.md`)
    : expandPath(opts.out);
}

async function writeRecord(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, 'utf8');
}

/**
 * `spike-donors --part crosscheck --dir <folder> --cycle <yyyy> --map <plan file> [--out <plan
 * file>]`. Exit 2 when a path is refused, 1 when a table or the map does not fit, else 0. The log
 * carries reasons and counts only: no text, code or name read from the tables or the map.
 */
export async function runCrosscheckPart(
  ctx: RunContext,
  opts: CrosscheckOptions,
  deps: CrosscheckDeps = {},
): Promise<number> {
  const out = crosscheckOutPath(opts);
  const refused = async (): Promise<CrosscheckReason | null> => {
    if (await insideRepository(opts.dir)) return 'dir_inside_repository';
    if (!(await isPlanPath(opts.map))) return 'map_inside_repository';
    if (!(await isPlanPath(out))) return 'out_inside_repository';
    return null;
  };
  const reason = await refused();
  if (reason !== null) {
    ctx.log.error('spike_donors.crosscheck_refused', { reason });
    return 2;
  }
  try {
    const map = parseYamlWith(
      await readFile(expandPath(opts.map), 'utf8'),
      'sector map',
      SectorMapSchema,
    );
    const tables = await findTables(expandPath(opts.dir), opts.cycle);
    const codes = parseCodesTable(await readFile(tables.codes, 'latin1'));
    const files = deps.files ?? (await loadCategoryFiles());
    const { resolved, problems } = resolveSectorMap(map, files, codes);
    if (problems.length > 0) {
      await writeRecord(out, renderProblems(map, problems, unusedNames(map, codes)));
      ctx.log.error('spike_donors.crosscheck_map', { problems: problems.length });
      return 1;
    }
    const cache = deps.cache ?? (await readCategoryCache(ctx.bucket));
    ctx.log.info('spike_donors.crosscheck_start', { cycle: opts.cycle });
    const salt = (deps.randomBytes ?? randomBytes)(SALT_BYTES);
    try {
      const result = await crosscheck({
        cycle: opts.cycle,
        indivs: tables.indivs,
        codes,
        map: resolved,
        files,
        cache,
        salt,
        sampleSize: deps.sampleSize ?? SAMPLE_SIZE,
      });
      await writeRecord(out, renderCrosscheck(result, map, ctx.today));
      ctx.log.info('spike_donors.crosscheck_done', {
        cycle: opts.cycle,
        lines: result.lines.total,
        sampled: result.sampled,
        compared: result.overall.compared,
      });
      return 0;
    } finally {
      salt.fill(0);
    }
  } catch (error) {
    if (error instanceof CrosscheckError) {
      ctx.log.error('spike_donors.crosscheck_failed', { reason: error.reason });
      return 1;
    }
    if (error instanceof DataFileError) {
      ctx.log.error('spike_donors.crosscheck_failed', { reason: 'map_invalid' });
      return 1;
    }
    throw error;
  }
}
