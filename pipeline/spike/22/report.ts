// `spike-labels --part report` (PIPE-spike-labels steps 6 and 7, "What the measurements set"): the
// worksheets, `walk.csv`, `measures.json` and the machine half of the pass rule. Runs without the
// key. When the label run is complete it marks the plan reported and writes the measured label
// constants into `packages/ai/pricing.ts`; it writes no working document.
import {
  CONTESTS,
  FAST_TRACK_STATUTES,
  ROLL_CALL_KINDS,
  ROLL_CALL_NOT_COUNTED_REASONS,
  YES_RELATIONS,
} from '@citizenrun/shared/record';
import { z } from 'zod';
import { listOpenMarkers, readManifest } from '../../extract/batch-files.ts';
import type { LabelManifest } from '../../extract/manifest.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadSources } from '../../lib/data-files.ts';
import { readNdjsonGz } from '../../lib/ndjson.ts';
import type { RunContext } from '../../lib/runner.ts';
import { LabelFindingsFileSchema, combineLabels } from '../../records/label-collect.ts';
import type { LabelFindingsFile, StoredLabel } from '../../records/label-collect.ts';
import { readLabelQueue } from '../../records/label-queue.ts';
import type { RollCallFacts } from '../../records/select.ts';
import { VOTEVIEW_CONGRESSES, loadVoteview, memberPersonKey } from '../../sources/voteview.ts';
import { MeasuresJsonSchema, TokenCountsSchema, computeMeasurements } from './measurements.ts';
import type { MeasuresJson } from './measurements.ts';
import { machineHalf } from './pass-rule.ts';
import { writeLabelPricingConstants } from './pricing-writer.ts';
import {
  ROLLCALLS_FILE,
  listPlans,
  loadSpikeRubric,
  readPlan,
  readVersions,
  screenRequests,
  writePlan,
} from './resolver.ts';
import type { SpikePlan, VersionRow } from './resolver.ts';
import { TOKEN_COUNTS_FILE } from './submit.ts';
import { walkCsv, walkRows } from './walk.ts';
import { buildClaims, labelsCsv, linesCsv } from './worksheets.ts';
import type { MemberVote } from './worksheets.ts';

export const RollCallFactsSchema = z.strictObject({
  key: z.string(),
  measureKey: z.string().nullable(),
  body: z.string(),
  date: z.string(),
  question: z.string(),
  kind: z.enum(ROLL_CALL_KINDS),
  yesRelation: z.enum(YES_RELATIONS),
  fastTrackStatute: z.enum(FAST_TRACK_STATUTES).nullable(),
  ruleId: z.string().nullable(),
  yes: z.int().min(0),
  no: z.int().min(0),
  contest: z.enum(CONTESTS),
  isDecidingVote: z.boolean(),
  twoDecidingKinds: z.boolean(),
  versionCode: z.string().nullable(),
  storedReason: z.enum(ROLL_CALL_NOT_COUNTED_REASONS).nullable(),
  bodyPassed: z.boolean(),
});

const SelftestSchema = z.looseObject({ created_at: z.string() });
const CSV = 'text/csv; charset=utf-8';

export type ReportDeps = {
  readonly repoRoot: string;
  readonly runId?: string;
  readonly draw: number;
  /** Voteview's member votes by roll-call key; read only when labels exist. */
  readonly memberVotes?: (ctx: RunContext) => Promise<ReadonlyMap<string, readonly MemberVote[]>>;
};

async function readFacts(ctx: RunContext, runId: string): Promise<RollCallFacts[]> {
  const found = await ctx.bucket.getStream(bucketKeys.spikeReport(runId, ROLLCALLS_FILE));
  if (found === null) return [];
  const out: RollCallFacts[] = [];
  for await (const row of readNdjsonGz(found.body, RollCallFactsSchema)) out.push(row);
  return out;
}

