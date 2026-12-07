// PIPE-sample-money-records: the sample `money` folder seed step 090-money-records loads, copied
// from the newest published `money` bundle for the base sample's people (08 B-sample). Rows are
// copied, never made up; only the comparisons are recomputed over the kept receipts, so
// money_gate_13 holds (D-581). The builder reads `bundles/` only, never writes to a bucket and
// never writes a pointer: a `sample-` version is never published (P8-66).
import { gunzipSync } from 'node:zlib';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import {
  BFilingSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BundleManifestSchema,
} from '@citizenrun/shared';
import type { BFiling, BOffice, BOfficeholder, BPerson, Logger } from '@citizenrun/shared';
import {
  entityKey,
  parseFinanceLinkKey,
  parseMoneyRowKey,
  parsePersonCycleKey,
} from '@citizenrun/shared/funding';
import {
  KindManifestSchema,
  KindPointerSchema,
  MONEY_FILES_R6,
  MONEY_ROW_SCHEMAS,
} from '@citizenrun/shared/kinds';
import type { KindManifest, MoneyFileName } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { BucketJsonError, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import { repoRoot } from '../lib/paths.ts';
import { moneyPointerKey } from '../money/bundle-rows.ts';
import type { MoneyRows } from '../money/bundle-rows.ts';
import { buildComparisons } from '../money/comparisons.ts';
import { checkMoneyGates, personalDataCheck, spendersOf } from '../money/gates.ts';
import type { GateContext } from '../money/gates.ts';
import type { BMoneyComparison } from '../money/types.ts';
import { encodeFile, sha256Hex } from './files.ts';

export const SAMPLE_KINDS = ['money'] as const; // 'records' joins with the records bundle (PIPE-sample-money-records)
export type SampleKind = (typeof SAMPLE_KINDS)[number];

/** `--kinds`: a comma-separated list, each value once. */
export const SampleKindsSchema: z.ZodType<SampleKind[]> = z
  .string()
  .transform((value) => value.split(','))
  .pipe(
    z
      .array(z.enum(SAMPLE_KINDS))
      .min(1)
      .refine((kinds) => new Set(kinds).size === kinds.length, '--kinds names a kind twice'),
  );

export type SampleErrorCode =
  | 'sample.money_bundle_missing'
  | 'sample.source_invalid'
  | 'sample.base_missing'
  | 'sample.gate_failed';

/** A sample that cannot be built; its detail names a file, a line number or a gate, never a row. */
export class SampleError extends Error {
  override readonly name = 'SampleError';
  readonly code: SampleErrorCode;
  readonly detail: string;

  constructor(code: SampleErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.code = code;
    this.detail = detail;
  }
}

export type BaseSample = {
  personKeys: ReadonlySet<string>;
  filingKeys: ReadonlySet<string>;
  /** person key -> chamber, for each current federal officeholder of the base sample */
  currentFederalOfficeholders: ReadonlyMap<string, 'house' | 'senate'>;
};

/** Person keys and `filing:<filing key>` keys (12a section 1.3: a person reference is either). */
export type KeptPeople = ReadonlySet<string>;

type MoneyRow<F extends MoneyFileName> = MoneyRows[F][number];

/** Parsed rows of a money bundle, by file. */
export type MoneySourceRows = { [F in MoneyFileName]?: readonly MoneyRow<F>[] };

const MONEY_DIR = 'money';
const TMP_DIR = '.money-tmp';
const OLD_DIR = '.money-old';
const MANIFEST_FILE = 'manifest.json';
const ATTRIBUTION_FILE = 'ATTRIBUTION.md';
const FULL_DIR = 'full';

const CHAMBER_OF_OFFICE_TYPE: ReadonlyMap<string, 'house' | 'senate'> = new Map([
  ['us-house', 'house'],
  ['us-senate', 'senate'],
]);
const OFFICE_TYPE_OF_CHAMBER = { house: 'us-house', senate: 'us-senate' } as const;

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

// ---------------------------------------------------------------------------------------------
// The base sample (step 2)

/** The base sample's people, filings and current federal officeholders, from its `full/` rows. */
export function baseSampleFrom(rows: {
  people: readonly Pick<BPerson, 'source_key'>[];
  officeholders: readonly Pick<BOfficeholder, 'person_key' | 'office_key' | 'until'>[];
  offices: readonly Pick<BOffice, 'source_key' | 'office_type_id'>[];
  filings: readonly Pick<BFiling, 'filing_key'>[];
}): BaseSample {
  const chamberOfOffice = new Map<string, 'house' | 'senate'>();
  for (const office of rows.offices) {
    const chamber = CHAMBER_OF_OFFICE_TYPE.get(office.office_type_id);
    if (chamber !== undefined) {
      chamberOfOffice.set(office.source_key, chamber);
    }
  }
  const holders = new Map<string, 'house' | 'senate'>();
  for (const holder of rows.officeholders) {
    const chamber = chamberOfOffice.get(holder.office_key);
    if (holder.until === null && chamber !== undefined) {
      holders.set(holder.person_key, chamber);
    }
  }
  return {
    personKeys: new Set(rows.people.map((p) => p.source_key)),
    filingKeys: new Set(rows.filings.map((f) => f.filing_key)),
    currentFederalOfficeholders: holders,
  };
}

/** The base sample's people by person key, and each filing's person as `filing:<filing key>`. */
export function keptPeople(base: BaseSample): KeptPeople {
  return new Set([...base.personKeys, ...[...base.filingKeys].map((key) => `filing:${key}`)]);
}

function gzLines(bytes: Uint8Array): string[] {
  const lines = gunzipSync(bytes).toString('utf8').split('\n');
  if (lines.at(-1) === '') {
    lines.pop();
  }
  return lines;
}

/** `<outDir>/full/`: its manifest and the four files the selection reads, each checked against the manifest. */
async function readBase(outDir: string): Promise<BaseSample> {
  const dir = join(outDir, FULL_DIR);
  let manifestText: string;
  try {
    manifestText = await readFile(join(dir, MANIFEST_FILE), 'utf8');
  } catch {
    throw new SampleError('sample.base_missing', `${FULL_DIR}/${MANIFEST_FILE} does not exist`);
  }
  const manifest = BundleManifestSchema.safeParse(JSON.parse(manifestText) as unknown);
  if (!manifest.success || manifest.data.kind !== 'full') {
    throw new SampleError(
      'sample.base_missing',
      `${FULL_DIR}/${MANIFEST_FILE} is not a full manifest`,
    );
  }
  const files = manifest.data.files;
  const read = async <T>(name: string, schema: z.ZodType<T>): Promise<T[]> => {
    const entry = files.find((file) => file.name === name);
    if (entry === undefined) {
      throw new SampleError('sample.base_missing', `the base manifest lists no ${name} file`);
    }
    let bytes: Uint8Array;
    try {
      bytes = await readFile(join(dir, entry.path));
    } catch {
      throw new SampleError('sample.base_missing', `${FULL_DIR}/${entry.path} does not exist`);
    }
    if (bytes.byteLength !== entry.bytes || sha256Hex(bytes) !== entry.sha256) {
      throw new SampleError(
        'sample.base_missing',
        `${FULL_DIR}/${entry.path} differs from its manifest`,
      );
    }
    const out: T[] = [];
    for (const [i, line] of gzLines(bytes).entries()) {
      const parsed = parseLine(line, schema);
      if (parsed === null) {
        throw new SampleError(
          'sample.base_missing',
          `${name} line ${String(i + 1)} fails its schema`,
        );
      }
      out.push(parsed);
    }
    return out;
  };
  return baseSampleFrom({
    people: await read('people', BPersonSchema),
    officeholders: await read('officeholders', BOfficeholderSchema),
    offices: await read('offices', BOfficeSchema),
    filings: await read('filings', BFilingSchema),
  });
}

function parseLine<T>(line: string, schema: z.ZodType<T>): T | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------------------------
// The source (step 1)

type Source = { manifest: KindManifest; rows: MoneySourceRows; attribution: Uint8Array };

function bundleKey(version: string, path: string): string {
  const folder = `bundles/${version}/`;
  const key = posix.normalize(path.startsWith('bundles/') ? path : `${folder}${path}`);
  if (!key.startsWith(folder) || key.split('/').includes('..')) {
    throw new SampleError('sample.source_invalid', `the manifest path ${path} leaves its bundle`);
  }
  try {
    return bucketKeys.bundleFile(version, key.slice(folder.length));
  } catch {
    throw new SampleError('sample.source_invalid', `the manifest path ${path} is not a bundle key`);
  }
}

const isMoneyFile = (name: string): name is MoneyFileName =>
  (MONEY_FILES_R6 as readonly string[]).includes(name);

async function readSource(store: DataBucket): Promise<Source> {
  const pointer = await store.readIndexFile(moneyPointerKey(), KindPointerSchema);
  if (pointer === null || pointer.kind !== 'money') {
    throw new SampleError('sample.money_bundle_missing', 'no published money bundle');
  }
  let manifest: KindManifest | null;
  try {
    manifest = await store.getJson(pointer.manifest, KindManifestSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      throw new SampleError('sample.source_invalid', `${MANIFEST_FILE} fails its schema`);
    }
    throw error;
  }
  if (manifest === null) {
    throw new SampleError(
      'sample.money_bundle_missing',
      `the ${MANIFEST_FILE} it names does not exist`,
    );
  }
  if (manifest.kind !== 'money' || manifest.version !== pointer.version) {
    throw new SampleError(
      'sample.source_invalid',
      `${MANIFEST_FILE} is not the pointer's money bundle`,
    );
  }
  const rows: Partial<Record<MoneyFileName, unknown[]>> = {};
  for (const entry of manifest.files) {
    if (!isMoneyFile(entry.name) || entry.part !== '' || rows[entry.name] !== undefined) {
      throw new SampleError(
        'sample.source_invalid',
        `${MANIFEST_FILE} lists ${entry.name} wrongly`,
      );
    }
    const bytes = await store.getBytes(bundleKey(manifest.version, entry.path));
    if (bytes === null) {
      throw new SampleError('sample.source_invalid', `${entry.name} does not exist`);
    }
    if (bytes.byteLength !== entry.bytes || sha256Hex(bytes) !== entry.sha256) {
      throw new SampleError(
        'sample.source_invalid',
        `${entry.name} differs from its manifest entry`,
      );
    }
    let lines: string[];
    try {
      lines = gzLines(bytes);
    } catch {
      throw new SampleError('sample.source_invalid', `${entry.name} is not gzip`);
    }
    const schema = MONEY_ROW_SCHEMAS[entry.name];
    const list: unknown[] = [];
    for (const [i, line] of lines.entries()) {
      const parsed = parseLine(line, schema);
      if (parsed === null) {
        throw new SampleError(
          'sample.source_invalid',
          `${entry.name} line ${String(i + 1)} fails its schema`,
        );
      }
      list.push(parsed);
    }
    rows[entry.name] = list;
  }
  if (manifest.attribution_path === null) {
    throw new SampleError('sample.source_invalid', `${MANIFEST_FILE} names no attribution file`);
  }
  const attribution = await store.getBytes(bundleKey(manifest.version, manifest.attribution_path));
  if (attribution === null) {
    throw new SampleError('sample.source_invalid', `${ATTRIBUTION_FILE} does not exist`);
  }
  return { manifest, rows: rows as MoneySourceRows, attribution };
}

// ---------------------------------------------------------------------------------------------
// Selection (step 3)

const CONTRIBUTION_CHANNELS: ReadonlySet<string> = new Set([
  'direct',
  'earmarked_through',
  'via_jfc',
  'jfc_transfer',
]);
const SPENDING_CHANNELS: ReadonlySet<string> = new Set([
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
]);

function keyError(file: MoneyFileName, key: string): SampleError {
  return new SampleError('sample.source_invalid', `a ${file} key does not parse: ${key}`);
}

/** A receipt's recipient slot and its via_jfc joint committee, by L-money-keys' parser; null for a row no federal link reaches. */
function receiptSlot(
  key: string,
): { cycle: number; filerId: string; jfcCommitteeId: string | null } | null {
  const parts = parseMoneyRowKey(key);
  if (parts === null) {
    throw keyError('money_receipts', key);
  }
  if (parts.form === 'federal_contribution' && CONTRIBUTION_CHANNELS.has(parts.channel)) {
    return {
      cycle: parts.cycle,
      filerId: parts.recipientCommitteeId,
      jfcCommitteeId: parts.jfcCommitteeId,
    };
  }
  if (parts.form === 'federal_spending' && SPENDING_CHANNELS.has(parts.channel)) {
    return { cycle: parts.cycle, filerId: parts.candidateId, jfcCommitteeId: null };
  }
  return null;
}

/** The rows of the source the base sample's people reach (PIPE-sample-money-records step 3), comparisons not yet recomputed. */
export function selectMoneyRows(source: MoneySourceRows, kept: KeptPeople): MoneySourceRows {
  // Finance links and person cycles of kept people.
  const links = (source.finance_filer_links ?? []).filter((link) => {
    const parts = parseFinanceLinkKey(link.source_key);
    if (parts === null) {
      throw keyError('finance_filer_links', link.source_key);
    }
    return kept.has(parts.personKey);
  });
  const personCycles = (source.money_person_cycles ?? []).filter((row) => {
    const parts = parsePersonCycleKey(row.source_key);
    if (parts === null) {
      throw keyError('money_person_cycles', row.source_key);
    }
    return kept.has(parts.personKey);
  });
  const linkedFilers = new Set<string>();
  for (const link of links) {
    const parts = parseFinanceLinkKey(link.source_key);
    if (parts !== null) {
      linkedFilers.add(`${String(parts.cycle)}|${parts.filerId}`);
    }
  }

  // Receipts reached through a kept link of their cycle.
  const sourceEntities = new Map(
    (source.donor_entities ?? []).map((entity) => [entity.source_key, entity]),
  );
  const e0 = new Set<string>();
  const receipts = (source.money_receipts ?? []).filter((row) => {
    const slot = receiptSlot(row.source_key);
    if (slot === null || !linkedFilers.has(`${String(slot.cycle)}|${slot.filerId}`)) {
      return false;
    }
    e0.add(row.entity_key);
    if (slot.jfcCommitteeId !== null) {
      const jfc = entityKey({ kind: 'fec', committeeId: slot.jfcCommitteeId });
      if (sourceEntities.has(jfc)) {
        e0.add(jfc);
      }
    }
    return true;
  });

  // Entities: those the receipts name, their links, and the entities those links name.
  const entityLinks = (source.entity_links ?? []).filter((link) => e0.has(link.from_entity_key));
  const keptEntities = new Set(e0);
  for (const link of entityLinks) {
    if (link.to_entity_key !== null && sourceEntities.has(link.to_entity_key)) {
      keptEntities.add(link.to_entity_key);
    }
  }
  const entities = (source.donor_entities ?? []).filter((e) => keptEntities.has(e.source_key));
  const groupKeys = new Set(entities.flatMap((e) => (e.group_key === null ? [] : [e.group_key])));
  const filers = (source.money_filers ?? []).filter((f) => keptEntities.has(f.entity_key));

  // Filings a kept receipt or filer cites.
  const cited = new Set<number>();
  for (const row of receipts) {
    for (const n of row.source_files ?? []) {
      cited.add(n);
    }
  }
  for (const filer of filers) {
    for (const filing of filer.raw_filings ?? []) {
      cited.add(filing.file_number);
    }
    for (const n of filer.file_numbers) {
      cited.add(n);
    }
  }

  const subjects = new Set([
    ...keptEntities,
    ...entityLinks.map((link) => link.source_key),
    ...receipts.map((row) => row.source_key),
  ]);
  return {
    entity_groups: (source.entity_groups ?? []).filter((g) => groupKeys.has(g.source_key)),
    donor_entities: entities,
    donor_entity_names: (source.donor_entity_names ?? []).filter((n) =>
      keptEntities.has(n.entity_key),
    ),
    entity_links: entityLinks,
    money_scopes: (source.money_scopes ?? []).filter((s) => s.source_key === 'federal'),
    money_filers: filers,
    money_filings: (source.money_filings ?? []).filter((f) => cited.has(f.file_number)),
    finance_filer_links: links,
    money_receipts: receipts,
    money_person_cycles: personCycles,
    money_comparisons: (source.money_comparisons ?? []).filter((c) =>
      keptEntities.has(c.entity_key),
    ),
    label_changes: (source.label_changes ?? []).filter((c) => subjects.has(c.subject_key)),
    override_resolutions: [],
    record_report_resolutions: [],
  };
}

/** Every file of a revision 6 money bundle, an absent one empty. */
function fullRows(rows: MoneySourceRows): MoneyRows {
  const out: Partial<Record<MoneyFileName, unknown[]>> = {};
  for (const name of MONEY_FILES_R6) {
    out[name] = [...(rows[name] ?? [])];
  }
  return out as MoneyRows;
}

function holdersOf(base: BaseSample): GateContext['currentOfficeholders'] {
  return [...base.currentFederalOfficeholders]
    .sort(([a], [b]) => byteOrder(a, b))
    .map(([personKey, chamber]) => ({ personKey, officeType: OFFICE_TYPE_OF_CHAMBER[chamber] }));
}

/**
 * The comparisons over the kept rows (step 5): money-build's own builder, which money_gate_13
 * recomputes with, on the kept receipts and links, the base sample's current federal
 * officeholders and the kept filers' spender facts. `now` is the source manifest's `created_at`.
 */
export function recomputeComparisons(
  rows: MoneySourceRows,
  base: BaseSample,
  now: string,
): BMoneyComparison[] {
  const all = fullRows(rows);
  return buildComparisons({
    rows: all.money_receipts,
    links: all.finance_filer_links,
    currentOfficeholders: holdersOf(base),
    spenders: spendersOf(all),
    now,
  });
}

// ---------------------------------------------------------------------------------------------
// Manifest and writing (step 6)

/** The sample's manifest: the source's, versioned `sample-`, with the written files, no reports and the copied attribution. */
export function sampleManifest(
  source: KindManifest,
  files: KindManifest['files'],
  meta: { now: Date; gitSha: string },
): KindManifest {
  return KindManifestSchema.parse({
    format: source.format,
    kind: source.kind,
    version: `sample-${source.version}`,
    schema_version: source.schema_version,
    schema_revision: source.schema_revision,
    created_at: meta.now.toISOString(),
    git_sha: meta.gitSha,
    scopes: source.scopes,
    bodies: source.bodies,
    rule_version: source.rule_version,
    rubric_version: source.rubric_version,
    files,
    datasets: source.datasets,
    checks: source.checks,
    reports_path: null,
    attribution_path: ATTRIBUTION_FILE,
  });
}

/** The gates of a sample, as the bundle writer runs them; throws naming each failing gate. */
function runGates(rows: MoneyRows, base: BaseSample): void {
  const results = [
    ...checkMoneyGates(rows, {
      currentOfficeholders: holdersOf(base),
      previous: null,
      files: loadFundingFiles(repoRoot()),
    }),
    personalDataCheck(rows),
  ];
  const failed = results.filter((check) => !check.passed);
  if (failed.length > 0) {
    throw new SampleError(
      'sample.gate_failed',
      failed.map((check) => `${check.name} (${check.detail})`).join('; '),
    );
  }
}

/** The byte size of every file under `<outDir>/<kind>/`. */
export async function sampleKindBytes(outDir: string, kind: SampleKind): Promise<number> {
  let total = 0;
  const walk = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
      } else {
        total += (await stat(path)).size;
      }
    }
  };
  await walk(join(outDir, kind)); // each kind's folder is named after it
  return total;
}

