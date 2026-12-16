// PIPE-records-audit: `records-audit`. The draws work on preview claims computed here from the
// scope's `s13-records` output with the one claim rule (every counting rule but `audited`, the
// body's stage and the fairness file ignored); preview claims reach only the worksheets, never a
// stage output or a bundle. `--check` reads only the repository's audits file. Each run folder is
// written with `run.json` last. Logs carry body keys, run ids and counts only.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createI18n, newId } from '@citizenrun/shared';
import type {
  BIssueFamily,
  BMeasureLabel,
  BPositionClaim,
  BRecordBody,
} from '@citizenrun/shared/kinds';
import { readOverrideExport } from '../disputes/exports.ts';
import {
  loadRecordsFiles,
  loadRubricFiles,
  RecordsAuditsFileSchema,
} from '../lib/data-files-records.ts';
import type {
  LabelOverrideEntry,
  RecordsAuditsFile,
  RecordsBodyEntry,
  RubricFile,
} from '../lib/data-files-records.ts';
import { dataFileLabel } from '../lib/data-files-yaml.ts';
import { dataDir, repoRoot } from '../lib/paths.ts';
import type { RunContext } from '../lib/runner.ts';
import { DataFileError, parseYamlWith } from '../lib/yaml.ts';
import { checkAuditFile, computeRunResult } from './audit-check.ts';
import { runMinutesAuditCheck, runMinutesDraw } from './audit-minutes.ts';
import {
  drawGolive,
  drawGoliveContinuation,
  drawLines,
  drawMonthly,
  drawMonthlyContinuation,
  drawRecall,
  fairnessLines,
  labelPool,
  MONTHLY_EXTEND_TO,
  relatedRowsOf,
  renderClaimLines,
} from './audit-draws.ts';
import type { LinesContext, MonthlyBatch, PoolLabel } from './audit-draws.ts';
import { eligibleForBatch } from './audit-promote.ts';
import { drawRandom } from './audit-random.ts';
import {
  AuditRunMetaSchema,
  auditRunPrefix,
  batchFile,
  fairnessCsv,
  labelSheetRow,
  labelsCsv,
  lineSheetRow,
  linesCsv,
  readAuditBatches,
  recallCsv,
  writeAuditRun,
} from './audit-worksheets.ts';
import type { AuditRunMeta, LabelSheetRow } from './audit-worksheets.ts';
import { readScopeOutput } from './bundle-rows.ts';
import type { ScopeRows } from './bundle-rows.ts';
import { buildVoteClaims, claimCounts, FAIRNESS_ISSUE_IDS } from './claims.ts';
import type { ClaimRows } from './claims.ts';
import { readPeopleFacts } from './own-words-people.ts';
import type { PeopleFacts } from './own-words-people.ts';
import { compositionNumbers } from './reports.ts';
import { issueFamilyRows } from './rubric.ts';
import { appendAll } from '../lib/arrays.ts';

export type AuditCommand = {
  body: string | null;
  draw: 'golive' | 'monthly' | 'recall' | 'fairness' | 'minutes' | null;
  check: boolean;
  /** `--state <ST>` of the minutes draw and its check (D-942 O-Q); absent or null otherwise. */
  state?: string | null;
};

/** The repository files `records-audit` reads; a test passes its own. */
export type RecordsAuditInputs = {
  readonly bodies: readonly RecordsBodyEntry[];
  /** The rubric's families as rows. */
  readonly families: readonly BIssueFamily[];
  /** The family ids whose rubric entry has `audit_full: true`. */
  readonly auditFull: ReadonlySet<string>;
  readonly audits: ReadonlyMap<string, RecordsAuditsFile>;
  readonly labelOverrides: readonly LabelOverrideEntry[];
  /** The `data/` folder whose `records/audits/` `--check` reads. */
  readonly dataDir: string;
};

export type RecordsAuditOptions = {
  readonly inputs?: RecordsAuditInputs;
  /** Where `--check` and usage lines are printed; standard output and error when absent. */
  readonly print?: (line: string) => void;
  readonly printError?: (line: string) => void;
};

export const RECORDS_AUDIT_USAGE =
  'records-audit (--body <key> --draw golive|recall | --draw monthly [--body <key>] | --draw fairness | --body <key> --check | --draw minutes --state <ST> | --state <ST> --check)';

