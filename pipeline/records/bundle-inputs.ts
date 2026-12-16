// PIPE-records-bundle step 1: what `records-bundle` reads besides the scope outputs: the repository
// files, each scope's newest complete own-words output, the last published `records` bundle, and
// the fingerprint of all of it for the nothing-new rule.
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { Hex64Schema, IsoInstantSchema } from '@citizenrun/shared';
import {
  BLabelChangeSchema,
  BMemberVoteSchema,
  BRecordBodySchema,
  KindManifestSchema,
  KindPointerSchema,
} from '@citizenrun/shared/kinds';
import type {
  BMemberVote,
  BPersonQuote,
  BRecordBody,
  KindManifest,
  RecordsFileName,
} from '@citizenrun/shared/kinds';
import { z } from 'zod';
import { sha256Hex } from '../bundle/files.ts';
import type { LabelChangeRow } from '../disputes/records-types.ts';
import { MONEY_PREFIXES, RECORDS_PREFIXES, bucketKeys } from '../lib/bucket.ts';
import { loadIssues } from '../lib/data-files.ts';
import { loadRecordsFiles, loadRubricFiles } from '../lib/data-files-records.ts';
import type {
  LabelOverrideEntry,
  RecordsAuditsFile,
  RecordsBodyEntry,
  RecordsCorrectionEntry,
  RecordsFairnessFile,
  RubricFile,
} from '../lib/data-files-records.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { loadSocrataVoteSets } from '../lib/data-files-minutes.ts';
import type { SocrataVoteSetsFile } from '../lib/data-files-minutes.ts';
import { OWN_WORDS_STAGE, PERSON_QUOTES_FILE } from './own-words.ts';
import { byteOrder } from './bundle-assemble.ts';

/** The repository files the bundle reads; a test passes its own. */
export type RecordsBundleInputs = {
  readonly bodies: readonly RecordsBodyEntry[];
  readonly rubric: ReadonlyMap<string, RubricFile>;
  readonly labelOverrides: readonly LabelOverrideEntry[];
  readonly corrections: readonly RecordsCorrectionEntry[];
  readonly fairness: RecordsFairnessFile;
  readonly audits: ReadonlyMap<string, RecordsAuditsFile>;
  /** The issue ids of `data/issues.yaml`. */
  readonly issues: readonly string[];
  /** The listed Socrata vote sets (`data/records/socrata-vote-sets.yaml`); the repository's when absent. */
  readonly socrataVoteSets?: SocrataVoteSetsFile | null;
};

/** The repository's own files under `data/`. */
export async function loadRecordsBundleInputs(): Promise<RecordsBundleInputs> {
  const files = loadRecordsFiles(repoRoot());
  const issues = await loadIssues(dataDir());
  return {
    bodies: files.bodies ?? [],
    rubric: await loadRubricFiles(dataDir()),
    labelOverrides: files.labelOverrides ?? [],
    corrections: files.corrections ?? [],
    fairness: files.fairness ?? [],
    audits: files.audits,
    issues: [...issues].sort((a, b) => a.sort - b.sort).map((issue) => issue.id),
    socrataVoteSets: loadSocrataVoteSets(dataDir()),
  };
}

/** The record scopes of the bodies, each once, in body `sort` order. */
export function recordScopes(bodies: readonly RecordsBodyEntry[]): string[] {
  const out: string[] = [];
  for (const body of [...bodies].sort((a, b) => a.sort - b.sort)) {
    if (!out.includes(body.scope)) out.push(body.scope);
  }
  return out;
}

const LooseRowSchema = z.record(z.string(), z.unknown());

/**
 * The person quotes of the newest complete `s13-own-words` output of a scope, with the file's
 * SHA-256; null when the scope has none or its file does not match `_meta.json`.
 */