/** Voteview's member votes of both Congresses, by roll-call key; people by bioguide id only. */
export async function voteviewMemberVotes(
  ctx: RunContext,
): Promise<ReadonlyMap<string, readonly MemberVote[]>> {
  const sources = await loadSources();
  const out = new Map<string, MemberVote[]>();
  for (const congress of VOTEVIEW_CONGRESSES) {
    const data = await loadVoteview(ctx, congress, sources);
    const keys = new Map(
      data.rollCalls.map((rc) => [`${rc.chamber}|${String(rc.rollnumber)}`, rc.rollCallKey]),
    );
    const people = new Map(
      data.members.flatMap((m) => {
        const person = memberPersonKey(m);
        return person === null ? [] : [[`${m.chamber}|${String(m.icpsr)}`, person] as const];
      }),
    );
    for (const vote of data.votes) {
      const key = keys.get(`${vote.chamber}|${String(vote.rollnumber)}`);
      const person = people.get(`${vote.chamber}|${String(vote.icpsr)}`);
      if (key === undefined || person === undefined) continue;
      const list = out.get(key) ?? [];
      list.push({ personKey: person, option: vote.option });
      out.set(key, list);
    }
  }
  return out;
}

/** The ended or open label manifests that hold an item of one of the texts. */
export async function labelManifests(
  ctx: RunContext,
  texts: ReadonlySet<string>,
): Promise<LabelManifest[]> {
  const out: LabelManifest[] = [];
  for await (const object of ctx.bucket.list(bucketKeys.aiBatchesPrefix())) {
    if (
      !object.key.endsWith('/manifest.json') ||
      object.key.startsWith(bucketKeys.aiBatchPendingPrefix())
    )
      continue;
    const manifest = await readManifest(ctx.bucket, object.key);
    if (manifest?.purpose !== 'labels') continue;
    if (manifest.items.some((item) => texts.has(item.text_sha256))) out.push(manifest);
  }
  return out;
}

/** The newest self-test run's `filings.csv`, found by its `selftest.json`'s created_at; null when none. */
async function newestFilings(ctx: RunContext): Promise<string | null> {
  let newest: { run: string; at: string } | null = null;
  const prefix = bucketKeys.spikeReportPrefix();
  for await (const object of ctx.bucket.list(prefix)) {
    if (!object.key.endsWith('/selftest.json')) continue;
    const run = object.key.slice(prefix.length, object.key.length - '/selftest.json'.length);
    if (run.includes('/')) continue;
    const json = await ctx.bucket.getJson(object.key, SelftestSchema);
    if (json !== null && (newest === null || json.created_at > newest.at))
      newest = { run, at: json.created_at };
  }
  if (newest === null) return null;
  const bytes = await ctx.bucket.getBytes(bucketKeys.spikeReport(newest.run, 'filings.csv'));
  return bytes === null ? null : Buffer.from(bytes).toString('utf8');
}

async function putText(ctx: RunContext, runId: string, file: string, text: string, type = CSV) {
  await ctx.bucket.putBytes(
    bucketKeys.spikeReport(runId, file),
    new TextEncoder().encode(text),
    type,
  );
}

/** True when both halves are submitted and nothing of the plan is open or queued. */
async function labelRunComplete(
  ctx: RunContext,
  plan: SpikePlan,
  texts: ReadonlySet<string>,
  manifests: readonly LabelManifest[],
): Promise<boolean> {
  if (plan.half_one_submitted_at === null || plan.half_two_submitted_at === null) return false;
  const open = new Set(await listOpenMarkers(ctx.bucket));
  if (manifests.some((m) => m.batch_id !== null && open.has(m.batch_id))) return false;
  return !(await readLabelQueue(ctx.bucket)).some((entry) => texts.has(entry.text_sha256));
}

