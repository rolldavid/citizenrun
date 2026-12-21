// A read-only sampling frame for an independent second look. The ordinary queue, findings,
// recall draws and vote decisions are never changed. Only treatment references leave the planner.
import { AI_MODEL, LABEL_PROMPT_VERSION, parseLabelA } from '@citizenrun/ai';
import { parseMeasureLabelKey, parseMeasureVersionKey } from '@citizenrun/shared/record';
import { parse } from 'csv-parse/sync';
import { textSha256 } from '../crawlers/text-store.ts';
import { listOpenMarkers, readBatchResults, readManifest } from '../extract/batch-files.ts';
import { labelItemSubject } from '../extract/manifest.ts';
import { appendAll } from '../lib/arrays.ts';
import { RECORDS_PREFIXES, bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { readStageMeta, readStageRows } from '../lib/runner.ts';
import type { RunContext } from '../lib/runner.ts';
import { byteOrder } from './audit-draws.ts';
import type { RecallPoolRow } from './audit-draws.ts';
import { AuditRunMetaSchema, auditRunPrefix, recallCsv } from './audit-worksheets.ts';
import { ingestStageOf, loadRecordsBuildInputs } from './build-inputs.ts';
import type { RecordsBuildInputs } from './build-inputs.ts';
import { BuildReads } from './build-labels.ts';
import { RECALL_POOL_FILE, RECORDS_STAGE, RecallPoolRowSchema } from './bundle-rows.ts';
import type { LabelFindingsFile } from './label-collect.ts';
import { customIdForLabel, readLabelQueue } from './label-queue.ts';
import {
  MeasureKeySchema,
  RECORDS_INGEST_FILES,
  RecordsVersionRowSchema,
  RecordsMeasureRowSchema,
} from './rows.ts';
import { labelVocabulary, rubricFamilies } from './rubric.ts';
import type { VersionRow } from './types.ts';

const POLICY = 'empty-label-review-v1';

export type EmptyLabelReference = {
  readonly measure_key: string;
  readonly version_key: string;
  readonly text_sha256: string;
  readonly basis: 'abstract' | 'whole' | 'capped';
  readonly bodies: readonly string[];
  readonly source_body: string;
};

type Candidate = { ref: EmptyLabelReference; finding: LabelFindingsFile };

function grouped<T>(rows: readonly T[], key: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const group = groups.get(id) ?? [];
    group.push(row);
    groups.set(id, group);
  }
  return groups;
}

function sameVersions(
  a: Readonly<Record<string, string>>,
  b: Readonly<Record<string, string>>,
): boolean {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([id, v]) => b[id] === v)
  );
}

// Include draws that have not reached the repository. Never use a review decision to select a
// measure. A partial draw must be completed before the scope can be planned.
async function heldMeasures(bucket: DataBucket, bodies: Set<string>, inputs: RecordsBuildInputs) {
  const held = new Set<string>();
  const holdLabel = (key: string) => {
    const label = parseMeasureLabelKey(key);
    const version = label && parseMeasureVersionKey(label.versionKey);
    if (version) held.add(version.measureKey);
  };
  for (const override of inputs.labelOverrides) holdLabel(override.label);
  for (const body of bodies) {
    for (const run of inputs.audits.get(body)?.runs ?? []) {
      for (const row of run.recall) held.add(row.measure);
      for (const row of run.labels) holdLabel(row.label);
      for (const draw of run.monthly) for (const row of draw.labels) holdLabel(row.label);
    }
    const prefix = RECORDS_PREFIXES.audit + body + '/';
    const files = new Set<string>();
    for await (const item of bucket.list(prefix)) files.add(item.key);
    for (const key of files) {
      if (key.endsWith('/recall.csv') && !files.has(key.replace(/recall\.csv$/, 'run.json')))
        return null;
      if (!key.endsWith('/run.json')) continue;
      const meta = await bucket.getJson(key, AuditRunMetaSchema);
      if (!meta || meta.body !== body) return null;
      if (meta.draw !== 'recall' && meta.draw !== 'golive') continue;
      if (key !== auditRunPrefix(body, meta.run_id) + 'run.json') return null;
      const bytes = await bucket.getBytes(key.replace(/run\.json$/, 'recall.csv'));
      if (!bytes) return null;
      const [header, ...rows] = parse(bytes);
      if (
        header?.join(',') !== Buffer.from(recallCsv([])).toString('utf8').trim() ||
        rows.length !== meta.sizes['recall']
      )
        return null;
      const drawn = new Set(rows.map((row) => MeasureKeySchema.parse(row[0])));
      if (drawn.size !== rows.length) return null;
      for (const measure of drawn) held.add(measure);
    }
  }
  return held;
}