export async function readOwnWordsQuotes(
  ctx: RunContext,
  scope: string,
): Promise<{ rows: BPersonQuote[]; sha256: string } | null> {
  const meta = await readStageMeta(ctx.bucket, OWN_WORDS_STAGE, scope);
  const entry = meta?.files.find((file) => file.name === PERSON_QUOTES_FILE);
  if (entry === undefined) {
    return null;
  }
  const rows: BPersonQuote[] = [];
  try {
    for await (const row of readStageRows(
      ctx.bucket,
      OWN_WORDS_STAGE,
      scope,
      PERSON_QUOTES_FILE,
      LooseRowSchema,
    )) {
      rows.push(row as unknown as BPersonQuote);
    }
  } catch (error) {
    if (error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError) {
      return null;
    }
    throw error;
  }
  return { rows, sha256: entry.sha256 };
}

/** `bundles/index/records.json`, the records kind's pointer. */
export function recordsPointerKey(): string {
  return `${bucketKeys.bundlesIndexPrefix()}records.json`;
}

/** The last published `records` bundle: what gate 10, the stage dates, the change log and the dispute checks read. */
export type PreviousBundle = {
  readonly version: string;
  readonly manifest: KindManifest;
  readonly rows: {
    readonly record_bodies: readonly BRecordBody[];
    readonly member_votes: readonly BMemberVote[];
    readonly label_changes: readonly LabelChangeRow[];
  };
};

/** A file of the last bundle that is missing or does not match its manifest. */
export class PreviousBundleInvalid extends Error {
  override readonly name = 'PreviousBundleInvalid';

  constructor(file: string) {
    super(`the last published records bundle's ${file} is missing or does not match its manifest`);
  }
}

async function previousFile<T>(
  ctx: RunContext,
  manifest: KindManifest,
  name: RecordsFileName,
  schema: z.ZodType<T>,
): Promise<T[]> {
  const out: T[] = [];
  for (const entry of manifest.files.filter((file) => file.name === name)) {
    const bytes = await ctx.bucket.getBytes(bucketKeys.bundleFile(manifest.version, entry.path));
    if (bytes === null || sha256Hex(bytes) !== entry.sha256) {
      throw new PreviousBundleInvalid(entry.path);
    }
    for (const line of gunzipSync(bytes).toString('utf8').split('\n')) {
      if (line !== '') {
        const parsed = schema.safeParse(JSON.parse(line) as unknown);
        if (!parsed.success) throw new PreviousBundleInvalid(entry.path);
        out.push(parsed.data);
      }
    }
  }
  return out;
}

/** The last published `records` bundle named by its pointer, or null on the first publish. */
export async function readPreviousBundle(ctx: RunContext): Promise<PreviousBundle | null> {
  const pointer = await ctx.bucket.readIndexFile(recordsPointerKey(), KindPointerSchema);
  if (pointer === null) {
    return null;
  }
  const manifest = await ctx.bucket.getJson(pointer.manifest, KindManifestSchema);
  if (manifest?.kind !== 'records') {
    throw new PreviousBundleInvalid('manifest.json');
  }
  return {
    version: manifest.version,
    manifest,
    rows: {
      record_bodies: await previousFile(ctx, manifest, 'record_bodies', BRecordBodySchema),
      member_votes: await previousFile(ctx, manifest, 'member_votes', BMemberVoteSchema),
      label_changes: await previousFile(ctx, manifest, 'label_changes', BLabelChangeSchema),
    },
  };
}

/** `pipeline-state/records/last-bundle.json`: the inputs of the last bundle this pipeline published. */
export const LastRecordsBundleSchema = z.strictObject({
  version: z.string().regex(/^\d{8}T\d{6}Z-records$/),
  inputs: z.record(z.string().min(1).max(600), Hex64Schema),
  published_at: IsoInstantSchema,
});
export type LastRecordsBundle = z.infer<typeof LastRecordsBundleSchema>;

export function lastBundleKey(): string {
  return `${RECORDS_PREFIXES.state}last-bundle.json`;
}

