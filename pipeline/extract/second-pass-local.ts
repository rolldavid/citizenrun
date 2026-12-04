// `pnpm pipeline:second-pass` (PIPE-local-second-pass, D-287): a model on the owner's own machine
// stands in for pass B. Same findings schema, same grounding and plausibility as pass A, results
// written beside the other passes as `L.json` with the model name and quantisation. Optional and
// never in CI: skipped while no endpoint is set. Its bake-off mode runs labelled pages and scores
// them, writing only to a local folder.
//
// This is the one file outside the fetch layer that calls the global `fetch`: the endpoint is a
// model server on the owner's machine, never a host the pipeline crawls.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  EXTRACTION_FIELDS,
  EXTRACT_PROMPT_VERSION,
  EXTRACT_V1_INSTRUCTIONS,
  FindingsResponseSchema,
  allowedFieldKeys,
  extractionUserText,
  findingsJsonSchema,
} from '@citizenrun/ai';
import type { ExtractionField, ExtractionPage, ExtractionParse } from '@citizenrun/ai';
import { roundHalfAwayFromZero } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../lib/bucket.ts';
import { repoRoot } from '../lib/paths.ts';
import type { RunContext, StageId } from '../lib/runner.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import { readFindings } from './findings-file.ts';
import type { Finding } from './findings-file.ts';
import { keptFindings } from './findings.ts';
import { writeLocalFindings } from './local-findings-file.ts';
import {
  QueueEntrySchema,
  QueueRefSchema,
  compareQueue,
  queueKey,
  readQueue,
  writeQueue,
} from './queue.ts';
import type { QueueEntry, QueueRef } from './queue.ts';

export type LocalSecondPassOptions = {
  /** The CLI passes --endpoint, else LOCAL_LLM_ENDPOINT, else null. */
  readonly endpoint: string | null;
  /** --model, else LOCAL_LLM_MODEL, else null. */
  readonly model: string | null;
  /** --texts <file>: bake-off mode. */
  readonly texts: string | null;
  /** --labels <file>, bake-off mode only. */
  readonly labels: string | null;
  /** --out <dir>, required with --texts. */
  readonly out: string | null;
  readonly dryRun: boolean;
};

export type LocalSecondPassResult =
  | { readonly kind: 'skipped'; readonly reason: 'no_endpoint' }
  | {
      readonly kind: 'queue';
      readonly model: string;
      readonly quantisation: string | null;
      readonly handled: number;
      readonly failed: number;
      readonly left: number;
    }
  | {
      readonly kind: 'bakeoff';
      readonly model: string;
      readonly quantisation: string | null;
      readonly pages: number;
      readonly score: BakeoffScore | null;
    };

export type LocalSecondPassErrorCode =
  'endpoint_not_local' | 'no_model' | 'bad_args' | 'server_failing';

/** `server_failing` exits 1; every other code exits 2. */
export class LocalSecondPassError extends Error {
  override readonly name = 'LocalSecondPassError';
  readonly code: LocalSecondPassErrorCode;

  constructor(code: LocalSecondPassErrorCode, detail: string) {
    super(`${code}: ${detail}`);
    this.code = code;
  }
}

/** The JSON body of one chat request to the OpenAI-compatible endpoint. */
export type LocalChatRequest = {
  readonly model: string;
  readonly messages: readonly [
    { readonly role: 'system'; readonly content: string },
    { readonly role: 'user'; readonly content: string },
  ];
  readonly response_format: {
    readonly type: 'json_schema';
    readonly json_schema: {
      readonly name: 'findings';
      readonly strict: true;
      readonly schema: Readonly<Record<string, unknown>>;
    };
  };
  readonly temperature: 0;
  readonly stream: false;
};

/** A canonical value (PIPE-grounding step 6). */
export type BakeoffValue = string | number | boolean | readonly string[];
export type BakeoffLabel = {
  readonly text_sha256: string;
  readonly ref: string;
  readonly field: string;
  readonly value: BakeoffValue;
};
/** One grounded finding of the model. */
export type BakeoffResult = {
  readonly text_sha256: string;
  readonly ref: string;
  readonly field: string;
  readonly value: BakeoffValue;
};
export type BakeoffScore = {
  readonly labelled: number;
  readonly matched: number;
  readonly wrong: number;
  readonly missed: number;
  readonly extra: number;
  readonly score: number;
  readonly byField: Readonly<Record<string, { labelled: number; matched: number }>>;
};

