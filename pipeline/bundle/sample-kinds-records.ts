// The sample `records` folder (PIPE-sample-money-records steps 1, 4 to 7, from 15). Built only from
// a published `records` bundle in which a kept body is `listed` or above; with none, the folder is
// left as it is and the result says why (D-577 Changed, D-581 Changed). For the sample only, as
// PIPE-spike-labels does for its worksheets, kept bodies at `listed` or above are `directed` with
// a passed audit, kept labels `audited`, a direction the bundle withholds (INV-79) is taken from
// the pipeline's own `s13-records` output, and the kept people's claims are made by claims.ts in
// the audit's preview mode. No counting code lives here (INV-71).
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  KindManifestSchema,
  KindPointerSchema,
  RECORDS_FILES_R19,
  RECORDS_FILES_R7,
  RECORDS_FILE_PART,
  RECORDS_ROW_SCHEMAS,
} from '@citizenrun/shared/kinds';
import type {
  BIssueFamily,
  BMeasureLabel,
  BPersonDocument,
  BPositionClaim,
  BRecordBody,
  KindManifest,
  RecordsBundleFileName,
  RecordsFileName,
} from '@citizenrun/shared/kinds';
import { BucketJsonError } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { RubricFile } from '../lib/data-files-records.ts';
import type { RunContext } from '../lib/runner.ts';
import type { FinalRows } from '../records/bundle-assemble.ts';
import { encodePersonDocuments } from '../records/bundle-documents.ts';
import { POSITION_SUMMARIES_FILE, encodePositionSummaries } from '../records/summary-bundle.ts';
import { checkRecordsGates, personalDataCheck } from '../records/bundle-gates.ts';
import { recordsPointerKey } from '../records/bundle-inputs.ts';
import { readScopeOutput } from '../records/bundle-rows.ts';
import { directedMeasures } from '../records/bundle-visibility.ts';
import {
  bodiesWithFiles,
  encodeRecordsFiles,
  filePath,
  rowParts,
} from '../records/bundle-write.ts';
import { buildVoteClaims } from '../records/claims.ts';
import type { ClaimRows } from '../records/claims.ts';
import { issueFamilyRows } from '../records/rubric.ts';
import { buildSponsorshipClaims } from '../records/sponsors.ts';
import { sha256Hex } from './files.ts';
import {
  ATTRIBUTION_FILE,
  MANIFEST_FILE,
  SampleError,
  bundleKey,
  byteOrder,
  gzLines,
  keptPeople,
  parseLine,
  swapFolder,
} from './sample-kinds-common.ts';
import type { BaseSample, KeptPeople } from './sample-kinds-common.ts';

/** The bodies the sample keeps where the source has them (step 4). */
export const RECORDS_SAMPLE_BODIES = [
  'us-house',
  'us-senate',
  'nc-house',
  'nc-senate',
  'wa-house',
  'wa-senate',
] as const;

export type RecordsSampleResult = {
  sourceVersion: string;
  version: string;
  files: ReadonlyArray<{ name: RecordsBundleFileName; part: string; rows: number; bytes: number }>;
  peopleKept: number;
  claimsComputed: number;
};

export type RecordsSampleAbsent = { absent: 'no_records_bundle' | 'no_listed_body' };

type YesMeans = BMeasureLabel['yes_means'];

const RECORDS_DIR = 'records';
const TMP_DIR = '.records-tmp';
/** The per-body checks of a records manifest, `<prefix>:<body key>`. */
const PER_BODY_PREFIXES = ['motion_rules', 'recall', 'people_missing'] as const;

/** The files the pipeline's records writer composes: every revision 19 file but the executive actions, and the position summaries. */
const isRecordsFile = (name: string): name is RecordsBundleFileName =>
  name === POSITION_SUMMARIES_FILE ||
  (name !== 'executive_actions' && (RECORDS_FILES_R19 as readonly string[]).includes(name));

/** The committee and attendance files: checked like every file, and kept by no sample. */
const SERVICE_FILES: ReadonlySet<string> = new Set([
  'record_committees',
  'committee_seats',
  'member_attendance',
]);