function sha256Text(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** JSON with object keys in byte order, so a value's fingerprint does not depend on key order. */
function canonical(value: unknown): string {
  if (value instanceof Map) {
    return canonical(Object.fromEntries([...value.entries()]));
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonical(item)).join(',')}]`;
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => byteOrder(a, b));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  }
  return value === undefined ? 'null' : JSON.stringify(value);
}

const REPORT_EXPORT = /^record-reports\/\d{4}-\d{2}-\d{2}\/[A-Za-z0-9-]{1,64}\.ndjson\.gz$/;
const OVERRIDES_EXPORT = `${MONEY_PREFIXES.recordOverrides}current.ndjson.gz`;

async function localFiles(dir: string): Promise<string[]> {
  try {
    const entries = await readdir(dir, { recursive: true });
    return entries.map((entry) => relative(dir, join(dir, entry)).split(sep).join('/')).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/**
 * The SHA-256 of everything a bundle is built from: each scope output's files, each own-words
 * output's quotes (its report changes with every run's fetches and is left out), each data file
 * read, the exports in the home and in `exportsDir`, and the `full` bundle's version.
 */
export async function inputFingerprint(
  ctx: RunContext,
  i: {
    scopes: readonly { scope: string; fileSha: Readonly<Record<string, string>> }[];
    ownWords: readonly { scope: string; sha256: string }[];
    /** Each documents output's files (`s13-records-documents`). */
    documents?: readonly { scope: string; fileSha: Readonly<Record<string, string>> }[];
    inputs: RecordsBundleInputs;
    exportsDir: string | null;
    fullVersion: string;
  },
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const { scope, fileSha } of i.scopes) {
    for (const [name, sha] of Object.entries(fileSha)) {
      out[`s13-records/${scope}/${name}`] = sha;
    }
  }
  for (const { scope, sha256 } of i.ownWords) {
    out[`s13-own-words/${scope}/${PERSON_QUOTES_FILE}`] = sha256;
  }
  for (const { scope, fileSha } of i.documents ?? []) {
    for (const [name, sha] of Object.entries(fileSha)) {
      out[`s13-records-documents/${scope}/${name}`] = sha;
    }
  }
  const data: Record<string, unknown> = {
    bodies: i.inputs.bodies,
    rubric: i.inputs.rubric,
    label_overrides: i.inputs.labelOverrides,
    corrections: i.inputs.corrections,
    fairness: i.inputs.fairness,
    audits: i.inputs.audits,
    issues: i.inputs.issues,
  };
  for (const [name, value] of Object.entries(data)) {
    out[`data/${name}`] = sha256Text(canonical(value));
  }
  for await (const info of ctx.bucket.list(MONEY_PREFIXES.recordReports)) {
    if (!REPORT_EXPORT.test(info.key)) continue;
    const bytes = await ctx.bucket.getBytes(info.key);
    if (bytes !== null) out[`home/${info.key}`] = sha256Hex(bytes);
  }
  const overrides = await ctx.bucket.getBytes(OVERRIDES_EXPORT);
  if (overrides !== null) out[`home/${OVERRIDES_EXPORT}`] = sha256Hex(overrides);
  if (i.exportsDir !== null) {
    for (const path of await localFiles(i.exportsDir)) {
      if (REPORT_EXPORT.test(path) || path === OVERRIDES_EXPORT) {
        out[`exports-dir/${path}`] = sha256Hex(await readFile(join(i.exportsDir, path)));
      }
    }
  }
  out.full = sha256Text(i.fullVersion);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => byteOrder(a, b)));
}

/** True when the last publish was built from exactly these inputs. */
export function sameInputs(
  last: LastRecordsBundle | null,
  inputs: Readonly<Record<string, string>>,
): boolean {
  if (last === null) return false;
  const keys = Object.keys(inputs);
  return (
    keys.length === Object.keys(last.inputs).length &&
    keys.every((key) => last.inputs[key] === inputs[key])
  );
}