/** Per request to the chat endpoint. */
const CHAT_TIMEOUT_MS = 300_000;
/** Per quantisation probe. */
const PROBE_TIMEOUT_MS = 5_000;
/** Failed requests in a row that stop a run: a stopped server does not walk the whole queue. */
const FAILURES_TO_STOP = 3;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);
const SCHEMA_LINE = 'Answer with JSON that matches this schema:';
/** The stages whose `office_refs` hold the offices of a state, as collect reads them. */
const OFFICE_STAGES: readonly StageId[] = ['s02-known', 's02-coops', 's04-expand'];
const QUANTISATION_TOKEN = /(?:^|[-_.])((?:I?Q\d[_A-Z0-9]*)|BF16|F16|F32)(?=[-_.]|$)/i;
const FIELDS: ReadonlySet<string> = new Set(EXTRACTION_FIELDS);
const QuantisationSchema = z.string().min(1).max(40);

/** The endpoint as a URL; it must be http(s) on this machine, or `endpoint_not_local`. */
export function assertLocalEndpoint(endpoint: string): URL {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new LocalSecondPassError('endpoint_not_local', 'the endpoint is not a URL');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new LocalSecondPassError('endpoint_not_local', 'the endpoint must use http or https');
  }
  if (!LOCAL_HOSTS.has(url.hostname.toLowerCase())) {
    throw new LocalSecondPassError(
      'endpoint_not_local',
      'the endpoint must be localhost, 127.0.0.1 or [::1]',
    );
  }
  return url;
}

function extractionFields(fields: readonly string[]): ExtractionField[] {
  return fields.filter((field): field is ExtractionField => FIELDS.has(field));
}

function pageOf(input: {
  text: string;
  url: string;
  state: string;
  retrievedAt: string;
  refs: readonly QueueRef[];
  fields: readonly string[];
}): ExtractionPage {
  return {
    url: input.url,
    state: input.state,
    retrievedOn: input.retrievedAt.slice(0, 10),
    content: { kind: 'text', text: input.text },
    refs: input.refs.map(({ ref, kind, label }) => ({ ref, kind, label })),
    fields: extractionFields(input.fields),
  };
}

/** The chat request for one text: pass A's instruction block and user message, and its schema. */
export function buildLocalRequest(input: {
  text: string;
  url: string;
  state: string;
  retrievedAt: string;
  refs: readonly QueueRef[];
  fields: readonly string[];
  model: string;
}): LocalChatRequest {
  const page = pageOf(input);
  const schema = findingsJsonSchema(allowedFieldKeys(page.refs, page.fields));
  return {
    model: input.model,
    messages: [
      { role: 'system', content: EXTRACT_V1_INSTRUCTIONS },
      {
        role: 'user',
        content: `${extractionUserText(page)}\n\n${SCHEMA_LINE}\n${JSON.stringify(schema)}`,
      },
    ],
    response_format: {
      type: 'json_schema',
      json_schema: { name: 'findings', strict: true, schema },
    },
    temperature: 0,
    stream: false,
  };
}

/** The findings of a chat completion body, or null when it holds none in the findings schema. */
export function parseLocalResponse(
  body: unknown,
): { findings: { field: string; value: string; quote: string }[] } | null {
  const ChatSchema = z.object({
    choices: z.array(z.object({ message: z.object({ content: z.string() }) })).min(1),
  });
  const chat = ChatSchema.safeParse(body);
  if (!chat.success) {
    return null;
  }
  const content = chat.data.choices[0]?.message.content;
  if (content === undefined) {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return null;
  }
  const parsed = FindingsResponseSchema.safeParse(json);
  return parsed.success ? { findings: parsed.data.findings } : null;
}

/** Each finding's field matched to the allowed keys as pass A's parse matches them (D-285). */
function asExtractionParse(
  findings: readonly { field: string; value: string; quote: string }[],
  allowed: readonly string[],
): Extract<ExtractionParse, { kind: 'findings' }> {
  const byLower = new Map(allowed.map((key) => [key.toLowerCase(), key]));
  const kept: { field: string; value: string; quote: string }[] = [];
  let unknownFields = 0;
  for (const finding of findings) {
    const field = byLower.get(finding.field.toLowerCase());
    if (field === undefined) {
      unknownFields += 1;
      continue;
    }
    kept.push({ field, value: finding.value, quote: finding.quote });
  }
  return { kind: 'findings', findings: kept, unknownFields };
}

