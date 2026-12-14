// PIPE-sample-money-records: the sample `money` and `records` folders seed step 090-money-records
// loads, copied from the newest published bundles of each kind for the base sample's people
// (08 B-sample). Rows are copied, never made up; the comparisons and the topic lists' counts and
// aggregates are recomputed over the kept rows, and the owner's topic approvals are stood in for,
// for the sample only, so every gate holds with no gate skipped (D-581). The builder reads
// `bundles/`, `reports/funding/` and the records stage output only, never writes to a bucket and
// never writes a pointer: a `sample-` version is never published (P8-66).
import { readFileSync } from 'node:fs';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  entityKey,
  parseFinanceLinkKey,
  parseMoneyRowKey,
  parsePersonCycleKey,
} from '@citizenrun/shared/funding';
import {
  KindManifestSchema,
  KindPointerSchema,
  MONEY_FILES_R7,
  MONEY_ROW_SCHEMAS,
} from '@citizenrun/shared/kinds';
import type { KindManifest, MoneyFileNameR7 } from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { BucketJsonError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { IssuesFileSchema } from '../lib/data-files.ts';
import { loadFundingFiles } from '../lib/data-files-funding.ts';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { loadRubricFiles } from '../lib/data-files-records.ts';
import type { RubricFile } from '../lib/data-files-records.ts';
import { parseDataYaml } from '../lib/data-files-yaml.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { moneyPointerKey } from '../money/bundle-rows.ts';
import type { MoneyRows } from '../money/bundle-rows.ts';
import { buildComparisons } from '../money/comparisons.ts';
import {
  checkMoneyGates,
  personalDataCheck,
  spendersOf,
  topicReferencesCheck,
} from '../money/gates.ts';
import type { GateContext, GateResult } from '../money/gates.ts';
import { topicLinesQueueOpen } from '../money/topics.ts';
import type { BMoneyComparison } from '../money/types.ts';
import { encodeFile, sha256Hex } from './files.ts';
import {
  ATTRIBUTION_FILE,
  MANIFEST_FILE,
  SampleError,
  bundleKey,
  byteOrder,
  gzLines,
  keptPeople,
  parseLine,
  readBase,
  swapFolder,
} from './sample-kinds-common.ts';
import type { BaseSample, KeptPeople } from './sample-kinds-common.ts';
import { buildRecordsSample } from './sample-kinds-records.ts';
import type { RecordsSampleAbsent, RecordsSampleResult } from './sample-kinds-records.ts';
import {
  applyTopicStandIns,
  readTopicQueues,
  sampleChecks,
  standInDateOf,
} from './sample-kinds-topics.ts';
import type { TopicQueueFile } from '../money/topics.ts';

export { SampleError, baseSampleFrom, keptPeople } from './sample-kinds-common.ts';
export type { BaseSample, KeptPeople, SampleErrorCode } from './sample-kinds-common.ts';
export type { RecordsSampleAbsent, RecordsSampleResult } from './sample-kinds-records.ts';

export const SAMPLE_KINDS = ['money', 'records'] as const;
export type SampleKind = (typeof SAMPLE_KINDS)[number];

/** The schema revision whose money bundles carry entity_topic_links and issue_money_lists (D-958). */
export const MONEY_TOPICS_REVISION = 14;
const REVISION_BELOW = `revision_below_${String(MONEY_TOPICS_REVISION)}`;

/** `--kinds`: a comma-separated list, each value once, in any order. */
export const SampleKindsSchema: z.ZodType<SampleKind[]> = z
  .string()
  .transform((value) => value.split(','))
  .pipe(
    z
      .array(z.enum(SAMPLE_KINDS))
      .min(1)
      .refine((kinds) => new Set(kinds).size === kinds.length, '--kinds names a kind twice'),
  );

type MoneyRow<F extends MoneyFileNameR7> = MoneyRows[F][number];

/** Parsed rows of a money bundle, by file. */
export type MoneySourceRows = { [F in MoneyFileNameR7]?: readonly MoneyRow<F>[] };

/** The data files the builder reads; each defaults to the repository's own. */
export type SampleInputs = {
  /** The funding files money_gate_01 to money_gate_14 read. */
  files: FundingFiles;
  /** The issue ids of `data/issues.yaml`, in sort order. */
  issueIds: readonly string[];
  /** DATA-funding-identity-terms. */
  identityTerms: readonly string[];
  /** DATA-rubric: the families records_gate_09 checks against. */
  rubric: ReadonlyMap<string, RubricFile>;
};

const MONEY_DIR = 'money';
const TMP_DIR = '.money-tmp';

const OFFICE_TYPE_OF_CHAMBER = { house: 'us-house', senate: 'us-senate' } as const;

// ---------------------------------------------------------------------------------------------
// The source (step 1)

type Source = {
  manifest: KindManifest;
  rows: MoneySourceRows;
  attribution: Uint8Array;
  queues: Map<string, TopicQueueFile>;
};

const isMoneyFile = (name: string): name is MoneyFileNameR7 =>
  (MONEY_FILES_R7 as readonly string[]).includes(name);

const TOPIC_FILES: readonly MoneyFileNameR7[] = ['entity_topic_links', 'issue_money_lists'];

/** A source below the topic revision, or one that does not list both topic files, is refused. */
export function checkTopicRevision(
  manifest: Pick<KindManifest, 'schema_revision' | 'files'>,
): void {
  if (
    manifest.schema_revision < MONEY_TOPICS_REVISION ||
    TOPIC_FILES.some((name) => !manifest.files.some((file) => file.name === name))
  ) {
    throw new SampleError('sample.source_invalid', REVISION_BELOW);
  }
}

async function readSource(store: DataBucket, issueIds: readonly string[]): Promise<Source> {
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
  checkTopicRevision(manifest);
  const rows: Partial<Record<MoneyFileNameR7, unknown[]>> = {};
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
  const queues = await readTopicQueues(store, manifest, issueIds);
  return { manifest, rows: rows as MoneySourceRows, attribution, queues };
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

function keyError(file: MoneyFileNameR7, key: string): SampleError {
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

/**
 * The rows of the source the base sample's people reach (PIPE-sample-money-records step 3), with
 * the kept entities' topic links and every issue's list (money_gate_11 needs all of them); the
 * comparisons not yet recomputed and the stand-ins not yet applied.
 */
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

  const topicLinks = (source.entity_topic_links ?? []).filter((link) =>
    keptEntities.has(link.entity_key),
  );
  const subjects = new Set([
    ...keptEntities,
    ...entityLinks.map((link) => link.source_key),
    ...receipts.map((row) => row.source_key),
    ...topicLinks.map((link) => link.source_key),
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
    entity_topic_links: topicLinks,
    issue_money_lists: [...(source.issue_money_lists ?? [])],
    label_changes: (source.label_changes ?? []).filter((c) => subjects.has(c.subject_key)),
    override_resolutions: [],
    record_report_resolutions: [],
  };
}

/** Every file of a topic-revision money bundle, an absent one empty. */
function fullRows(rows: MoneySourceRows): MoneyRows {
  const out: Partial<Record<MoneyFileNameR7, unknown[]>> = {};
  for (const name of MONEY_FILES_R7) {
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

/** A person's party from the base sample's `full/` people and filing rows; null when not known. */
export function partyOfBase(base: BaseSample): (personKey: string) => string | null {
  return (personKey) => base.parties.get(personKey) ?? null;
}

/** Steps 3 to 5 over a parsed source: the selection, the recomputed comparisons and the topic stand-ins. */
export function sampleMoneyRows(
  source: { manifest: Pick<KindManifest, 'created_at'>; rows: MoneySourceRows },
  queues: ReadonlyMap<string, TopicQueueFile>,
  base: BaseSample,
): MoneyRows {
  const selected = selectMoneyRows(source.rows, keptPeople(base));
  const entities = new Set((selected.donor_entities ?? []).map((e) => e.source_key));
  const comparisons = recomputeComparisons(selected, base, source.manifest.created_at).filter(
    (row) => entities.has(row.entity_key),
  );
  return applyTopicStandIns(fullRows({ ...selected, money_comparisons: comparisons }), queues, {
    standInDate: standInDateOf(source.manifest),
    partyOf: partyOfBase(base),
  });
}

// ---------------------------------------------------------------------------------------------
// Manifest and writing (step 6)

/** The sample's manifest: the source's, versioned `sample-`, with the written files, no reports and the copied attribution. */
export function sampleManifest(
  source: KindManifest,
  files: KindManifest['files'],
  meta: { now: Date; gitSha: string; checks?: KindManifest['checks'] },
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
    checks: meta.checks ?? source.checks,
    reports_path: null,
    attribution_path: ATTRIBUTION_FILE,
  });
}

/**
 * Every check of a sample as the bundle writer runs them: `topic_lines_queue_open`,
 * `topic_references`, money_gate_01 to money_gate_14 with the identity clause and every issue,
 * and `personal_data`. Throws naming each failing check.
 */
export function moneySampleChecks(
  rows: MoneyRows,
  base: BaseSample,
  inputs: Pick<SampleInputs, 'files' | 'issueIds' | 'identityTerms'>,
): GateResult[] {
  const federal = rows.money_scopes.find((scope) => scope.scope === 'federal');
  const queue = topicLinesQueueOpen(
    rows.issue_money_lists,
    inputs.issueIds,
    federal?.topic_lines_live ?? false,
  );
  const results: GateResult[] = [
    { name: 'topic_lines_queue_open', passed: !queue.open, detail: queue.detail },
    topicReferencesCheck(
      rows.entity_topic_links,
      new Set(rows.donor_entities.map((entity) => entity.source_key)),
      rows.issue_money_lists,
      inputs.issueIds,
    ),
    ...checkMoneyGates(rows, {
      currentOfficeholders: holdersOf(base),
      previous: null,
      files: inputs.files,
      identityTerms: inputs.identityTerms,
      issueIds: inputs.issueIds,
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
  return results;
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

type WrittenFile = { name: MoneyFileNameR7; rows: number; bytes: number };

async function writeMoney(
  outDir: string,
  rows: MoneyRows,
  source: Source,
  meta: { now: Date; gitSha: string; checks: KindManifest['checks'] },
): Promise<{ manifest: KindManifest; files: WrittenFile[] }> {
  const tmp = join(outDir, TMP_DIR);
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  const entries: KindManifest['files'] = [];
  const written: WrittenFile[] = [];
  for (const name of MONEY_FILES_R7) {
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
  await swapFolder(outDir, TMP_DIR, MONEY_DIR);
  return { manifest, files: written };
}

export type MoneySampleResult = {
  sourceVersion: string;
  version: string;
  files: ReadonlyArray<{ name: MoneyFileNameR7; rows: number; bytes: number }>;
  peopleKept: number;
  comparisonsRecomputed: number;
  /** issue id -> stand-in `entity_topic_links` rows */
  standIns: Readonly<Record<string, number>>;
};

export type SampleKindsResult = {
  money: MoneySampleResult | null;
  records: RecordsSampleResult | RecordsSampleAbsent | null;
};

/** The issue ids of `data/issues.yaml`, in sort order. */
function issueIdsOf(root: string): string[] {
  const path = join(root, 'data', 'issues.yaml');
  return IssuesFileSchema.parse(parseDataYaml(readFileSync(path, 'utf8'), path))
    .sort((a, b) => a.sort - b.sort)
    .map((issue) => issue.id);
}

async function defaultInputs(
  given: Partial<SampleInputs>,
  needRubric: boolean,
): Promise<SampleInputs> {
  const root = repoRoot();
  const files = given.files ?? loadFundingFiles(root);
  return {
    files,
    issueIds: given.issueIds ?? issueIdsOf(root),
    identityTerms: given.identityTerms ?? [...(files.identityTerms?.identity_terms ?? [])],
    rubric: given.rubric ?? (needRubric ? await loadRubricFiles(dataDir()) : new Map()),
  };
}

async function buildMoney(
  ctx: RunContext,
  opts: { outDir: string; gitSha: string },
  inputs: SampleInputs,
): Promise<MoneySampleResult> {
  const source = await readSource(ctx.bucket, inputs.issueIds);
  const base = await readBase(opts.outDir);
  const rows = sampleMoneyRows(source, source.queues, base);
  const own = moneySampleChecks(rows, base, inputs);
  const { manifest, files } = await writeMoney(opts.outDir, rows, source, {
    now: ctx.now,
    gitSha: opts.gitSha,
    checks: sampleChecks(source.manifest.checks, own),
  });
  const people = new Set([
    ...rows.finance_filer_links.map((link) => link.person_key),
    ...rows.money_person_cycles.map((row) => row.person_key),
  ]);
  const copied = new Set((source.rows.entity_topic_links ?? []).map((link) => link.source_key));
  const standIns: Record<string, number> = {};
  for (const list of rows.issue_money_lists) {
    standIns[list.issue_id] = rows.entity_topic_links.filter(
      (link) => link.issue_id === list.issue_id && !copied.has(link.source_key),
    ).length;
  }
  const result: MoneySampleResult = {
    sourceVersion: source.manifest.version,
    version: manifest.version,
    files,
    peopleKept: people.size,
    comparisonsRecomputed: rows.money_comparisons.length,
    standIns,
  };
  ctx.log.info('sample.money.done', {
    sourceVersion: result.sourceVersion,
    version: result.version,
    rows: Object.fromEntries(files.map((file) => [file.name, file.rows])),
    peopleKept: result.peopleKept,
    comparisonsRecomputed: result.comparisonsRecomputed,
    standIns: result.standIns,
    bytes: await sampleKindBytes(opts.outDir, 'money'),
  });
  return result;
}

/**
 * Builds `<outDir>/money/` from the bundle `bundles/index/money.json` names, and `<outDir>/records/`
 * from the one `bundles/index/records.json` names, for the people of `<outDir>/full/`, each kind
 * only when asked for. Nothing of a kind is written unless every gate of it passes; a records
 * source with no kept body at `listed` or above is a result, not an error, and writes nothing.
 */
export async function buildSampleKinds(opts: {
  ctx: RunContext;
  outDir: string;
  kinds: readonly SampleKind[];
  gitSha: string;
  inputs?: Partial<SampleInputs>;
}): Promise<SampleKindsResult> {
  if (opts.kinds.length === 0) {
    return { money: null, records: null };
  }
  const inputs = await defaultInputs(opts.inputs ?? {}, opts.kinds.includes('records'));
  const money = opts.kinds.includes('money')
    ? await buildMoney(opts.ctx, { outDir: opts.outDir, gitSha: opts.gitSha }, inputs)
    : null;
  const records = opts.kinds.includes('records')
    ? await buildRecordsSample(opts.ctx, {
        outDir: opts.outDir,
        gitSha: opts.gitSha,
        rubric: inputs.rubric,
        base: () => readBase(opts.outDir),
      })
    : null;
  return { money, records };
}