export async function runSpikeReport(
  ctx: RunContext,
  deps: ReportDeps,
): Promise<{ exitCode: 0 | 1; measures: MeasuresJson | null }> {
  const plan =
    deps.runId === undefined
      ? ((await listPlans(ctx.bucket))[0] ?? null)
      : await readPlan(ctx.bucket, deps.runId);
  if (plan === null) {
    ctx.log.error('spike_labels.no_plan', { runId: deps.runId ?? null });
    return { exitCode: 1, measures: null };
  }
  const runId = plan.run_id;
  const versions: VersionRow[] = await readVersions(ctx.bucket, runId);
  const facts = await readFacts(ctx, runId);
  const rubric = await loadSpikeRubric();

  const findings = new Map<
    string,
    { la: LabelFindingsFile | null; lb: LabelFindingsFile | null }
  >();
  const combined = new Map<string, readonly StoredLabel[]>();
  const byVersion = new Map<string, StoredLabel[]>();
  for (const version of versions) {
    const labels: StoredLabel[] = [];
    for (const part of version.parts) {
      const la = await ctx.bucket.getJson(
        bucketKeys.labelFindings(part.text_sha256, 'LA'),
        LabelFindingsFileSchema,
      );
      const lb = await ctx.bucket.getJson(
        bucketKeys.labelFindings(part.text_sha256, 'LB'),
        LabelFindingsFileSchema,
      );
      findings.set(part.text_sha256, { la, lb });
      if (la?.status === 'ok') {
        const stored = combineLabels(la, lb, version.code_mixed);
        combined.set(part.text_sha256, stored);
        labels.push(...stored);
      }
    }
    byVersion.set(version.version_key, labels);
  }
  const screens = await screenRequests(ctx.bucket, versions);
  const screenFindings: LabelFindingsFile[] = [];
  for (const screen of screens) {
    const s = await ctx.bucket.getJson(
      bucketKeys.labelFindings(screen.textSha256, 'S'),
      LabelFindingsFileSchema,
    );
    if (s !== null) screenFindings.push(s);
  }
  const texts = new Set([...findings.keys(), ...screens.map((s) => s.textSha256)]);
  const manifests = await labelManifests(ctx, texts);
  const tokenCounts = await ctx.bucket.getJson(
    bucketKeys.spikeReport(runId, TOKEN_COUNTS_FILE),
    TokenCountsSchema,
  );

  const measures = computeMeasurements({
    plan,
    draw: deps.draw,
    computedAt: ctx.now.toISOString(),
    versions,
    findings,
    screenFindings,
    manifests,
    tokenCounts,
  });
  const labelsMade = measures.label_run === 'made';
  const labels = labelsCsv(deps.draw, combined, versions);
  const memberVotes = labelsMade
    ? await (deps.memberVotes ?? voteviewMemberVotes)(ctx)
    : new Map<string, readonly MemberVote[]>();
  const lines = linesCsv(
    deps.draw,
    labelsMade
      ? buildClaims({ facts, versions, combined, memberVotes, phrases: rubric.phrases })
      : [],
  );
  const walk = walkCsv(walkRows({ facts, versions, labels: labelsMade ? byVersion : null }));
  const measuresText = `${JSON.stringify(measures, null, 2)}\n`;
  const half = machineHalf({
    measuresJson: measuresText,
    walkCsv: walk,
    filingsCsv: await newestFilings(ctx),
  });

  const drawDir = deps.draw === 1 ? '' : `draw-${String(deps.draw)}/`;
  await putText(ctx, runId, `${drawDir}labels.csv`, labels.csv);
  await putText(ctx, runId, `${drawDir}lines.csv`, lines.csv);
  await putText(ctx, runId, 'walk.csv', walk);
  await ctx.bucket.putJson(
    bucketKeys.spikeReport(runId, 'measures.json'),
    measures,
    MeasuresJsonSchema,
  );
  await putText(
    ctx,
    runId,
    'machine-half.json',
    `${JSON.stringify(half, null, 2)}\n`,
    'application/json',
  );

  let reported = false;
  if (plan.status !== 'reported' && (await labelRunComplete(ctx, plan, texts, manifests))) {
    await writePlan(ctx.bucket, { ...plan, status: 'reported' });
    reported = true;
    const { label_cache: cache, cache_hit_rate_bp: rate, label_p95: p95 } = measures;
    if (
      !ctx.bucket.dryRun &&
      cache !== null &&
      rate !== null &&
      p95.input !== null &&
      p95.output !== null
    ) {
      await writeLabelPricingConstants(deps.repoRoot, {
        labelCache: cache,
        hitRateBp: rate,
        inputP95: p95.input,
        outputP95: p95.output,
      });
    }
  }
  ctx.log.info('spike_labels.report', {
    runId,
    draw: deps.draw,
    labelRun: measures.label_run,
    labels: labels.split,
    linePool: lines.pool,
    agreement: half.agreement.result,
    walk: half.walk.result,
    filings: half.filings.result,
    reported,
  });
  return { exitCode: 0, measures };
}