/** Canonical values compared case-insensitively (D-285); a list as its sorted members. */
function valueKey(value: BakeoffValue): string {
  if (typeof value === 'string') {
    return JSON.stringify(value.toLowerCase());
  }
  if (Array.isArray(value)) {
    return JSON.stringify([...(value as readonly string[])].map((v) => v.toLowerCase()).sort());
  }
  return JSON.stringify(value);
}

function scoreKey(item: { text_sha256: string; ref: string; field: string }): string {
  return `${item.text_sha256}|${item.ref.toLowerCase()}|${item.field}`;
}

/**
 * The bake-off score: per labelled (text, ref, field), a model value equal to the label is
 * matched, another value wrong, none missed; a grounded value with no label is extra.
 * score = matched / (labelled + extra), to four decimals.
 */
export function scoreBakeoff(
  labels: readonly BakeoffLabel[],
  results: readonly BakeoffResult[],
): BakeoffScore {
  const labelled = new Map<string, Set<string>>();
  const fieldOf = new Map<string, string>();
  for (const label of labels) {
    const key = scoreKey(label);
    const set = labelled.get(key) ?? new Set<string>();
    set.add(valueKey(label.value));
    labelled.set(key, set);
    fieldOf.set(key, label.field);
  }
  const given = new Map<string, Set<string>>();
  for (const result of results) {
    const key = scoreKey(result);
    const set = given.get(key) ?? new Set<string>();
    set.add(valueKey(result.value));
    given.set(key, set);
  }
  let total = 0;
  let matched = 0;
  let wrong = 0;
  let missed = 0;
  let extra = 0;
  const byField: Record<string, { labelled: number; matched: number }> = {};
  for (const [key, values] of labelled) {
    const field = fieldOf.get(key) ?? '';
    const row = byField[field] ?? { labelled: 0, matched: 0 };
    const answers = given.get(key) ?? new Set<string>();
    const hit = [...values].filter((value) => answers.has(value)).length;
    const unmatchedLabels = values.size - hit;
    const otherAnswers = [...answers].filter((value) => !values.has(value)).length;
    const pairedWrong = Math.min(unmatchedLabels, otherAnswers);
    total += values.size;
    matched += hit;
    wrong += pairedWrong;
    missed += unmatchedLabels - pairedWrong;
    extra += otherAnswers - pairedWrong;
    row.labelled += values.size;
    row.matched += hit;
    byField[field] = row;
  }
  for (const [key, answers] of given) {
    if (!labelled.has(key)) {
      extra += answers.size;
    }
  }
  const denominator = total + extra;
  return {
    labelled: total,
    matched,
    wrong,
    missed,
    extra,
    score: denominator === 0 ? 0 : roundHalfAwayFromZero(matched / denominator, 4),
    byField,
  };
}

type HttpAnswer = { readonly status: number; readonly json: unknown };