type WrittenFile = { name: MoneyFileName; rows: number; bytes: number };

async function writeMoney(
  outDir: string,
  rows: MoneyRows,
  source: Source,
  meta: { now: Date; gitSha: string },
): Promise<{ manifest: KindManifest; files: WrittenFile[] }> {
  const tmp = join(outDir, TMP_DIR);
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  const entries: KindManifest['files'] = [];
  const written: WrittenFile[] = [];
  for (const name of MONEY_FILES_R6) {
    const encoded = encodeFile(rows[name] as unknown[], MONEY_ROW_SCHEMAS[name], name);
    const path = `${name}.ndjson.gz`;
    await writeFile(join(tmp, path), encoded.bytes);
    entries.push({
      name,
      part: '',
      path,
      sha256: encoded.sha256,
      bytes: encoded.bytes.byteLength,
      rows: encoded.rows,
    });
    written.push({ name, rows: encoded.rows, bytes: encoded.bytes.byteLength });
  }
  await writeFile(join(tmp, ATTRIBUTION_FILE), source.attribution);
  const manifest = sampleManifest(source.manifest, entries, meta);
  await writeFile(join(tmp, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);

  // The old folder is removed only once the new one is complete.
  const target = join(outDir, MONEY_DIR);
  const old = join(outDir, OLD_DIR);
  await rm(old, { recursive: true, force: true });
  let hadOld = true;
  try {
    await rename(target, old);
  } catch {
    hadOld = false;
  }
  await rename(tmp, target);
  if (hadOld) {
    await rm(old, { recursive: true, force: true });
  }
  return { manifest, files: written };
}

export type SampleKindsResult = {
  money: {
    sourceVersion: string;
    version: string;
    files: ReadonlyArray<{ name: MoneyFileName; rows: number; bytes: number }>;
    peopleKept: number;
    comparisonsRecomputed: number;
  } | null;
};

/**
 * Builds `<outDir>/money/` from the bundle `bundles/index/money.json` names in `opts.store`, for
 * the people of `<outDir>/full/`. Nothing is written unless every gate passes.
 */
export async function buildSampleKinds(opts: {
  store: DataBucket;
  outDir: string;
  kinds: readonly SampleKind[];
  now: Date;
  gitSha: string;
  /** Where `sample.money.done` is logged; nothing is logged without it. */
  log?: Logger;
}): Promise<SampleKindsResult> {
  if (opts.kinds.length === 0) {
    return { money: null };
  }
  const source = await readSource(opts.store);
  const base = await readBase(opts.outDir);
  const selected = selectMoneyRows(source.rows, keptPeople(base));
  const entities = new Set((selected.donor_entities ?? []).map((e) => e.source_key));
  const comparisons = recomputeComparisons(selected, base, source.manifest.created_at).filter(
    (row) => entities.has(row.entity_key),
  );
  const rows = fullRows({ ...selected, money_comparisons: comparisons });
  runGates(rows, base);
  const { manifest, files } = await writeMoney(opts.outDir, rows, source, {
    now: opts.now,
    gitSha: opts.gitSha,
  });
  const people = new Set([
    ...rows.finance_filer_links.map((link) => link.person_key),
    ...rows.money_person_cycles.map((row) => row.person_key),
  ]);
  const result = {
    sourceVersion: source.manifest.version,
    version: manifest.version,
    files,
    peopleKept: people.size,
    comparisonsRecomputed: comparisons.length,
  };
  opts.log?.info('sample.money.done', {
    sourceVersion: result.sourceVersion,
    version: result.version,
    rows: Object.fromEntries(files.map((file) => [file.name, file.rows])),
    peopleKept: result.peopleKept,
    comparisonsRecomputed: result.comparisonsRecomputed,
    bytes: await sampleKindBytes(opts.outDir, 'money'),
  });
  return { money: result };
}