const SECOND_SHEET = 'labels-2.csv';
const RUN_FILE = 'run.json';
const SECOND_SHEET_LIMIT = 110;

/** The audit-full families of the rubric files. */
export function auditFullFamilies(rubric: ReadonlyMap<string, RubricFile>): Set<string> {
  const out = new Set<string>();
  for (const file of rubric.values()) {
    for (const family of file.families) if (family.audit_full) out.add(family.id);
  }
  return out;
}

/** The repository's own files under `data/`. */
export async function loadRecordsAuditInputs(): Promise<RecordsAuditInputs> {
  const files = loadRecordsFiles(repoRoot());
  const rubric = await loadRubricFiles(dataDir());
  return {
    bodies: files.bodies ?? [],
    families: issueFamilyRows(rubric),
    auditFull: auditFullFamilies(rubric),
    audits: files.audits,
    labelOverrides: files.labelOverrides ?? [],
    dataDir: dataDir(),
  };
}

/** The command's problem, or null when the flags make one of the seven forms. */
export function auditCommandProblem(cmd: AuditCommand): string | null {
  const state = cmd.state ?? null;
  const stateForm =
    state !== null &&
    /^[A-Z]{2}$/.test(state) &&
    cmd.body === null &&
    ((cmd.check && cmd.draw === null) || (!cmd.check && cmd.draw === 'minutes'));
  const ok =
    stateForm ||
    (state === null &&
      ((cmd.check && cmd.body !== null && cmd.draw === null) ||
        (!cmd.check &&
          ((cmd.draw === 'golive' && cmd.body !== null) ||
            (cmd.draw === 'recall' && cmd.body !== null) ||
            cmd.draw === 'monthly' ||
            (cmd.draw === 'fairness' && cmd.body === null)))));
  return ok ? null : `usage: pnpm run pipeline ${RECORDS_AUDIT_USAGE}`;
}

/** The stem an audits file is named by: `:` written `_`. */
function auditFileStem(body: string): string {
  return body.replaceAll(':', '_');
}

/**
 * `records-audit --body <key> --check`: one line per run, `run <id> recall_by <who> stated <x>
 * computed <y>`; 1 on a mismatch, an agent run stating `passed` or `failed`, or a file the schema
 * refuses (its findings printed: file and path, never a value); `no runs` and 0 with no file. It
 * reads the repository only.
 */
export function runAuditCheck(
  body: string,
  dataDirPath: string,
  print: (line: string) => void,
  printError: (line: string) => void,
): number {
  const path = join(dataDirPath, 'records', 'audits', `${auditFileStem(body)}.yaml`);
  if (!existsSync(path)) {
    print('no runs');
    return 0;
  }
  const label = dataFileLabel(path);
  let file: RecordsAuditsFile;
  try {
    file = parseYamlWith(readFileSync(path, 'utf8'), label, RecordsAuditsFileSchema);
  } catch (error) {
    if (!(error instanceof DataFileError)) throw error;
    for (const problem of error.problems) printError(problem);
    return 1;
  }
  if (file.body !== body) {
    printError(`${label}: body: the file is not named after its body`);
    return 1;
  }
  const check = checkAuditFile(file);
  if (check.runs.length === 0) print('no runs');
  for (const run of check.runs) {
    print(
      `run ${run.runId} recall_by ${run.recallBy} stated ${run.stated} computed ${run.computed}`,
    );
  }
  return check.mismatches > 0 || check.agentPassed > 0 ? 1 : 0;
}

/** The greatest family version, compared as year, then the number after the dot. */
function newestRubricVersion(families: readonly BIssueFamily[]): string | null {
  let best: { year: number; n: number; text: string } | null = null;
  for (const family of families) {
    const [year, n] = family.version.split('.').map(Number);
    if (year === undefined || n === undefined) continue;
    if (best === null || year > best.year || (year === best.year && n > best.n)) {
      best = { year, n, text: family.version };
    }
  }
  return best?.text ?? null;
}

