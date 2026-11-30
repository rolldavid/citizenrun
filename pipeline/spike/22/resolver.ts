// The spike's label source (PIPE-spike-labels): the run files it reads and writes, the resolver
// that builds each queued request from them, and the held set that keeps an open run's entries for
// `spike-labels --part submit`. A request carries the measure's own fields and nothing about a
// person (INV-72).
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import {
  buildIssueScreenRequest,
  buildLabelARequest,
  buildLabelBRequest,
  estimateTokens,
  labelFixedBlock,
  screenFixedBlock,
  screenUserText,
  toLabelMeasureInput,
  toScreenItemInput,
} from '@citizenrun/ai';
import type { ScreenItemInput } from '@citizenrun/ai';
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { textSha256 } from '../../crawlers/text-store.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { loadIssues } from '../../lib/data-files.ts';
import { loadRubricFiles } from '../../lib/data-files-records.ts';
import { readNdjsonGz } from '../../lib/ndjson.ts';
import { repoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { labelQueueKey, labelMaxTokens } from '../../records/label-queue.ts';
import type { LabelResolver, LabelSubmitDeps } from '../../records/label-queue.ts';
import { labelVocabulary, rubricFamilies, rubricForPrompt } from '../../records/rubric.ts';
import { byKey } from './random.ts';

// --- the run files of `reports/spike-22/<run id>/` -------------------------------------------

export const SpikePlanSchema = z.strictObject({
  run_id: z.string().min(1),
  created_at: IsoInstantSchema,
  seed: z.literal(20261115),
  measures_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  dump_month: z
    .string()
    .regex(/^\d{4}-\d{2}$/)
    .nullable(),
  halves: z.strictObject({ one: z.array(z.string()), two: z.array(z.string()) }),
  status: z.enum(['selected', 'reported']),
  screen_submitted_at: IsoInstantSchema.nullable(),
  half_one_submitted_at: IsoInstantSchema.nullable(),
  half_two_submitted_at: IsoInstantSchema.nullable(),
  counts_made_at: IsoInstantSchema.nullable(),
});
export type SpikePlan = z.infer<typeof SpikePlanSchema>;

const Sha = z.string().regex(/^[0-9a-f]{64}$/);

export const VersionRowSchema = z.strictObject({
  version_key: z.string(),
  measure_key: z.string(),
  group: z.enum(['congress', 'washington']),
  body: z.enum(['us-house', 'us-senate', 'wa-house']),
  identifier: z.string().min(1),
  title: z.string(),
  version_code: z.string(),
  text_url: z.string(),
  basis: z.enum(['whole', 'abstract', 'capped', 'title']),
  code_mixed: z.boolean(),
  parts: z
    .array(
      z.strictObject({
        text_sha256: Sha,
        heading: z.string().nullable(),
        quote_source: z.enum(['text', 'abstract', 'summary', 'title']),
        chars: z.int().min(0),
      }),
    )
    .min(1),
  last_vote_on: IsoDateSchema.nullable(),
  subjects: z.array(z.string()),
  keyword_issues: z.array(z.string()).nullable(),
});
export type VersionRow = z.infer<typeof VersionRowSchema>;

export const PLAN_FILE = 'plan.json';
export const VERSIONS_FILE = 'versions.ndjson.gz';
export const ROLLCALLS_FILE = 'rollcalls.ndjson.gz';

/** The run id of a `reports/spike-22/<run id>/<file>` key, or null. */
function runOfKey(key: string, file: string): string | null {
  const prefix = bucketKeys.spikeReportPrefix();
  if (!key.startsWith(prefix) || !key.endsWith(`/${file}`)) return null;
  const run = key.slice(prefix.length, key.length - file.length - 1);
  return run.includes('/') || run === '' ? null : run;
}

export async function readPlan(bucket: DataBucket, runId: string): Promise<SpikePlan | null> {
  return bucket.getJson(bucketKeys.spikeReport(runId, PLAN_FILE), SpikePlanSchema);
}

export async function writePlan(bucket: DataBucket, plan: SpikePlan): Promise<void> {
  await bucket.putJson(bucketKeys.spikeReport(plan.run_id, PLAN_FILE), plan, SpikePlanSchema);
}

/** Every run's plan, newest first by created_at. */
export async function listPlans(bucket: DataBucket): Promise<SpikePlan[]> {
  const plans: SpikePlan[] = [];
  for await (const object of bucket.list(bucketKeys.spikeReportPrefix())) {
    const run = runOfKey(object.key, PLAN_FILE);
    if (run === null) continue;
    const plan = await readPlan(bucket, run);
    if (plan !== null) plans.push(plan);
  }
  return plans.sort((a, b) => byKey(b.created_at, a.created_at) || byKey(b.run_id, a.run_id));
}

/** The named run's plan, or the newest whose status is not `reported`; null when none. */
export async function newestOpenPlan(
  bucket: DataBucket,
  runId?: string,
): Promise<SpikePlan | null> {
  if (runId !== undefined) return readPlan(bucket, runId);
  return (await listPlans(bucket)).find((plan) => plan.status !== 'reported') ?? null;
}

export async function readVersions(bucket: DataBucket, runId: string): Promise<VersionRow[]> {
  const found = await bucket.getStream(bucketKeys.spikeReport(runId, VERSIONS_FILE));
  if (found === null) return [];
  const rows: VersionRow[] = [];
  for await (const row of readNdjsonGz(found.body, VersionRowSchema)) rows.push(row);
  return rows;
}

/** A stored text exactly as sent; null when it is not in the bucket. */
export async function readStoredText(bucket: DataBucket, sha: string): Promise<string | null> {
  const bytes = await bucket.getBytes(bucketKeys.textCache(sha));
  return bytes === null ? null : gunzipSync(bytes).toString('utf8');
}

// --- the fixed blocks and vocabulary ---------------------------------------------------------

export type SpikeRubric = {
  readonly fixedBlock: string;
  readonly vocabulary: LabelSubmitDeps['vocabulary'];
  readonly phrases: ReadonlyMap<string, { effect: string; reverse: string; outcome: string }>;
};

/**
 * The label fixed block of the rubric under `dataDir`, and the vocabulary: every issue of
 * `data/issues.yaml` (so the screen answers over all of them) with the rubric's families.
 */
export async function loadSpikeRubric(dataDir = join(repoRoot(), 'data')): Promise<SpikeRubric> {
  const issues = (await loadIssues(dataDir)).map((issue) => issue.id);
  const families = rubricFamilies(await loadRubricFiles(dataDir), issues);
  const vocabulary = labelVocabulary(families);
  return {
    fixedBlock: labelFixedBlock(rubricForPrompt(families)),
    vocabulary: { ...vocabulary, issues },
    phrases: new Map(
      families.map((f) => [
        f.familyId,
        { effect: f.effectPhrase, reverse: f.reversePhrase, outcome: f.outcomeName },
      ]),
    ),
  };
}

/** The estimate of the fixed block alone (PIPE-ai-label's reservation). */
export function fixedTokensOf(fixedBlock: string): number {
  return Math.ceil(fixedBlock.length / 2.5);
}

// --- the screen requests ---------------------------------------------------------------------

export const SCREEN_ITEMS = 25;
const EXCERPT_CHARS = 1500;
const TITLE_MAX = 2000;
const SUBJECTS_MAX = 50;
const SUBJECT_MAX = 200;

function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max);
}