/** One JSON request; null when the server could not be reached or did not answer in time. */
async function requestJson(
  url: string,
  init: { method: 'GET' | 'POST'; body?: unknown },
  timeoutMs: number,
): Promise<HttpAnswer | null> {
  try {
    const response = await fetch(url, {
      method: init.method,
      headers:
        init.body === undefined
          ? { accept: 'application/json' }
          : { accept: 'application/json', 'content-type': 'application/json' },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await response.text();
    let json: unknown = undefined;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { status: response.status, json };
  } catch {
    return null;
  }
}

function quantisationToken(path: unknown): string | null {
  if (typeof path !== 'string') {
    return null;
  }
  const file = path.split(/[\\/]/).pop() ?? '';
  const match = QUANTISATION_TOKEN.exec(file);
  const token = match?.[1];
  return token !== undefined && QuantisationSchema.safeParse(token).success ? token : null;
}

/**
 * The model's quantisation as the server states it, asked once at the endpoint's origin: Ollama's
 * `/api/show`, then llama.cpp's `/props`. Null when neither says; never guessed.
 */
async function probeQuantisation(origin: string, model: string): Promise<string | null> {
  const show = await requestJson(
    `${origin}/api/show`,
    { method: 'POST', body: { model } },
    PROBE_TIMEOUT_MS,
  );
  if (show?.status === 200) {
    const level = z
      .object({ details: z.object({ quantization_level: QuantisationSchema }) })
      .safeParse(show.json);
    if (level.success) {
      return level.data.details.quantization_level;
    }
  }
  const props = await requestJson(`${origin}/props`, { method: 'GET' }, PROBE_TIMEOUT_MS);
  if (props?.status === 200) {
    const body = z
      .object({
        model_path: z.unknown().optional(),
        default_generation_settings: z.object({ model: z.unknown().optional() }).optional(),
      })
      .safeParse(props.json);
    if (body.success) {
      return (
        quantisationToken(body.data.model_path) ??
        quantisationToken(body.data.default_generation_settings?.model)
      );
    }
  }
  return null;
}

type ChatOutcome =
  | {
      readonly ok: true;
      readonly findings: { field: string; value: string; quote: string }[];
      readonly servedModel: string | null;
    }
  | { readonly ok: false; readonly reason: string };

async function chat(endpoint: string, request: LocalChatRequest): Promise<ChatOutcome> {
  const answer = await requestJson(
    `${endpoint.replace(/\/+$/, '')}/chat/completions`,
    { method: 'POST', body: request },
    CHAT_TIMEOUT_MS,
  );
  if (answer === null) {
    return { ok: false, reason: 'no_answer' };
  }
  if (answer.status !== 200) {
    return { ok: false, reason: `http_${String(answer.status)}` };
  }
  const parsed = parseLocalResponse(answer.json);
  if (parsed === null) {
    return { ok: false, reason: 'invalid_output' };
  }
  const served = z.object({ model: z.string().min(1).max(100) }).safeParse(answer.json);
  return {
    ok: true,
    findings: parsed.findings,
    servedModel: served.success && served.data.model !== request.model ? served.data.model : null,
  };
}

async function readStoredText(ctx: RunContext, textSha256: string): Promise<string | null> {
  const bytes = await ctx.bucket.getBytes(bucketKeys.textCache(textSha256));
  return bytes === null ? null : gunzipSync(bytes).toString('utf8');
}

/** The offices of a state by slug, from the stages that create offices, read once per state. */
function officeRefsReader(
  ctx: RunContext,
): (state: string) => Promise<ReadonlyMap<string, OfficeRefRow>> {
  const byState = new Map<string, ReadonlyMap<string, OfficeRefRow>>();
  return async (state) => {
    const known = byState.get(state);
    if (known !== undefined) {
      return known;
    }
    const refs = new Map<string, OfficeRefRow>();
    for (const stage of OFFICE_STAGES) {
      for (const row of (await loadStageRows(
        ctx,
        stage,
        state,
        OFFICE_REFS_FILE,
        OfficeRefRowSchema,
      )) ?? []) {
        if (!refs.has(row.slug)) {
          refs.set(row.slug, row);
        }
      }
    }
    byState.set(state, refs);
    return refs;
  };
}

type Page = {
  readonly text_sha256: string;
  readonly url: string;
  readonly state: string;
  readonly refs: readonly QueueRef[];
  readonly fields: readonly string[];
  readonly retrievedAt: string;
};

type PageOutcome =
  | {
      readonly ok: true;
      readonly findings: Finding[];
      readonly dropped: Record<string, number>;
      readonly servedModel: string | null;
    }
  | { readonly ok: false; readonly reason: string };

/** Step 4's request for one page, then step 5: schema, field match, grounding, plausibility. */
async function runPage(
  ctx: RunContext,
  endpoint: string,
  model: string,
  page: Page,
  text: string,
  officeRefsFor: (state: string) => Promise<ReadonlyMap<string, OfficeRefRow>>,
): Promise<PageOutcome> {
  const request = buildLocalRequest({ ...page, text, model });
  const outcome = await chat(endpoint, request);
  if (!outcome.ok) {
    return outcome;
  }
  const allowed = allowedFieldKeys(
    page.refs.map(({ ref, kind, label }) => ({ ref, kind, label })),
    extractionFields(page.fields),
  );
  const kept = keptFindings(asExtractionParse(outcome.findings, allowed), 'A', text, {
    today: ctx.today,
    refsByRef: new Map(page.refs.map((ref) => [ref.ref, ref])),
    officeRefs: await officeRefsFor(page.state),
  });
  return {
    ok: true,
    findings: kept.findings,
    dropped: kept.dropped,
    servedModel: outcome.servedModel,
  };
}

/** Counts failed requests in a row and stops the run at the third. */
function failureCounter(ctx: RunContext, model: string): { fail(): void; succeed(): void } {
  let inARow = 0;
  return {
    fail() {
      inARow += 1;
      if (inARow >= FAILURES_TO_STOP) {
        ctx.log.warn('second_pass.stopped', { model, failures_in_a_row: inARow });
        throw new LocalSecondPassError(
          'server_failing',
          `${String(inARow)} requests in a row failed`,
        );
      }
    },
    succeed() {
      inARow = 0;
    },
  };
}

function passBEntries(queue: readonly QueueEntry[]): QueueEntry[] {
  return queue.filter((entry) => entry.pass === 'B').sort(compareQueue);
}

/** Queue mode: each pass B entry through the local model; a handled entry leaves the queue. */
async function runQueue(
  ctx: RunContext,
  endpoint: URL,
  model: string,
  dryRun: boolean,
): Promise<LocalSecondPassResult> {
  const entries = passBEntries(await readQueue(ctx.bucket));
  if (dryRun) {
    ctx.log.info('second_pass.dry_run', { model, pass_b_entries: entries.length });
    return {
      kind: 'queue',
      model,
      quantisation: null,
      handled: 0,
      failed: 0,
      left: entries.length,
    };
  }
  const quantisation = await probeQuantisation(endpoint.origin, model);
  const officeRefsFor = officeRefsReader(ctx);
  const failures = failureCounter(ctx, model);
  let handled = 0;
  let failed = 0;
  for (const entry of entries) {
    const text = entry.content === 'text' ? await readStoredText(ctx, entry.text_sha256) : null;
    const passA = await readFindings(ctx.bucket, entry.text_sha256, 'A');
    if (text === null || passA === null) {
      // Nothing to send: the entry waits; this is not the server failing.
      failed += 1;
      ctx.log.warn('second_pass.entry_skipped', {
        text_sha256: entry.text_sha256,
        reason: text === null ? 'text_missing' : 'pass_a_missing',
      });
      continue;
    }
    const outcome = await runPage(
      ctx,
      endpoint.href,
      model,
      { ...entry, retrievedAt: entry.enqueued_at },
      text,
      officeRefsFor,
    );
    if (!outcome.ok) {
      failed += 1;
      ctx.log.warn('second_pass.request_failed', {
        text_sha256: entry.text_sha256,
        reason: outcome.reason,
      });
      failures.fail();
      continue;
    }
    failures.succeed();
    await writeLocalFindings(ctx.bucket, {
      text_sha256: entry.text_sha256,
      pass: 'L',
      url: entry.url,
      state: entry.state,
      jurisdiction_keys: entry.jurisdiction_keys,
      refs: entry.refs,
      fields: entry.fields,
      content: entry.content,
      model,
      ...(outcome.servedModel === null ? {} : { served_model: outcome.servedModel }),
      quantisation,
      prompt_version: EXTRACT_PROMPT_VERSION,
      status: 'ok',
      collected_at: ctx.now.toISOString(),
      findings: outcome.findings,
      dropped: outcome.dropped,
    });
    // The local model stands in for pass B, so the paid pass B request is not made (D-287).
    const key = queueKey(entry);
    const queue = await readQueue(ctx.bucket);
    await writeQueue(
      ctx.bucket,
      queue.filter((queued) => queueKey(queued) !== key),
    );
    handled += 1;
  }
  const left = passBEntries(await readQueue(ctx.bucket)).length;
  ctx.log.info('second_pass.done', { model, quantisation, handled, failed, left });
  return { kind: 'queue', model, quantisation, handled, failed, left };
}

const TextLineSchema = z.object({
  text_sha256: QueueEntrySchema.shape.text_sha256,
  url: QueueEntrySchema.shape.url,
  state: QueueEntrySchema.shape.state,
  refs: z.array(QueueRefSchema).min(1),
  fields: QueueEntrySchema.shape.fields,
});

/** Four scored keys; any other key (a label's `quote`) is stripped. */
const LabelLineSchema = z.object({
  text_sha256: QueueEntrySchema.shape.text_sha256,
  ref: QueueRefSchema.shape.ref,
  field: z.enum(EXTRACTION_FIELDS),
  value: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]),
});