/** One body's view of its scope output, with its preview claims and label pool. */
type BodyDraw = {
  readonly entry: RecordsBodyEntry;
  readonly body: BRecordBody;
  readonly rows: ScopeRows;
  readonly preview: BPositionClaim[];
  readonly labels: BMeasureLabel[];
  readonly pool: PoolLabel[];
  readonly lines: LinesContext;
};

type Loaded = { readonly kind: 'ok'; readonly draw: BodyDraw } | { readonly kind: 'missing' };

class DrawContext {
  readonly #outputs = new Map<string, Awaited<ReturnType<typeof readScopeOutput>>>();
  readonly #t = createI18n().t;

  readonly ctx: RunContext;
  readonly inputs: RecordsAuditInputs;

  constructor(ctx: RunContext, inputs: RecordsAuditInputs) {
    this.ctx = ctx;
    this.inputs = inputs;
  }

  async output(scope: string): Promise<Awaited<ReturnType<typeof readScopeOutput>>> {
    if (!this.#outputs.has(scope)) this.#outputs.set(scope, await readScopeOutput(this.ctx, scope));
    return this.#outputs.get(scope) ?? null;
  }

  async body(entry: RecordsBodyEntry): Promise<Loaded> {
    const output = await this.output(entry.scope);
    const body = output?.rows.record_bodies.find((row) => row.source_key === entry.key);
    if (output === null || body === undefined) return { kind: 'missing' };
    const rows = output.rows;
    const claimRows: ClaimRows = {
      families: this.inputs.families,
      versions: rows.measure_versions,
      labels: rows.measure_labels,
      rollCalls: rows.roll_calls,
      memberVotes: rows.member_votes,
      members: rows.record_body_members,
      measures: rows.measures,
      sponsors: rows.measure_sponsors,
    };
    const preview = buildVoteClaims(body, claimRows, {
      mode: 'preview',
      fairnessSigned: false,
    }).claims;
    const measures = new Set(
      rows.roll_calls.filter((row) => row.body_key === entry.key).map((row) => row.measure_key),
    );
    const labels = rows.measure_labels.filter((label) => measures.has(label.measure_key));
    const rollCallsByKey = new Map(rows.roll_calls.map((row) => [row.source_key, row]));
    const lines: LinesContext = {
      families: new Map(this.inputs.families.map((family) => [family.source_key, family])),
      countsOf: (claim) => claimCounts(claim, rollCallsByKey),
      relatedRows: relatedRowsOf({
        bodyKey: entry.key,
        memberVotes: rows.member_votes,
        rollCalls: rows.roll_calls,
        labels: rows.measure_labels,
      }),
      bodyName: body.name,
      t: this.#t,
    };
    return {
      kind: 'ok',
      draw: {
        entry,
        body,
        rows,
        preview,
        labels,
        pool: labelPool(preview, labels),
        lines,
      },
    };
  }
}

function sheetRows(draw: BodyDraw, drawn: readonly PoolLabel[]): LabelSheetRow[] {
  const labels = new Map(draw.labels.map((label) => [label.source_key, label]));
  const bases = new Map(draw.rows.measure_versions.map((v) => [v.source_key, v.text_basis]));
  return drawn.flatMap((pick) => {
    const label = labels.get(pick.labelKey);
    return label === undefined
      ? []
      : [labelSheetRow(pick, label, bases.get(pick.versionKey) ?? '')];
  });
}

function jsonBytes(value: unknown): Uint8Array {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

type Runner = {
  readonly ctx: RunContext;
  readonly inputs: RecordsAuditInputs;
  readonly draws: DrawContext;
  readonly rubricVersion: string;
};

function poolEmpty(ctx: RunContext, draw: string, bodyKey: string | null): number {
  ctx.log.info('records.audit.pool_empty', { draw, bodyKey });
  return 0;
}

function outputMissing(ctx: RunContext, draw: string, bodyKey: string): number {
  ctx.log.error('records.audit.scope_output_missing', { draw, bodyKey });
  return 1;
}

/** Draw 3, the agent's recall run (D-579): 30 contested measures with no label, or all. */
async function drawRecallRun(r: Runner, entry: RecordsBodyEntry): Promise<number> {
  const output = await r.draws.output(entry.scope);
  if (output === null) return outputMissing(r.ctx, 'recall', entry.key);
  const pool = output.rows.recallPool.filter((row) => row.body_key === entry.key);
  if (pool.length === 0) return poolEmpty(r.ctx, 'recall', entry.key);
  const runId = newId();
  const seed = `${entry.key}|recall|${runId}`;
  const drawn = drawRecall(pool, drawRandom(seed));
  await writeAuditRun(
    r.ctx,
    auditRunPrefix(entry.key, runId),
    { 'recall.csv': recallCsv(drawn) },
    {
      run_id: runId,
      body: entry.key,
      draw: 'recall',
      drawn_on: r.ctx.today,
      rubric_version: r.rubricVersion,
      recall_by: 'agent',
      seed,
      sizes: { recall: drawn.length },
      continuation_seed: null,
    },
  );
  r.ctx.log.info('records.audit.drawn', {
    draw: 'recall',
    bodyKey: entry.key,
    runId,
    recall: drawn.length,
  });
  return 0;
}

/** The body's newest owner run: the greatest `drawn_on`, the later in the file on a tie. */
function newestOwnerRun(file: RecordsAuditsFile | null): RecordsAuditsFile['runs'][number] | null {
  let newest: RecordsAuditsFile['runs'][number] | null = null;
  for (const run of file?.runs ?? []) {
    if (run.recall_by === 'owner' && (newest === null || run.drawn_on >= newest.drawn_on))
      newest = run;
  }
  return newest;
}

function errorsOf(labels: readonly { verdict: 'correct' | 'error' }[]): number {
  return labels.filter((label) => label.verdict === 'error').length;
}

/** Rewrites a run folder's `run.json` last, after its second sheet, with the continuation's seed. */
async function writeSecondSheet(
  r: Runner,
  prefix: string,
  rows: readonly LabelSheetRow[],
  seed: string,
): Promise<number> {
  const meta = await r.ctx.bucket.getJson(`${prefix}${RUN_FILE}`, AuditRunMetaSchema);
  if (meta === null) {
    r.ctx.log.error('records.audit.run_missing', {});
    return 1;
  }
  const next: AuditRunMeta = {
    ...meta,
    sizes: { ...meta.sizes, 'labels-2': rows.length },
    continuation_seed: seed,
  };
  await writeAuditRun(r.ctx, prefix, { [SECOND_SHEET]: labelsCsv(rows) }, next);
  return 0;
}

/**
 * Draws 1 to 4, the owner's package: the label sheet, the rendered lines, a fresh recall sample,
 * the composition report on the preview claims and the batch; or, after one error in fewer than
 * 110 verdicts of the newest owner run, the 45 more labels of its second sheet.
 */
async function drawGoliveRun(
  r: Runner,
  entry: RecordsBodyEntry,
  people: PeopleFacts,
): Promise<number> {
  const loaded = await r.draws.body(entry);
  if (loaded.kind === 'missing') return outputMissing(r.ctx, 'golive', entry.key);
  const draw = loaded.draw;
  if (draw.pool.length === 0) return poolEmpty(r.ctx, 'golive', entry.key);

  const run = newestOwnerRun(r.inputs.audits.get(entry.key) ?? null);
  if (
    run !== null &&
    errorsOf(run.labels) === 1 &&
    run.labels.length < SECOND_SHEET_LIMIT &&
    computeRunResult(run) === 'in_progress'
  ) {
    const prefix = auditRunPrefix(entry.key, run.run_id);
    if ((await r.ctx.bucket.head(`${prefix}${SECOND_SHEET}`)) === null) {
      const seed = `${entry.key}|golive-2|${run.run_id}`;
      const drawn = new Set(run.labels.map((label) => label.label));
      const more = drawGoliveContinuation(draw.pool, drawn, drawRandom(seed));
      const code = await writeSecondSheet(r, prefix, sheetRows(draw, more), seed);
      if (code === 0) {
        r.ctx.log.info('records.audit.drawn', {
          draw: 'golive-2',
          bodyKey: entry.key,
          runId: run.run_id,
          labels: more.length,
        });
      }
      return code;
    }
  }

  const runId = newId();
  const seed = `${entry.key}|golive|${runId}`;
  const rand = drawRandom(seed);
  const labels = drawGolive(draw.pool, r.inputs.auditFull, rand);
  const lines = drawLines(draw.preview, rand);
  const recall = drawRecall(
    draw.rows.recallPool.filter((row) => row.body_key === entry.key),
    rand,
  );
  const composition =
    draw.body.window_from === null
      ? null
      : compositionNumbers({
          body: draw.body,
          claims: draw.preview,
          rollCalls: draw.rows.roll_calls,
          labels: draw.labels,
          signedOn: null,
          sponsors: draw.rows.measure_sponsors,
          partyOf: (key) => people.partyOf(key),
        });
  const files: Record<string, Uint8Array> = {
    'labels.csv': labelsCsv(sheetRows(draw, labels)),
    'lines.csv': linesCsv(
      lines.map((claim) => lineSheetRow(claim, draw.lines, people.nameOf(claim.person_key) ?? '')),
    ),
    'recall.csv': recallCsv(recall),
    'composition.json': jsonBytes(composition),
    'batch.ndjson.gz': batchFile(eligibleForBatch(draw.labels, draw.pool)),
  };
  await writeAuditRun(r.ctx, auditRunPrefix(entry.key, runId), files, {
    run_id: runId,
    body: entry.key,
    draw: 'golive',
    drawn_on: r.ctx.today,
    rubric_version: r.rubricVersion,
    recall_by: 'owner',
    seed,
    sizes: { labels: labels.length, lines: lines.length, recall: recall.length },
    continuation_seed: null,
  });
  r.ctx.log.info('records.audit.drawn', {
    draw: 'golive',
    bodyKey: entry.key,
    runId,
    labels: labels.length,
    lines: lines.length,
    recall: recall.length,
  });
  return 0;
}

function monthlyFolder(date: string): string {
  return `monthly-${date}`;
}

/** The body's newest monthly entry, across its runs: the greatest `drawn_on`. */
function newestMonthly(
  file: RecordsAuditsFile | null,
): RecordsAuditsFile['runs'][number]['monthly'][number] | null {
  let newest: RecordsAuditsFile['runs'][number]['monthly'][number] | null = null;
  for (const run of file?.runs ?? []) {
    for (const entry of run.monthly) {
      if (newest === null || entry.drawn_on >= newest.drawn_on) newest = entry;
    }
  }
  return newest;
}

/**
 * Labels whose dispute was upheld since the last monthly draw: `label-overrides.yaml` entries with
 * reason `dispute_upheld` decided after it, and every label of a measure an active bucket override
 * with a report names.
 */
async function upheldSince(
  r: Runner,
  since: string | null,
  labels: readonly BMeasureLabel[],
): Promise<Set<string>> {
  const out = new Set(
    r.inputs.labelOverrides
      .filter(
        (entry) =>
          entry.reason === 'dispute_upheld' && (since === null || entry.decided_on > since),
      )
      .map((entry) => entry.label),
  );
  const measures = new Set(
    (await readOverrideExport(r.ctx, null))
      .filter((row) => row.target_type === 'measure_label' && row.report_id !== null)
      .map((row) => row.target_key),
  );
  for (const label of labels) if (measures.has(label.measure_key)) out.add(label.source_key);
  return out;
}

/** The body's monthly batch: eligible labels of its preview pool not promoted by an earlier passed batch. */
async function monthlyBatch(r: Runner, draw: BodyDraw): Promise<Map<string, string>> {
  const file = r.inputs.audits.get(draw.entry.key) ?? null;
  const promoted =
    file === null
      ? []
      : (await readAuditBatches(r.ctx, draw.entry.key, file)).batches.filter(
          (batch) => batch.passed,
        );
  return eligibleForBatch(draw.labels, draw.pool, promoted);
}

/**
 * Draw 5: 60 labels across the live bodies' batches plus every upheld label, one folder per body
 * (`monthly-<today>/`), a body already drawn today skipped; with `--body`, after one error in
 * fewer than 110 verdicts of its newest monthly entry, the continuation to 110 instead.
 */
async function drawMonthlyRun(r: Runner, only: RecordsBodyEntry | null): Promise<number> {
  const candidates = only === null ? [...r.inputs.bodies].sort((a, b) => a.sort - b.sort) : [only];
  const live: BodyDraw[] = [];
  for (const entry of candidates) {
    const loaded = await r.draws.body(entry);
    if (loaded.kind === 'ok' && loaded.draw.body.stage === 'directed') live.push(loaded.draw);
  }
  if (live.length === 0) {
    r.ctx.log.info('records.audit.no_live_body', {});
    return 0;
  }

  if (only !== null) {
    const draw = live[0];
    const entryOf = newestMonthly(r.inputs.audits.get(only.key) ?? null);
    if (
      draw !== undefined &&
      entryOf !== null &&
      errorsOf(entryOf.labels) === 1 &&
      entryOf.labels.length < SECOND_SHEET_LIMIT
    ) {
      const prefix = auditRunPrefix(only.key, monthlyFolder(entryOf.drawn_on));
      if ((await r.ctx.bucket.head(`${prefix}${SECOND_SHEET}`)) === null) {
        const seed = `${only.key}|monthly-2|${entryOf.drawn_on}`;
        const batch = await monthlyBatchOfFolder(r, prefix, draw);
        const drawn = new Set(entryOf.labels.map((label) => label.label));
        const more = drawMonthlyContinuation(batch, drawn, drawRandom(seed));
        const code = await writeSecondSheet(r, prefix, sheetRows(draw, more), seed);
        if (code === 0) {
          r.ctx.log.info('records.audit.drawn', {
            draw: 'monthly-2',
            bodyKey: only.key,
            labels: more.length,
            extendTo: MONTHLY_EXTEND_TO,
          });
        }
        return code;
      }
    }
  }

  const today = r.ctx.today;
  const batches: MonthlyBatch[] = [];
  const eligible = new Map<string, Map<string, string>>();
  let since: string | null = null;
  for (const draw of live) {
    const prefix = auditRunPrefix(draw.entry.key, monthlyFolder(today));
    if ((await r.ctx.bucket.head(`${prefix}${RUN_FILE}`)) !== null) {
      r.ctx.log.info('records.audit.already_drawn', { draw: 'monthly', bodyKey: draw.entry.key });
      continue;
    }
    const batch = await monthlyBatch(r, draw);
    eligible.set(draw.entry.key, batch);
    batches.push({
      bodyKey: draw.entry.key,
      batch: draw.pool.filter((label) => batch.has(label.labelKey)),
    });
    const last = newestMonthly(r.inputs.audits.get(draw.entry.key) ?? null)?.drawn_on ?? null;
    if (last !== null && (since === null || last > since)) since = last;
  }
  if (batches.length === 0) return 0;
  const upheld = await upheldSince(
    r,
    since,
    live.flatMap((draw) => draw.labels),
  );
  const seed = `${only?.key ?? 'all'}|monthly|${today}`;
  const drawn = drawMonthly(batches, upheld, drawRandom(seed));
  for (const draw of live) {
    const batch = eligible.get(draw.entry.key);
    if (batch === undefined) continue;
    const picks = drawn.get(draw.entry.key) ?? [];
    await writeAuditRun(
      r.ctx,
      auditRunPrefix(draw.entry.key, monthlyFolder(today)),
      { 'labels.csv': labelsCsv(sheetRows(draw, picks)), 'batch.ndjson.gz': batchFile(batch) },
      {
        run_id: monthlyFolder(today),
        body: draw.entry.key,
        draw: 'monthly',
        drawn_on: today,
        rubric_version: r.rubricVersion,
        recall_by: null,
        seed,
        sizes: { labels: picks.length, batch: batch.size },
        continuation_seed: null,
      },
    );
    r.ctx.log.info('records.audit.drawn', {
      draw: 'monthly',
      bodyKey: draw.entry.key,
      labels: picks.length,
    });
  }
  return 0;
}

/** The pool labels a monthly folder's batch file holds; the body's current batch when it has none. */
async function monthlyBatchOfFolder(
  r: Runner,
  prefix: string,
  draw: BodyDraw,
): Promise<PoolLabel[]> {
  const file = r.inputs.audits.get(draw.entry.key) ?? null;
  if (file !== null) {
    const read = await readAuditBatches(r.ctx, draw.entry.key, file);
    const kept = read.batches.find(
      (batch) => auditRunPrefix(draw.entry.key, batch.runId) === prefix,
    );
    if (kept !== undefined) return draw.pool.filter((label) => kept.labels.has(label.labelKey));
  }
  const batch = await monthlyBatch(r, draw);
  return draw.pool.filter((label) => batch.has(label.labelKey));
}

/** Draw 6: the count and category lines of the O-43 families on the House's and the Senate's preview claims. */
async function drawFairnessRun(r: Runner): Promise<number> {
  const claims: BPositionClaim[] = [];
  const contexts = new Map<string, LinesContext>();
  for (const key of ['us-house', 'us-senate']) {
    const entry = r.inputs.bodies.find((body) => body.key === key);
    if (entry === undefined) continue;
    const loaded = await r.draws.body(entry);
    if (loaded.kind === 'missing') return outputMissing(r.ctx, 'fairness', key);
    appendAll(claims, loaded.draw.preview);
    contexts.set(key, loaded.draw.lines);
  }
  const lines = fairnessLines({
    claims,
    families: r.inputs.families,
    fairnessIssueIds: FAIRNESS_ISSUE_IDS,
    render: (claim) => {
      const context = contexts.get(claim.body_key);
      if (context === undefined) throw new RangeError('a fairness claim of another body');
      return renderClaimLines(claim, context);
    },
  });
  if (lines.length === 0) return poolEmpty(r.ctx, 'fairness', null);
  const runId = newId();
  await writeAuditRun(
    r.ctx,
    auditRunPrefix('fairness', runId),
    { 'lines.csv': fairnessCsv(lines) },
    {
      run_id: runId,
      body: 'fairness',
      draw: 'fairness',
      drawn_on: r.ctx.today,
      rubric_version: r.rubricVersion,
      recall_by: null,
      seed: `fairness|${runId}`,
      sizes: { lines: lines.length },
      continuation_seed: null,
    },
  );
  r.ctx.log.info('records.audit.drawn', { draw: 'fairness', runId, lines: lines.length });
  return 0;
}

/** PIPE-records-audit. Returns the exit code: 0 done (or nothing to draw), 1 failed, 2 usage. */
export async function runRecordsAudit(
  ctx: RunContext,
  cmd: AuditCommand,
  opts: RecordsAuditOptions = {},
): Promise<number> {
  const print =
    opts.print ??
    ((line: string) => {
      process.stdout.write(`${line}\n`);
    });
  const printError =
    opts.printError ??
    ((line: string) => {
      process.stderr.write(`${line}\n`);
    });
  const problem = auditCommandProblem(cmd);
  if (problem !== null) {
    printError(problem);
    return 2;
  }
  const state = cmd.state ?? null;
  if (state !== null) {
    // The minutes draw reads the state's minutes output; its check, the repository only.
    return cmd.check
      ? runMinutesAuditCheck(state, opts.inputs?.dataDir ?? dataDir(), ctx.today, print, printError)
      : runMinutesDraw(ctx, state, print);
  }
  const inputs = opts.inputs ?? (await loadRecordsAuditInputs());
  if (cmd.check && cmd.body !== null) {
    return runAuditCheck(cmd.body, inputs.dataDir, print, printError);
  }
  const entry =
    cmd.body === null ? null : (inputs.bodies.find((body) => body.key === cmd.body) ?? null);
  if (cmd.body !== null && entry === null) {
    ctx.log.error('records.audit.unknown_body', {});
    printError(`usage: pnpm run pipeline ${RECORDS_AUDIT_USAGE}`);
    return 2;
  }
  const rubricVersion = newestRubricVersion(inputs.families);
  if (rubricVersion === null) {
    ctx.log.error('records.audit.rubric_missing', {});
    return 1;
  }
  const r: Runner = { ctx, inputs, draws: new DrawContext(ctx, inputs), rubricVersion };
  switch (cmd.draw) {
    case 'recall':
      return entry === null ? 2 : drawRecallRun(r, entry);
    case 'golive':
      return entry === null ? 2 : drawGoliveRun(r, entry, await readPeopleFacts(ctx));
    case 'monthly':
      return drawMonthlyRun(r, entry);
    case 'fairness':
      return drawFairnessRun(r);
    case 'minutes':
    case null:
      return 2;
  }
}