function screenItemSource(v: VersionRow, text: string): Record<string, unknown> {
  return {
    body: v.body,
    identifier: v.identifier,
    title: clip(v.title === '' ? v.identifier : v.title, TITLE_MAX),
    subjects: v.subjects.slice(0, SUBJECTS_MAX).map((s) => clip(s, SUBJECT_MAX)),
    excerpt: clip(text, EXCERPT_CHARS),
  };
}

export type ScreenRequest = {
  readonly textSha256: string;
  readonly items: readonly string[];
  readonly inputs: readonly ScreenItemInput[];
};

/**
 * The screen's requests: the Washington versions with no keyword hit, in measure key order, at
 * most 25 a request; each request's hash is the SHA-256 of its item block.
 */
export async function screenRequests(
  bucket: DataBucket,
  versions: readonly VersionRow[],
): Promise<ScreenRequest[]> {
  const screened = versions
    .filter((v) => v.group === 'washington' && (v.keyword_issues ?? []).length === 0)
    .sort((a, b) => byKey(a.measure_key, b.measure_key) || byKey(a.version_key, b.version_key));
  const out: ScreenRequest[] = [];
  for (let i = 0; i < screened.length; i += SCREEN_ITEMS) {
    const chunk = screened.slice(i, i + SCREEN_ITEMS);
    const inputs: ScreenItemInput[] = [];
    for (const [n, v] of chunk.entries()) {
      const text = (await readStoredText(bucket, v.parts[0]?.text_sha256 ?? '')) ?? '';
      inputs.push(toScreenItemInput(screenItemSource(v, text), n + 1));
    }
    out.push({
      textSha256: textSha256(screenUserText(inputs)),
      items: chunk.map((v) => v.measure_key),
      inputs,
    });
  }
  return out;
}