function localPath(path: string): string {
  return isAbsolute(path) ? path : resolve(repoRoot(), path);
}

/** A JSON Lines file, each non-blank line parsed; a line that fails is `bad_args` with its number. */
async function readJsonLines<T>(path: string, what: string, schema: z.ZodType<T>): Promise<T[]> {
  let raw: string;
  try {
    raw = await readFile(localPath(path), 'utf8');
  } catch {
    throw new LocalSecondPassError('bad_args', `the ${what} file cannot be read`);
  }
  const rows: T[] = [];
  for (const [index, line] of raw.split('\n').entries()) {
    if (line.trim() === '') continue;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new LocalSecondPassError('bad_args', `${what} line ${String(index + 1)} is not JSON`);
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      const keys = parsed.error.issues.map((issue) => issue.path.join('.') || '(line)').join(', ');
      throw new LocalSecondPassError(
        'bad_args',
        `${what} line ${String(index + 1)} does not match its format (${keys})`,
      );
    }
    rows.push(parsed.data);
  }
  return rows;
}

/** Bake-off mode: labelled pages through the model, results to a local folder only. */
async function runBakeoff(
  ctx: RunContext,
  endpoint: URL,
  model: string,
  opts: { texts: string; labels: string | null; out: string; dryRun: boolean },
): Promise<LocalSecondPassResult> {
  const pages = await readJsonLines(opts.texts, 'texts', TextLineSchema);
  const labels =
    opts.labels === null ? null : await readJsonLines(opts.labels, 'labels', LabelLineSchema);
  if (opts.dryRun) {
    ctx.log.info('second_pass.dry_run', { model, pages: pages.length });
    return { kind: 'bakeoff', model, quantisation: null, pages: pages.length, score: null };
  }
  const out = localPath(opts.out);
  await mkdir(out, { recursive: true });
  const quantisation = await probeQuantisation(endpoint.origin, model);
  const officeRefsFor = officeRefsReader(ctx);
  const failures = failureCounter(ctx, model);
  const results: BakeoffResult[] = [];
  let failed = 0;
  for (const page of pages) {
    const text = await readStoredText(ctx, page.text_sha256);
    const file = join(out, `${page.text_sha256}.json`);
    const base = { text_sha256: page.text_sha256, model, quantisation };
    if (text === null) {
      failed += 1;
      await writeFile(file, `${JSON.stringify({ ...base, status: 'text_missing' }, null, 2)}\n`);
      continue;
    }
    const outcome = await runPage(
      ctx,
      endpoint.href,
      model,
      { ...page, retrievedAt: ctx.now.toISOString() },
      text,
      officeRefsFor,
    );
    if (!outcome.ok) {
      failed += 1;
      await writeFile(
        file,
        `${JSON.stringify({ ...base, status: 'failed', reason: outcome.reason }, null, 2)}\n`,
      );
      failures.fail();
      continue;
    }
    failures.succeed();
    await writeFile(
      file,
      `${JSON.stringify(
        {
          ...base,
          ...(outcome.servedModel === null ? {} : { served_model: outcome.servedModel }),
          status: 'ok',
          findings: outcome.findings,
          dropped: outcome.dropped,
        },
        null,
        2,
      )}\n`,
    );
    for (const finding of outcome.findings) {
      results.push({
        text_sha256: page.text_sha256,
        ref: finding.ref,
        field: finding.field,
        value: finding.value,
      });
    }
  }
  const score = labels === null ? null : scoreBakeoff(labels, results);
  ctx.log.info('second_pass.done', {
    model,
    quantisation,
    pages: pages.length,
    failed,
    score: score?.score ?? null,
  });
  return { kind: 'bakeoff', model, quantisation, pages: pages.length, score };
}