// A legacy collector could silently filter every returned label out of the vocabulary. Check the
// archived answer before treating an empty findings file as an empty answer. Read each batch once.
async function verifyBatch(
  bucket: DataBucket,
  id: string,
  candidates: Candidate[],
  exclude: (why: string) => void,
) {
  const manifest = await readManifest(bucket, bucketKeys.aiBatchManifest(id));
  const results = await readBatchResults(bucket, id);
  if (
    manifest?.purpose !== 'labels' ||
    manifest.batch_id !== id ||
    manifest.model !== AI_MODEL ||
    manifest.prompt_versions.label !== LABEL_PROMPT_VERSION ||
    !results
  ) {
    candidates.forEach(() => {
      exclude('unverified_batch');
    });
    return [];
  }
  const items = grouped(manifest.items, (item) => item.custom_id);
  const answers = grouped(results, (result) => result.customId);
  const verified: EmptyLabelReference[] = [];
  for (const { ref, finding: f } of candidates) {
    const matches = items.get(f.custom_id);
    const item = matches?.[0];
    const lines = answers.get(f.custom_id);
    const result = lines?.[0];
    if (
      matches?.length !== 1 ||
      !item ||
      labelItemSubject(item) !== 'measure_version' ||
      item.kind !== 'label_a' ||
      item.entry.kind !== item.kind ||
      item.entry.version_key !== item.version_key ||
      item.entry.text_sha256 !== item.text_sha256 ||
      item.entry.body !== item.body ||
      item.entry.attempt !== item.attempt ||
      item.text_sha256 !== ref.text_sha256 ||
      item.version_key !== ref.version_key ||
      item.body !== f.body ||
      item.basis !== f.basis ||
      item.attempt !== f.attempt ||
      !sameVersions(
        item.family_versions ?? manifest.vocabulary.rubric_versions,
        f.rubric_versions,
      ) ||
      lines?.length !== 1 ||
      result?.type !== 'succeeded'
    ) {
      exclude('unverified_item');
      continue;
    }
    const parsed = parseLabelA(result.outcome, manifest.vocabulary);
    if (
      parsed.kind !== 'labels' ||
      parsed.binding !== f.binding ||
      parsed.unrelated.value !== f.unrelated?.value
    )
      exclude('inconsistent_answer');
    else if (parsed.rawLabelCount !== 0) exclude('nonempty_answer');
    else verified.push(ref);
  }
  return verified;
}

async function inspect(
  bucket: DataBucket,
  ref: Omit<EmptyLabelReference, 'source_body'>,
  bodies: Set<string>,
  versions: Readonly<Record<string, string>>,
): Promise<Candidate | string> {
  const sha = ref.text_sha256;
  const reads = new BuildReads(bucket);
  const f = await reads.findings(sha, 'LA');
  if (!f) return reads.invalidFindings ? 'malformed_finding' : 'missing_finding';
  if (f.status !== 'ok') return f.status === 'no_label' ? 'refusal' : f.status;
  if (f.labels.length || f.items.length || f.lines.length) return 'nonempty_finding';
  if (Object.values(f.dropped).some((n) => n > 0)) return 'dropped';
  if (
    f.model !== AI_MODEL ||
    f.prompt_version !== LABEL_PROMPT_VERSION ||
    !sameVersions(versions, f.rubric_versions)
  )
    return 'stale_method';
  if (
    f.pass !== 'LA' ||
    f.version_key !== ref.version_key ||
    f.basis !== ref.basis ||
    f.text_sha256 !== sha ||
    !f.body ||
    !bodies.has(f.body) ||
    f.custom_id !== customIdForLabel({ kind: 'label_a', text_sha256: sha })
  )
    return 'mismatched_finding';
  if (await bucket.head(bucketKeys.labelFindings(sha, 'LB'))) return 'pass_b_present';
  const text = await reads.text(sha);
  if (!text?.trim() || textSha256(text) !== sha) return 'unverified_text';
  return { ref: { ...ref, source_body: f.body }, finding: f };
}