// --- the resolver ----------------------------------------------------------------------------

type PartOf = { readonly plan: SpikePlan; readonly version: VersionRow };

/** The label input of a version's part: the six fields and nothing else (INV-72). */
export function measureInput(v: VersionRow, text: string) {
  return toLabelMeasureInput({
    body: v.body,
    identifier: v.identifier,
    title: clip(v.title === '' ? v.identifier : v.title, TITLE_MAX),
    versionCode: v.version_code,
    basis: v.basis,
    text,
  });
}

export type OpenRuns = {
  readonly parts: ReadonlyMap<string, PartOf>;
  readonly screens: ReadonlyMap<string, ScreenRequest>;
};

/** The parts and screen requests of the given plans. */
export async function openRuns(bucket: DataBucket, plans: readonly SpikePlan[]): Promise<OpenRuns> {
  const parts = new Map<string, PartOf>();
  const screens = new Map<string, ScreenRequest>();
  for (const plan of plans) {
    const versions = await readVersions(bucket, plan.run_id);
    for (const version of versions) {
      for (const part of version.parts) parts.set(part.text_sha256, { plan, version });
    }
    for (const screen of await screenRequests(bucket, versions)) {
      screens.set(screen.textSha256, screen);
    }
  }
  return { parts, screens };
}

/** The queue keys an open run submits itself. */
export function heldKeys(runs: OpenRuns): Set<string> {
  const held = new Set<string>();
  for (const sha of runs.parts.keys()) {
    held.add(labelQueueKey({ kind: 'label_a', text_sha256: sha }));
    held.add(labelQueueKey({ kind: 'label_b', text_sha256: sha }));
  }
  for (const sha of runs.screens.keys()) {
    held.add(labelQueueKey({ kind: 'issue_screen', text_sha256: sha }));
  }
  return held;
}

/**
 * Builds each queued request from the runs' files. A label's cache setting is its half's: on for
 * a version in half one, off for half two, whatever the caller passes.
 */
export function spikeResolver(
  bucket: DataBucket,
  runs: OpenRuns,
  rubric: SpikeRubric,
): LabelResolver {
  const fixedTokens = fixedTokensOf(rubric.fixedBlock);
  const screenBlock = screenFixedBlock();
  return async (entry) => {
    if (entry.kind === 'issue_screen') {
      const screen = runs.screens.get(entry.text_sha256);
      if (screen === undefined) return null;
      return {
        request: buildIssueScreenRequest(screen.inputs, screenBlock, rubric.vocabulary.issues),
        fixedTokens: estimateTokens(screenBlock.length),
      };
    }
    const found = runs.parts.get(entry.text_sha256);
    if (found === undefined) return null;
    const text = await readStoredText(bucket, entry.text_sha256);
    if (text === null) return null;
    const m = measureInput(found.version, text);
    const options = {
      maxTokens: labelMaxTokens(entry),
      cache: found.plan.halves.one.includes(found.version.version_key),
    };
    const request =
      entry.kind === 'label_a'
        ? buildLabelARequest(m, rubric.fixedBlock, rubric.vocabulary, options)
        : buildLabelBRequest(m, rubric.fixedBlock, options);
    return { request, fixedTokens, basis: found.version.basis };
  };
}

/**
 * The label source `ai-submit --kind label` uses: null when no run is open; otherwise the
 * resolver, the vocabulary and the held set of every open run.
 */
export async function spikeLabelSource(ctx: RunContext): Promise<{
  resolve: LabelResolver;
  vocabulary: LabelSubmitDeps['vocabulary'];
  held: ReadonlySet<string>;
} | null> {
  const plans = (await listPlans(ctx.bucket)).filter((plan) => plan.status !== 'reported');
  if (plans.length === 0) return null;
  const rubric = await loadSpikeRubric();
  const runs = await openRuns(ctx.bucket, plans);
  return {
    resolve: spikeResolver(ctx.bucket, runs, rubric),
    vocabulary: rubric.vocabulary,
    held: heldKeys(runs),
  };
}