function emptyRecordsRows(): FinalRows {
  const out: Partial<Record<RecordsFileName, unknown[]>> = {};
  for (const name of RECORDS_FILES_R7) {
    out[name] = [];
  }
  return out as FinalRows;
}

// ---------------------------------------------------------------------------------------------
// The source (steps 1 and 7)

/**
 * `documents` is the source's person_documents rows, or null when its manifest lists no such file
 * (a bundle below revision 16). The sample keeps none of them (step 4), and lists an empty file
 * only when its source lists one.
 */
type RecordsSource = {
  manifest: KindManifest;
  rows: FinalRows;
  documents: BPersonDocument[] | null;
  /** Whether the source's manifest lists a position_summaries file; the sample keeps none of its rows. */
  summaries: boolean;
  attribution: Uint8Array;
};

/** The published `records` bundle, every file and part checked and parsed strictly; null without a valid pointer. */
async function readRecordsSource(store: DataBucket): Promise<RecordsSource | null> {
  let pointer;
  try {
    pointer = await store.readIndexFile(recordsPointerKey(), KindPointerSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      return null;
    }
    throw error;
  }
  if (pointer === null || pointer.kind !== 'records') {
    return null;
  }
  let manifest: KindManifest | null;
  try {
    manifest = await store.getJson(pointer.manifest, KindManifestSchema);
  } catch (error) {
    if (error instanceof BucketJsonError) {
      throw new SampleError('sample.source_invalid', `records ${MANIFEST_FILE} fails its schema`);
    }
    throw error;
  }
  if (manifest === null) {
    throw new SampleError('sample.source_invalid', `the records ${MANIFEST_FILE} does not exist`);
  }
  if (manifest.kind !== 'records' || manifest.version !== pointer.version) {
    throw new SampleError(
      'sample.source_invalid',
      `${MANIFEST_FILE} is not the pointer's records bundle`,
    );
  }
  const rows = emptyRecordsRows();
  let documents: BPersonDocument[] | null = null;
  let summaries = false;
  const seen = new Set<string>();
  for (const entry of manifest.files) {
    const label = entry.part === '' ? entry.name : `${entry.name} ${entry.part}`;
    if (
      !isRecordsFile(entry.name) ||
      (RECORDS_FILE_PART[entry.name] === 'none') !== (entry.part === '') ||
      seen.has(`${entry.name}|${entry.part}`)
    ) {
      throw new SampleError('sample.source_invalid', `${MANIFEST_FILE} lists ${label} wrongly`);
    }
    seen.add(`${entry.name}|${entry.part}`);
    const bytes = await store.getBytes(bundleKey(manifest.version, entry.path));
    if (bytes === null) {
      throw new SampleError('sample.source_invalid', `${label} does not exist`);
    }
    if (bytes.byteLength !== entry.bytes || sha256Hex(bytes) !== entry.sha256) {
      throw new SampleError('sample.source_invalid', `${label} differs from its manifest entry`);
    }
    let lines: string[];
    try {
      lines = gzLines(bytes);
    } catch {
      throw new SampleError('sample.source_invalid', `${label} is not gzip`);
    }
    const schema = RECORDS_ROW_SCHEMAS[entry.name];
    let list: unknown[];
    if (SERVICE_FILES.has(entry.name)) {
      list = [];
    } else if (entry.name === POSITION_SUMMARIES_FILE) {
      summaries = true;
      list = [];
    } else if (entry.name === 'person_documents') {
      documents = [];
      list = documents;
    } else {
      list = rows[entry.name as RecordsFileName];
    }
    for (const [i, line] of lines.entries()) {
      const parsed = parseLine(line, schema);
      if (parsed === null) {
        throw new SampleError(
          'sample.source_invalid',
          `${label} line ${String(i + 1)} fails its schema`,
        );
      }
      list.push(parsed);
    }
  }
  if (manifest.attribution_path === null) {
    throw new SampleError('sample.source_invalid', `${MANIFEST_FILE} names no attribution file`);
  }
  const attribution = await store.getBytes(bundleKey(manifest.version, manifest.attribution_path));
  if (attribution === null) {
    throw new SampleError('sample.source_invalid', `${ATTRIBUTION_FILE} does not exist`);
  }
  return { manifest, rows, documents, summaries, attribution };
}