/** Open States ingests contain one selected version per measure and its exact cached label unit.
 * A shared hash or a second version is ambiguous. Count exclusions once per measure, even when
 * the bill appears in two chambers. No vote, including a text_changed vote, is made eligible here. */
export async function emptyLabelReview(
  { bucket }: Pick<RunContext, 'bucket'>,
  scope: string,
  provided?: RecordsBuildInputs,
) {
  if (!bucket.dryRun) throw new RangeError('empty label review requires a dry run');
  const inputs = provided ?? (await loadRecordsBuildInputs());
  const bodies = new Set(
    inputs.bodies
      .filter((b) => b.scope === scope && b.tier === 'state' && b.source === 'openstates')
      .map((b) => b.key),
  );
  if (!bodies.size) return null;
  const stage = await readStageMeta(bucket, RECORDS_STAGE, scope);
  const ingest = await readStageMeta(bucket, ingestStageOf(scope), scope);
  if (
    !stage ||
    !ingest ||
    stage.stage !== RECORDS_STAGE ||
    stage.state !== scope ||
    ingest.stage !== ingestStageOf(scope) ||
    ingest.state !== scope ||
    stage.checks.some((c) => !c.passed) ||
    ingest.checks.some((c) => !c.passed) ||
    Date.parse(ingest.finished_at) > Date.parse(stage.started_at)
  )
    return null;
  const held = await heldMeasures(bucket, bodies, inputs);
  if (!held) return null;
  const pending = new Set(
    (await readLabelQueue(bucket))
      .filter((e) => e.kind === 'label_a' || e.kind === 'label_b')
      .map((e) => e.text_sha256),
  );
  const manifests = (await listOpenMarkers(bucket)).map(bucketKeys.aiBatchManifest);
  for await (const file of bucket.list(bucketKeys.aiBatchPendingPrefix())) {
    if (file.key.endsWith('/manifest.json')) manifests.push(file.key);
  }
  for (const key of manifests) {
    const open = await readManifest(bucket, key);
    if (!open) return null;
    if (open.purpose !== 'labels') continue;
    for (const item of open.items) {
      if (item.kind === 'label_a' || item.kind === 'label_b') pending.add(item.text_sha256);
    }
  }
  const vocabulary = labelVocabulary(rubricFamilies(inputs.rubric, inputs.issueIds));
  if (!vocabulary.families.length) return null;
  const pool: RecallPoolRow[] = [];
  for await (const row of readStageRows(
    bucket,
    RECORDS_STAGE,
    scope,
    RECALL_POOL_FILE,
    RecallPoolRowSchema,
  )) {
    if (bodies.has(row.body_key)) pool.push(row);
  }
  const measures = grouped(pool, (row) => row.measure_key);
  const verified = new Map<string, boolean>();
  for await (const m of readStageRows(
    bucket,
    ingestStageOf(scope),
    scope,
    RECORDS_INGEST_FILES.measures,
    RecordsMeasureRowSchema,
  )) {
    const rows = measures.get(m.source_key);
    if (!rows) continue;
    if (verified.has(m.source_key)) return null;
    verified.set(
      m.source_key,
      m.scope === scope &&
        rows.every(
          (r) =>
            r.identifier === m.identifier && r.title === m.title && r.source_url === m.source_url,
        ),
    );
  }
  const versions = new Map<string, VersionRow | null>();
  const seen = new Set<string>();
  const shared = new Set<string>();
  for await (const v of readStageRows(
    bucket,
    ingestStageOf(scope),
    scope,
    RECORDS_INGEST_FILES.versions,
    RecordsVersionRowSchema,
  )) {
    versions.set(v.measure_key, versions.has(v.measure_key) ? null : v);
    if (!v.text_sha256) continue;
    if (seen.has(v.text_sha256)) shared.add(v.text_sha256);
    seen.add(v.text_sha256);
  }
  const exclusions: Record<string, number> = {};
  const exclude = (why: string) => {
    exclusions[why] = (exclusions[why] ?? 0) + 1;
  };
  const refs: Omit<EmptyLabelReference, 'source_body'>[] = [];
  for (const [measure, rows] of measures) {
    if (held.has(measure)) {
      exclude('held_out');
      continue;
    }
    if (rows.some((row) => row.reason !== 'no_label')) {
      exclude('screened_out');
      continue;
    }
    if (!verified.get(measure)) {
      exclude('unverified_measure');
      continue;
    }
    const v = versions.get(measure);
    if (
      !v ||
      !measure.startsWith('openstates:ocd-bill/') ||
      !v.source_key.startsWith(measure + '@') ||
      rows.some((row) => row.version_key !== v.source_key)
    ) {
      exclude('unverified_version');
      continue;
    }
    const sha = v.text_sha256;
    const basis = v.text_basis;
    if (
      !sha ||
      v.division_text_sha256.length ||
      (basis !== 'whole' && basis !== 'abstract' && basis !== 'capped')
    ) {
      exclude('unsupported_text');
      continue;
    }
    if (shared.has(sha)) {
      exclude('shared_text');
      continue;
    }
    if (pending.has(sha)) {
      exclude('pending');
      continue;
    }
    refs.push({
      measure_key: measure,
      version_key: v.source_key,
      text_sha256: sha,
      basis,
      bodies: [...new Set(rows.map((row) => row.body_key))].sort(byteOrder),
    });
  }
  // Bound bucket reads and release cached bill text after each check.
  const batches = new Map<string, Candidate[]>();
  const width = 8;
  for (let start = 0; start < refs.length; start += width) {
    const checked = await Promise.all(
      refs
        .slice(start, start + width)
        .map((ref) => inspect(bucket, ref, bodies, vocabulary.rubricVersions)),
    );
    for (const candidate of checked) {
      if (typeof candidate === 'string') {
        exclude(candidate);
        continue;
      }
      const id = candidate.finding.batch_id;
      const batch = batches.get(id) ?? [];
      batch.push(candidate);
      batches.set(id, batch);
    }
  }
  const eligible: EmptyLabelReference[] = [];
  for (const [id, candidates] of batches)
    appendAll(eligible, await verifyBatch(bucket, id, candidates, exclude));
  eligible.sort((a, b) => byteOrder(a.text_sha256, b.text_sha256));
  // A fixed half split by content alone. A new run, other chamber or larger pool cannot move a
  // control into treatment. The CLI sees counts and a digest, never the assignment or the text.
  const review = eligible.filter((ref) => textSha256(POLICY + '|' + ref.text_sha256) < '8');
  const fingerprint = textSha256(
    JSON.stringify([
      POLICY,
      scope,
      AI_MODEL,
      LABEL_PROMPT_VERSION,
      Object.entries(vocabulary.rubricVersions).sort(([a], [b]) => byteOrder(a, b)),
      eligible,
    ]),
  );
  if (
    (await readStageMeta(bucket, RECORDS_STAGE, scope))?.run_id !== stage.run_id ||
    (await readStageMeta(bucket, ingestStageOf(scope), scope))?.run_id !== ingest.run_id
  )
    return null;
  return {
    review,
    summary: {
      scope,
      policy: POLICY,
      stage_run_id: stage.run_id,
      ingest_run_id: ingest.run_id,
      pool_rows: pool.length,
      measures: measures.size,
      exclusions,
      eligible: eligible.length,
      selected: review.length,
      controls: eligible.length - review.length,
      fingerprint,
    },
  };
}