/**
 * The command. Skipped (no request, no bucket read or write) while no endpoint is set (D-287);
 * a non-local endpoint, a missing model or a bad argument is refused before anything is read.
 */
export async function runLocalSecondPass(
  ctx: RunContext,
  opts: LocalSecondPassOptions,
): Promise<LocalSecondPassResult> {
  if (opts.endpoint === null) {
    ctx.log.info('second_pass.skipped', { reason: 'no_endpoint' });
    return { kind: 'skipped', reason: 'no_endpoint' };
  }
  const endpoint = assertLocalEndpoint(opts.endpoint);
  if (opts.model === null) {
    throw new LocalSecondPassError('no_model', 'no model is set');
  }
  if (opts.texts !== null && opts.out === null) {
    throw new LocalSecondPassError('bad_args', '--texts needs --out');
  }
  if (opts.labels !== null && opts.texts === null) {
    throw new LocalSecondPassError('bad_args', '--labels needs --texts');
  }
  if (opts.texts !== null && opts.out !== null) {
    return runBakeoff(ctx, endpoint, opts.model, {
      texts: opts.texts,
      labels: opts.labels,
      out: opts.out,
      dryRun: opts.dryRun,
    });
  }
  return runQueue(ctx, endpoint, opts.model, opts.dryRun);
}