/** The kept bodies the source has, in RECORDS_SAMPLE_BODIES order. */
export function keptBodiesOf(bodies: readonly Pick<BRecordBody, 'source_key'>[]): string[] {
  const present = new Set(bodies.map((body) => body.source_key));
  return RECORDS_SAMPLE_BODIES.filter((key) => present.has(key));
}

/** True when a kept body of the source is at `listed` or `directed` (step 7). */
export function hasListedBody(
  bodies: readonly Pick<BRecordBody, 'source_key' | 'stage'>[],
): boolean {
  const kept = new Set<string>(RECORDS_SAMPLE_BODIES);
  return bodies.some((body) => kept.has(body.source_key) && body.stage !== 'off');
}

// ---------------------------------------------------------------------------------------------
// Selection (step 8)

/**
 * The kept bodies, every family, the kept people's members, votes, claims and quotes in kept
 * bodies, their sponsor rows on measures of kept scopes, every roll call, measure, version and
 * label those reference, and the label changes of kept measures. No resolution rows.
 */
export function selectRecordsRows(source: FinalRows, kept: KeptPeople): FinalRows {
  const bodies = new Set(keptBodiesOf(source.record_bodies));
  const scopes = new Set(
    source.record_bodies.filter((body) => bodies.has(body.source_key)).map((body) => body.scope),
  );
  const rollCallBody = new Map(source.roll_calls.map((rc) => [rc.source_key, rc.body_key]));
  const measureScope = new Map(source.measures.map((m) => [m.source_key, m.scope]));
  const inKeptBody = (rollCallKey: string | null): boolean =>
    rollCallKey !== null && bodies.has(rollCallBody.get(rollCallKey) ?? '');

  const members = source.record_body_members.filter(
    (row) => kept.has(row.person_key) && bodies.has(row.body_key),
  );
  const votes = source.member_votes.filter(
    (row) => kept.has(row.person_key) && inKeptBody(row.roll_call_key),
  );
  const claims = source.position_claims.filter(
    (row) => kept.has(row.person_key) && bodies.has(row.body_key),
  );
  const quotes = source.person_quotes.filter(
    (row) =>
      kept.has(row.person_key) && (row.roll_call_key === null || inKeptBody(row.roll_call_key)),
  );
  const sponsors = source.measure_sponsors.filter(
    (row) => kept.has(row.person_key) && scopes.has(measureScope.get(row.measure_key) ?? ''),
  );

  const rollCallKeys = new Set<string>();
  const measureKeys = new Set<string>();
  for (const vote of votes) rollCallKeys.add(vote.roll_call_key);
  for (const quote of quotes) {
    if (quote.roll_call_key !== null) rollCallKeys.add(quote.roll_call_key);
  }
  for (const claim of claims) {
    for (const entry of claim.evidence) {
      if (entry.type === 'roll_call' && inKeptBody(entry.key)) rollCallKeys.add(entry.key);
      if (entry.type === 'measure' && measureScope.has(entry.key)) measureKeys.add(entry.key);
    }
  }
  const rollCalls = source.roll_calls.filter((rc) => rollCallKeys.has(rc.source_key));
  for (const rc of rollCalls) measureKeys.add(rc.measure_key);
  for (const sponsor of sponsors) measureKeys.add(sponsor.measure_key);

  return {
    ...emptyRecordsRows(),
    record_bodies: source.record_bodies.filter((body) => bodies.has(body.source_key)),
    issue_families: [...source.issue_families],
    measures: source.measures.filter((m) => measureKeys.has(m.source_key)),
    measure_versions: source.measure_versions.filter((v) => measureKeys.has(v.measure_key)),
    measure_labels: source.measure_labels.filter((l) => measureKeys.has(l.measure_key)),
    measure_sponsors: sponsors,
    roll_calls: rollCalls,
    member_votes: votes,
    record_body_members: members,
    position_claims: claims,
    person_quotes: quotes,
    label_changes: source.label_changes.filter(
      (change) => change.measure_key !== null && measureKeys.has(change.measure_key),
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// The sample's treatment (step 9)

/** Kept bodies at `listed` or above become `directed` with a passed audit; an `off` body stays as it is. */
function directBodies(bodies: readonly BRecordBody[], standInDate: string): BRecordBody[] {
  return bodies.map((body): BRecordBody =>
    body.stage === 'off'
      ? body
      : {
          ...body,
          stage: 'directed',
          audit_status: 'passed',
          audited_on: body.audited_on ?? standInDate,
          listed_on: body.listed_on ?? standInDate,
          directed_on: body.directed_on ?? standInDate,
        },
  );
}

/**
 * The labels whose direction the bundle withholds and the sample needs: a family's label, null in
 * the source, on a measure a directed body of the sample votes on or carries. By measure scope.
 */
export function directionsNeeded(rows: FinalRows, standInDate: string): Map<string, string[]> {
  const visible = directedMeasures({
    ...rows,
    record_bodies: directBodies(rows.record_bodies, standInDate),
  });
  const scopeOf = new Map(rows.measures.map((m) => [m.source_key, m.scope]));
  const out = new Map<string, string[]>();
  for (const label of rows.measure_labels) {
    if (label.yes_means !== null || label.family_id === null || !visible.has(label.measure_key)) {
      continue;
    }
    const scope = scopeOf.get(label.measure_key);
    if (scope === undefined) continue;
    const list = out.get(scope) ?? [];
    list.push(label.source_key);
    out.set(scope, list);
  }
  return out;
}

/**
 * Bodies directed, two-pass labels `audited`, and each withheld direction taken from `directions`
 * (the scope output's `yes_means` by label key; absent or null there keeps null). A label on a
 * measure no directed body reaches keeps no direction (INV-79).
 */
export function treatRecordsRows(
  rows: FinalRows,
  i: { standInDate: string; directions: ReadonlyMap<string, YesMeans> },
): FinalRows {
  const bodies = directBodies(rows.record_bodies, i.standInDate);
  const visible = directedMeasures({ ...rows, record_bodies: bodies });
  const labels = rows.measure_labels.map((label): BMeasureLabel => {
    const audited =
      label.method === 'two_pass'
        ? { status: 'audited' as const, audited_on: label.audited_on ?? i.standInDate }
        : {};
    const yesMeans =
      label.family_id === null || !visible.has(label.measure_key)
        ? null
        : (label.yes_means ?? i.directions.get(label.source_key) ?? null);
    return { ...label, ...audited, yes_means: yesMeans };
  });
  return { ...rows, record_bodies: bodies, measure_labels: labels };
}

/** The kept rows as claims.ts reads them. */
function claimRows(rows: FinalRows): ClaimRows {
  return {
    families: rows.issue_families,
    versions: rows.measure_versions,
    labels: rows.measure_labels,
    rollCalls: rows.roll_calls,
    memberVotes: rows.member_votes,
    members: rows.record_body_members,
    measures: rows.measures,
    sponsors: rows.measure_sponsors,
  };
}

/** Each directed body's `votes` and sponsorship claims by claims.ts in preview mode (the fairness file counts as signed). */
export function sampleClaims(rows: FinalRows): BPositionClaim[] {
  const input = claimRows(rows);
  const claims: BPositionClaim[] = [];
  for (const body of rows.record_bodies) {
    if (body.stage !== 'directed') continue;
    claims.push(
      ...buildVoteClaims(body, input, { mode: 'preview', fairnessSigned: false }).claims,
      ...buildSponsorshipClaims(body, input, { mode: 'preview' }),
    );
  }
  return claims.sort((a, b) => byteOrder(a.source_key, b.source_key));
}

// ---------------------------------------------------------------------------------------------
// Gates, manifest and write (step 10)

/** The source's checks without the per-body entries of bodies the sample does not keep. */
export function recordsSampleChecks(
  checks: KindManifest['checks'],
  bodies: readonly string[],
): KindManifest['checks'] {
  const kept = new Set(bodies);
  return checks
    .filter((check) => {
      const at = check.name.indexOf(':');
      if (at === -1) return true;
      const prefix = check.name.slice(0, at);
      const body = check.name.slice(at + 1);
      return !(PER_BODY_PREFIXES as readonly string[]).includes(prefix) || kept.has(body);
    })
    .map((check) => ({ ...check }));
}

function runRecordsGates(rows: FinalRows, families: readonly BIssueFamily[]): void {
  const results = [
    ...checkRecordsGates(rows, {
      families: new Map(families.map((family) => [family.source_key, family])),
      previous: null,
    }).filter((check) => check.name !== 'records_gate_10'),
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

async function writeRecords(
  outDir: string,
  rows: FinalRows,
  source: RecordsSource,
  meta: { now: Date; gitSha: string; bodies: string[]; scopes: string[] },
): Promise<{ manifest: KindManifest; files: RecordsSampleResult['files'] }> {
  const parts = rowParts(rows, new Map());
  if (parts.unknown.length > 0) {
    throw new SampleError(
      'sample.gate_failed',
      `rows with no part: ${parts.unknown.slice(0, 20).join(', ')}`,
    );
  }
  const encoded = encodeRecordsFiles(rows, {
    scopes: meta.scopes,
    bodies: meta.bodies,
    partOf: parts.partOf,
  });
  // As the records bundle writes it: the person_documents file, here with no row, beside empty
  // publisher and text blocks.
  if (source.documents !== null) {
    encoded.push({
      name: 'person_documents',
      part: '',
      path: filePath('person_documents', ''),
      ...encodePersonDocuments([]),
    });
  }
  // As the records bundle writes it: the position_summaries file on every bundle, here with no row,
  // so loading the sample removes every stored summary.
  if (source.summaries) {
    encoded.push({
      name: POSITION_SUMMARIES_FILE,
      part: '',
      path: filePath(POSITION_SUMMARIES_FILE, ''),
      ...encodePositionSummaries([]),
    });
  }
  const tmp = join(outDir, TMP_DIR);
  await rm(tmp, { recursive: true, force: true });
  await mkdir(tmp, { recursive: true });
  for (const file of encoded) {
    await mkdir(dirname(join(tmp, file.path)), { recursive: true });
    await writeFile(join(tmp, file.path), file.bytes);
  }
  await writeFile(join(tmp, ATTRIBUTION_FILE), source.attribution);
  const s = source.manifest;
  const manifest = KindManifestSchema.parse({
    format: s.format,
    kind: 'records',
    version: `sample-${s.version}`,
    schema_version: s.schema_version,
    schema_revision: s.schema_revision,
    created_at: meta.now.toISOString(),
    git_sha: meta.gitSha,
    scopes: meta.scopes,
    bodies: bodiesWithFiles(encoded, meta.bodies),
    rule_version: s.rule_version,
    rubric_version: s.rubric_version,
    files: encoded.map((file) => ({
      name: file.name,
      part: file.part,
      path: file.path,
      sha256: file.sha256,
      bytes: file.bytes.byteLength,
      rows: file.rows,
    })),
    datasets: s.datasets,
    checks: recordsSampleChecks(s.checks, meta.bodies),
    reports_path: null,
    attribution_path: ATTRIBUTION_FILE,
    ...(source.documents === null ? {} : { document_publishers: {}, document_texts: [] }),
  });
  await writeFile(join(tmp, MANIFEST_FILE), `${JSON.stringify(manifest, null, 2)}\n`);
  await swapFolder(outDir, TMP_DIR, RECORDS_DIR);
  return {
    manifest,
    files: encoded.map((file) => ({
      name: file.name,
      part: file.part,
      rows: file.rows,
      bytes: file.bytes.byteLength,
    })),
  };
}

/** The scopes of the kept bodies, in the source manifest's scope order. */
function keptScopes(rows: FinalRows, manifest: KindManifest): string[] {
  const scopes = new Set(rows.record_bodies.map((body) => body.scope));
  return [
    ...manifest.scopes.filter((scope) => scopes.has(scope)),
    ...[...scopes].filter((scope) => !manifest.scopes.includes(scope)).sort(byteOrder),
  ];
}

/** The directions of the labels `needed` names, from each scope's newest complete `s13-records` output. */
async function scopeDirections(
  ctx: RunContext,
  needed: ReadonlyMap<string, readonly string[]>,
): Promise<Map<string, YesMeans>> {
  const out = new Map<string, YesMeans>();
  for (const [scope, keys] of [...needed].sort(([a], [b]) => byteOrder(a, b))) {
    const output = await readScopeOutput(ctx, scope);
    if (output === null) {
      throw new SampleError('sample.source_invalid', `scope_output_missing:${scope}`);
    }
    const wanted = new Set(keys);
    for (const label of output.rows.measure_labels) {
      if (wanted.has(label.source_key)) {
        out.set(label.source_key, label.yes_means);
      }
    }
  }
  return out;
}

/** Steps 7 to 10: the sample `records` folder, or why it is absent. */
export async function buildRecordsSample(
  ctx: RunContext,
  opts: {
    outDir: string;
    gitSha: string;
    rubric: ReadonlyMap<string, RubricFile>;
    base: () => Promise<BaseSample>;
  },
): Promise<RecordsSampleResult | RecordsSampleAbsent> {
  const source = await readRecordsSource(ctx.bucket);
  if (source === null) {
    ctx.log.info('sample.records.absent', { reason: 'no_records_bundle' });
    return { absent: 'no_records_bundle' };
  }
  if (!hasListedBody(source.rows.record_bodies)) {
    ctx.log.info('sample.records.absent', {
      reason: 'no_listed_body',
      sourceVersion: source.manifest.version,
    });
    return { absent: 'no_listed_body' };
  }
  const kept = keptPeople(await opts.base());
  const standInDate = source.manifest.created_at.slice(0, 10);
  const selected = selectRecordsRows(source.rows, kept);
  const directions = await scopeDirections(ctx, directionsNeeded(selected, standInDate));
  const treated = treatRecordsRows(selected, { standInDate, directions });
  const rows: FinalRows = { ...treated, position_claims: sampleClaims(treated) };
  runRecordsGates(rows, issueFamilyRows(opts.rubric));
  const bodies = rows.record_bodies.map((body) => body.source_key);
  const { manifest, files } = await writeRecords(opts.outDir, rows, source, {
    now: ctx.now,
    gitSha: opts.gitSha,
    bodies: keptBodiesOf(rows.record_bodies).filter((key) => bodies.includes(key)),
    scopes: keptScopes(rows, source.manifest),
  });
  const people = new Set([
    ...rows.record_body_members.map((row) => row.person_key),
    ...rows.member_votes.map((row) => row.person_key),
    ...rows.position_claims.map((row) => row.person_key),
    ...rows.person_quotes.map((row) => row.person_key),
    ...rows.measure_sponsors.map((row) => row.person_key),
  ]);
  const result: RecordsSampleResult = {
    sourceVersion: source.manifest.version,
    version: manifest.version,
    files,
    peopleKept: people.size,
    claimsComputed: rows.position_claims.length,
  };
  const perFile: Record<string, number> = {};
  for (const file of files) {
    perFile[file.name] = (perFile[file.name] ?? 0) + file.rows;
  }
  ctx.log.info('sample.records.done', {
    sourceVersion: result.sourceVersion,
    version: result.version,
    rows: perFile,
    peopleKept: result.peopleKept,
    claimsComputed: result.claimsComputed,
  });
  return result;
}
