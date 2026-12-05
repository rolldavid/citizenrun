// The local second pass against a stub OpenAI-compatible server started inside the test
// (PIPE-local-second-pass, D-287): no real model, no network beyond 127.0.0.1.
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXTRACT_V1_INSTRUCTIONS, buildExtractionRequest } from '@citizenrun/ai';
import { afterEach, describe, expect, it } from 'vitest';
import { storeText } from '../crawlers/text-store.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { FindingsFileSchema, writeFindings } from './findings-file.ts';
import { LocalFindingsFileSchema, readLocalFindings } from './local-findings-file.ts';
import { fixtureContext, fixtureEntry, fixtureSha } from './queue.fixtures.ts';
import { QueueEntrySchema, readQueue, writeQueue } from './queue.ts';
import type { QueueEntry } from './queue.ts';
import {
  LocalSecondPassError,
  assertLocalEndpoint,
  buildLocalRequest,
  parseLocalResponse,
  runLocalSecondPass,
  scoreBakeoff,
} from './second-pass-local.ts';
import type { BakeoffLabel, BakeoffResult, LocalSecondPassOptions } from './second-pass-local.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'second-pass-local');

function fixtureText(name: string): string {
  return readFileSync(join(FIXTURES, name), 'utf8');
}

function fixtureJson(name: string): unknown {
  return JSON.parse(fixtureText(name)) as unknown;
}

const PAGE = fixtureText('zz-fixture-page.txt');
const ENTRY_B: QueueEntry = QueueEntrySchema.parse(fixtureJson('zz-pass-b-entry.json'));
const PASS_A = FindingsFileSchema.parse(fixtureJson('zz-A.json'));
const SHA = ENTRY_B.text_sha256;

type Scripted = { readonly status: number; readonly body: unknown };
type Seen = { readonly method: string; readonly path: string; readonly body: unknown };

/** A stub OpenAI-compatible server on 127.0.0.1: scripted answers per route, the last repeating. */
async function startServer(routes: Readonly<Record<string, readonly Scripted[]>>): Promise<{
  endpoint: string;
  requests: Seen[];
  chats: () => Seen[];
  close: () => Promise<void>;
}> {
  const requests: Seen[] = [];
  const served = new Map<string, number>();
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const method = req.method ?? 'GET';
      const path = req.url ?? '/';
      requests.push({ method, path, body: raw === '' ? null : (JSON.parse(raw) as unknown) });
      const route = `${method} ${path}`;
      const script = routes[route];
      const n = served.get(route) ?? 0;
      served.set(route, n + 1);
      const answer = script?.[Math.min(n, script.length - 1)] ?? { status: 404, body: {} };
      res.writeHead(answer.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer.body));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return {
    endpoint: `http://127.0.0.1:${String(port)}/v1`,
    requests,
    chats: () => requests.filter((r) => r.path === '/v1/chat/completions'),
    close: () =>
      new Promise<void>((done) => {
        server.close(() => {
          done();
        });
      }),
  };
}

const CHAT = 'POST /v1/chat/completions';
const SHOW = 'POST /api/show';
const PROPS = 'GET /props';
const ok = (name: string): Scripted => ({ status: 200, body: fixtureJson(name) });
const NOT_FOUND: Scripted = { status: 404, body: { error: 'not found' } };

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

async function server(routes: Readonly<Record<string, readonly Scripted[]>>) {
  const s = await startServer(routes);
  closers.push(s.close);
  return s;
}

/** Counts the bucket calls a run makes; the memory bucket underneath holds the objects. */
function spied(bucket: MemoryBucket): { bucket: DataBucket; calls: string[] } {
  const calls: string[] = [];
  const proxy = new Proxy(bucket, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        calls.push(String(prop));
        return (value as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  return { bucket: proxy, calls };
}

const WRITES = new Set(['putBytes', 'putJson', 'putStream', 'delete', 'copyFrom']);

/** A bucket holding the fixture page, its pass A file and the queue. */
async function seeded(queue: readonly QueueEntry[] = [ENTRY_B]): Promise<MemoryBucket> {
  const bucket = createMemoryBucket();
  expect(await storeText(bucket, PAGE)).toBe(SHA);
  await writeFindings(bucket, PASS_A);
  await writeQueue(bucket, queue);
  return bucket;
}

function options(overrides: Partial<LocalSecondPassOptions>): LocalSecondPassOptions {
  return {
    endpoint: null,
    model: 'gemma4:12b',
    texts: null,
    labels: null,
    out: null,
    dryRun: false,
    ...overrides,
  };
}

async function refusal(promise: Promise<unknown>): Promise<LocalSecondPassError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(LocalSecondPassError);
  return error as LocalSecondPassError;
}

/** Another pass B entry over its own stored text, which holds the fixture page's sentences. */
async function otherEntry(bucket: DataBucket, seed: string): Promise<QueueEntry> {
  const sha = await storeText(bucket, `${PAGE}\nCopy ${seed}.\n`);
  await writeFindings(bucket, { ...PASS_A, text_sha256: sha, custom_id: `${sha.slice(0, 40)}A` });
  return { ...ENTRY_B, text_sha256: sha, urgency_days: 200 };
}

describe('runLocalSecondPass', () => {
  it('skipped without an endpoint', async () => {
    const s = await server({ [CHAT]: [ok('zz-chat-ok.json')] });
    const memory = await seeded();
    const before = memory.keys();
    const { bucket, calls } = spied(memory);
    const { log, lines } = captureLogger();
    const ctx = fixtureContext(bucket, { log });
    expect(await runLocalSecondPass(ctx, options({ endpoint: null }))).toEqual({
      kind: 'skipped',
      reason: 'no_endpoint',
    });
    expect(s.requests).toEqual([]);
    expect(calls).toEqual([]);
    expect(memory.keys()).toEqual(before);
    expect(lines.map((line) => [line.parsed.event, line.parsed.reason])).toEqual([
      ['second_pass.skipped', 'no_endpoint'],
    ]);
  });

  it('refuses a non-local endpoint', async () => {
    const memory = await seeded();
    const { bucket, calls } = spied(memory);
    for (const endpoint of [
      'https://models.example.com/v1',
      'http://192.168.1.10:11434/v1',
      'http://localhost.example.com/v1',
      'ftp://127.0.0.1/v1',
      'not a url',
    ]) {
      const error = await refusal(
        runLocalSecondPass(fixtureContext(bucket), options({ endpoint })),
      );
      expect(error.code).toBe('endpoint_not_local');
    }
    expect(calls).toEqual([]);
    expect(assertLocalEndpoint('http://localhost:11434/v1').port).toBe('11434');
    expect(assertLocalEndpoint('http://[::1]:8080/v1').hostname).toBe('[::1]');
  });

  it('needs a model', async () => {
    const s = await server({});
    const error = await refusal(
      runLocalSecondPass(
        fixtureContext(createMemoryBucket()),
        options({ endpoint: s.endpoint, model: null }),
      ),
    );
    expect(error.code).toBe('no_model');
    expect(s.requests).toEqual([]);
  });

  it('refuses texts without out and labels without texts', async () => {
    const s = await server({});
    const ctx = fixtureContext(createMemoryBucket());
    for (const bad of [{ texts: 'texts.jsonl' }, { labels: 'labels.jsonl' }]) {
      const error = await refusal(
        runLocalSecondPass(ctx, options({ endpoint: s.endpoint, ...bad })),
      );
      expect(error.code).toBe('bad_args');
    }
    expect(s.requests).toEqual([]);
  });

  it('the request', async () => {
    const s = await server({ [CHAT]: [ok('zz-chat-ok.json')], [SHOW]: [NOT_FOUND] });
    const bucket = await seeded();
    await runLocalSecondPass(fixtureContext(bucket), options({ endpoint: s.endpoint }));
    const chats = s.chats();
    expect(chats).toHaveLength(1);
    const body = chats[0]?.body as Record<string, unknown>;
    expect(chats[0]?.method).toBe('POST');
    const format = body.response_format as {
      type: string;
      json_schema: { name: string; strict: boolean; schema: unknown };
    };
    expect(format.type).toBe('json_schema');
    expect(format.json_schema.name).toBe('findings');
    expect(format.json_schema.strict).toBe(true);
    // Pass A's builder over the same refs and fields makes the same schema.
    const passA = buildExtractionRequest({
      url: ENTRY_B.url,
      state: ENTRY_B.state,
      retrievedOn: '2026-11-19',
      content: { kind: 'text', text: PAGE },
      refs: ENTRY_B.refs.map(({ ref, kind, label }) => ({ ref, kind, label })),
      fields: ENTRY_B.fields,
    });
    expect(format.json_schema.schema).toEqual(passA.outputSchema);
    const schema = format.json_schema.schema as {
      properties: { findings: { items: { properties: { field: { enum: string[] } } } } };
    };
    const fieldEnum = schema.properties.findings.items.properties.field.enum;
    expect(fieldEnum).toContain('o1.pay_amount');
    expect(fieldEnum).toContain('c1.filing_closes');
    expect(fieldEnum).not.toContain('c1.pay_amount');
    expect(fieldEnum.every((key) => /^(o1|c1)\.(pay_amount|filing_closes)$/.test(key))).toBe(true);
    const messages = body.messages as { role: string; content: string }[];
    expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(messages[0]?.content).toBe(EXTRACT_V1_INSTRUCTIONS);
    const user = messages[1]?.content ?? '';
    expect(user.startsWith(`<page url="${ENTRY_B.url}" state="ZZ" retrieved="2026-11-19">`)).toBe(
      true,
    );
    expect(user).toContain(PAGE);
    expect(user).toContain(
      `\n\nAnswer with JSON that matches this schema:\n${JSON.stringify(passA.outputSchema)}`,
    );
    expect(body.temperature).toBe(0);
    expect(body.stream).toBe(false);
    expect(body.model).toBe('gemma4:12b');
    for (const key of ['tools', 'tool_choice']) {
      expect(Object.keys(body)).not.toContain(key);
    }
  });

  it('writes L.json with model and quantisation', async () => {
    const s = await server({
      [CHAT]: [ok('zz-chat-ok.json')],
      [SHOW]: [ok('zz-ollama-show.json')],
    });
    const bucket = await seeded();
    const { log, lines } = captureLogger();
    const result = await runLocalSecondPass(
      fixtureContext(bucket, { log }),
      options({ endpoint: s.endpoint }),
    );
    expect(result).toEqual({
      kind: 'queue',
      model: 'gemma4:12b',
      quantisation: 'Q4_K_M',
      handled: 1,
      failed: 0,
      left: 0,
    });
    const show = s.requests.find((r) => r.path === '/api/show');
    expect(show?.body).toEqual({ model: 'gemma4:12b' });
    const file = await readLocalFindings(bucket, SHA);
    expect(file).not.toBeNull();
    expect(file?.pass).toBe('L');
    expect(file?.model).toBe('gemma4:12b');
    expect(file?.quantisation).toBe('Q4_K_M');
    expect(file?.prompt_version).toBe('extract-v1');
    expect(file?.status).toBe('ok');
    expect(file && 'batch_id' in file).toBe(false);
    expect(file && 'custom_id' in file).toBe(false);
    expect(file && 'served_model' in file).toBe(false);
    expect(file?.refs).toEqual(ENTRY_B.refs);
    expect(file?.findings.map((f) => [f.ref, f.field, f.value])).toEqual([
      ['o1', 'pay_amount', 5_290_000],
      ['c1', 'filing_closes', '2027-03-04'],
    ]);
    expect(LocalFindingsFileSchema.safeParse(file).success).toBe(true);
    // The pass B entry is handled: the paid pass B request is not made.
    expect(await readQueue(bucket)).toEqual([]);
    const done = lines.find((line) => line.raw.includes('second_pass.done'));
    expect(done?.parsed).toMatchObject({
      model: 'gemma4:12b',
      quantisation: 'Q4_K_M',
      handled: 1,
      failed: 0,
      left: 0,
    });
    // No page text, quote or URL in any log line.
    for (const line of lines) {
      expect(line.raw).not.toContain('fixture.example.gov');
      expect(line.raw).not.toContain('Board of Supervisors');
    }
  });

  it('records the served model when it differs', async () => {
    const answer = fixtureJson('zz-chat-ok.json') as Record<string, unknown>;
    const s = await server({
      [CHAT]: [{ status: 200, body: { ...answer, model: 'gemma4:12b-it-q4_K_M' } }],
    });
    const bucket = await seeded();
    await runLocalSecondPass(fixtureContext(bucket), options({ endpoint: s.endpoint }));
    expect((await readLocalFindings(bucket, SHA))?.served_model).toBe('gemma4:12b-it-q4_K_M');
  });

  it('quantisation from llama.cpp', async () => {
    const s = await server({
      [CHAT]: [ok('zz-chat-ok.json')],
      [SHOW]: [NOT_FOUND],
      [PROPS]: [ok('zz-llamacpp-props.json')],
    });
    const bucket = await seeded();
    const result = await runLocalSecondPass(
      fixtureContext(bucket),
      options({ endpoint: s.endpoint, model: 'qwen3.6:27b' }),
    );
    expect(result).toMatchObject({ kind: 'queue', quantisation: 'Q5_K_M' });
    expect((await readLocalFindings(bucket, SHA))?.quantisation).toBe('Q5_K_M');
  });

  it('quantisation from the default settings of an older llama.cpp', async () => {
    const s = await server({
      [CHAT]: [ok('zz-chat-ok.json')],
      [PROPS]: [
        {
          status: 200,
          body: { default_generation_settings: { model: 'models/gpt-oss-20b-MXFP4.gguf' } },
        },
      ],
    });
    const bucket = await seeded();
    // MXFP4 is not a token the rule reads, so nothing is guessed.
    expect(
      await runLocalSecondPass(fixtureContext(bucket), options({ endpoint: s.endpoint })),
    ).toMatchObject({ quantisation: null });
    const t = await server({
      [CHAT]: [ok('zz-chat-ok.json')],
      [PROPS]: [
        {
          status: 200,
          body: { default_generation_settings: { model: 'models/gemma4-12b.IQ4_XS.gguf' } },
        },
      ],
    });
    await writeQueue(bucket, [ENTRY_B]);
    expect(
      await runLocalSecondPass(fixtureContext(bucket), options({ endpoint: t.endpoint })),
    ).toMatchObject({ quantisation: 'IQ4_XS' });
  });

  it('quantisation not stated', async () => {
    const s = await server({ [CHAT]: [ok('zz-chat-ok.json')], [SHOW]: [NOT_FOUND] });
    const bucket = await seeded();
    const result = await runLocalSecondPass(
      fixtureContext(bucket),
      options({ endpoint: s.endpoint }),
    );
    expect(result).toMatchObject({ quantisation: null });
    expect(s.requests.map((r) => `${r.method} ${r.path}`)).toEqual([SHOW, PROPS, CHAT]);
    expect((await readLocalFindings(bucket, SHA))?.quantisation).toBeNull();
  });

  it('keeps only grounded findings', async () => {
    const s = await server({ [CHAT]: [ok('zz-chat-ungrounded.json')] });
    const bucket = await seeded();
    await runLocalSecondPass(fixtureContext(bucket), options({ endpoint: s.endpoint }));
    const file = await readLocalFindings(bucket, SHA);
    expect(file?.findings.map((f) => [f.ref, f.field, f.value])).toEqual([
      ['o1', 'pay_amount', 5_290_000],
    ]);
    expect(file?.dropped).toEqual({ not_grounded: 1, value_not_in_quote: 1 });
  });

  it('bad output leaves the entry', async () => {
    for (const name of ['zz-chat-not-json.json', 'zz-chat-wrong-schema.json']) {
      const s = await server({ [CHAT]: [ok(name)] });
      const bucket = await seeded();
      const result = await runLocalSecondPass(
        fixtureContext(bucket),
        options({ endpoint: s.endpoint }),
      );
      expect(result).toMatchObject({ kind: 'queue', handled: 0, failed: 1, left: 1 });
      expect(await readLocalFindings(bucket, SHA)).toBeNull();
      expect(await readQueue(bucket)).toEqual([ENTRY_B]);
    }
  });

  it('removes the handled entry only', async () => {
    const bucket = createMemoryBucket();
    expect(await storeText(bucket, PAGE)).toBe(SHA);
    await writeFindings(bucket, PASS_A);
    const second = await otherEntry(bucket, 'two');
    const passAEntry = fixtureEntry({ text_sha256: fixtureSha('a-only'), urgency_days: 1 });
    await writeQueue(bucket, [ENTRY_B, second, passAEntry]);
    const queued = await readQueue(bucket);
    const s = await server({
      [CHAT]: [ok('zz-chat-ok.json'), { status: 500, body: { error: 'model crashed' } }],
    });
    const result = await runLocalSecondPass(
      fixtureContext(bucket),
      options({ endpoint: s.endpoint }),
    );
    expect(result).toMatchObject({ handled: 1, failed: 1, left: 1 });
    // Pass B entries only, in queue order; the pass A entry is never sent.
    expect(s.chats()).toHaveLength(2);
    expect(await readQueue(bucket)).toEqual(queued.filter((e) => e.text_sha256 !== SHA));
    expect(await readLocalFindings(bucket, SHA)).not.toBeNull();
    expect(await readLocalFindings(bucket, second.text_sha256)).toBeNull();
  });

  it('stops when the server keeps failing', async () => {
    const bucket = createMemoryBucket();
    const entries: QueueEntry[] = [];
    for (const seed of ['1', '2', '3', '4', '5']) entries.push(await otherEntry(bucket, seed));
    await writeQueue(bucket, entries);
    const s = await server({ [CHAT]: [{ status: 500, body: { error: 'down' } }] });
    const error = await refusal(
      runLocalSecondPass(fixtureContext(bucket), options({ endpoint: s.endpoint })),
    );
    expect(error.code).toBe('server_failing');
    expect(s.chats()).toHaveLength(3);
    expect(await readQueue(bucket)).toHaveLength(5);
  });

  it('a stopped server fails the run without a single answer', async () => {
    const s = await server({});
    const endpoint = s.endpoint;
    await s.close();
    closers.pop();
    const bucket = createMemoryBucket();
    const entries: QueueEntry[] = [];
    for (const seed of ['1', '2', '3']) entries.push(await otherEntry(bucket, seed));
    await writeQueue(bucket, entries);
    const error = await refusal(runLocalSecondPass(fixtureContext(bucket), options({ endpoint })));
    expect(error.code).toBe('server_failing');
  });

  it('dry run sends and writes nothing', async () => {
    const s = await server({ [CHAT]: [ok('zz-chat-ok.json')] });
    const memory = await seeded();
    const { bucket, calls } = spied(memory);
    const result = await runLocalSecondPass(
      fixtureContext(bucket),
      options({ endpoint: s.endpoint, dryRun: true }),
    );
    expect(result).toEqual({
      kind: 'queue',
      model: 'gemma4:12b',
      quantisation: null,
      handled: 0,
      failed: 0,
      left: 1,
    });
    expect(s.requests).toEqual([]);
    expect(calls.filter((c) => WRITES.has(c))).toEqual([]);
  });
});

describe('bake-off mode', () => {
  const folders: string[] = [];
  afterEach(async () => {
    for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
  });

  async function folder(): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'second-pass-local-'));
    folders.push(dir);
    return dir;
  }

  function jsonl(rows: readonly unknown[]): string {
    return `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`;
  }

  it('bake-off mode writes local results only', async () => {
    const memory = await seeded();
    const second = await otherEntry(memory, 'bake-off');
    const keysBefore = memory.keys();
    const queueBefore = await readQueue(memory);
    const { bucket, calls } = spied(memory);
    const dir = await folder();
    const out = join(dir, 'out');
    const texts = join(dir, 'texts.jsonl');
    const labels = join(dir, 'labels.jsonl');
    const line = (entry: QueueEntry) => ({
      text_sha256: entry.text_sha256,
      url: entry.url,
      state: entry.state,
      refs: entry.refs,
      fields: entry.fields,
    });
    await writeFile(texts, jsonl([line(ENTRY_B), line(second)]));
    const quote = 'Each member of the Board of Supervisors receives an annual salary of $52,900.';
    await writeFile(
      labels,
      jsonl([
        { text_sha256: SHA, ref: 'o1', field: 'pay_amount', value: 5_290_000, quote },
        {
          text_sha256: SHA,
          ref: 'c1',
          field: 'filing_closes',
          value: '2027-03-04',
          quote: 'by March 4, 2027',
        },
        {
          text_sha256: second.text_sha256,
          ref: 'o1',
          field: 'pay_amount',
          value: 5_290_000,
          quote,
        },
      ]),
    );
    const s = await server({
      [CHAT]: [ok('zz-chat-ok.json')],
      [SHOW]: [ok('zz-ollama-show.json')],
    });
    const result = await runLocalSecondPass(
      fixtureContext(bucket),
      options({ endpoint: s.endpoint, texts, labels, out }),
    );
    expect(result).toEqual({
      kind: 'bakeoff',
      model: 'gemma4:12b',
      quantisation: 'Q4_K_M',
      pages: 2,
      score: {
        labelled: 3,
        matched: 3,
        wrong: 0,
        missed: 0,
        extra: 1,
        score: 0.75,
        byField: {
          pay_amount: { labelled: 2, matched: 2 },
          filing_closes: { labelled: 1, matched: 1 },
        },
      },
    });
    expect((await readdir(out)).sort()).toEqual(
      [`${SHA}.json`, `${second.text_sha256}.json`].sort(),
    );
    const written = JSON.parse(await readFile(join(out, `${SHA}.json`), 'utf8')) as {
      status: string;
      quantisation: string;
      findings: { ref: string; field: string; value: unknown }[];
    };
    expect(written.status).toBe('ok');
    expect(written.quantisation).toBe('Q4_K_M');
    expect(written.findings.map((f) => [f.ref, f.field, f.value])).toEqual([
      ['o1', 'pay_amount', 5_290_000],
      ['c1', 'filing_closes', '2027-03-04'],
    ]);
    // Nothing written to the bucket; the queue neither read nor changed.
    expect(calls.filter((c) => WRITES.has(c))).toEqual([]);
    expect(memory.keys()).toEqual(keysBefore);
    expect(await readQueue(memory)).toEqual(queueBefore);
    expect(memory.keys().some((key) => key === bucketKeys.findings(SHA, 'L'))).toBe(false);
  });

  it('without labels it scores nothing', async () => {
    const bucket = await seeded();
    const dir = await folder();
    const texts = join(dir, 'texts.jsonl');
    await writeFile(
      texts,
      jsonl([
        {
          text_sha256: SHA,
          url: ENTRY_B.url,
          state: 'ZZ',
          refs: ENTRY_B.refs,
          fields: ENTRY_B.fields,
        },
      ]),
    );
    const s = await server({ [CHAT]: [ok('zz-chat-ok.json')] });
    expect(
      await runLocalSecondPass(
        fixtureContext(bucket),
        options({ endpoint: s.endpoint, texts, out: join(dir, 'out') }),
      ),
    ).toMatchObject({ kind: 'bakeoff', pages: 1, score: null });
  });

  it('a label line without value is refused', async () => {
    const bucket = await seeded();
    const dir = await folder();
    const texts = join(dir, 'texts.jsonl');
    const labels = join(dir, 'labels.jsonl');
    await writeFile(
      texts,
      jsonl([
        {
          text_sha256: SHA,
          url: ENTRY_B.url,
          state: 'ZZ',
          refs: ENTRY_B.refs,
          fields: ENTRY_B.fields,
        },
      ]),
    );
    await writeFile(
      labels,
      jsonl([{ text_sha256: SHA, ref: 'o1', field: 'pay_amount', quote: 'a quote' }]),
    );
    const s = await server({ [CHAT]: [ok('zz-chat-ok.json')] });
    const error = await refusal(
      runLocalSecondPass(
        fixtureContext(bucket),
        options({ endpoint: s.endpoint, texts, labels, out: join(dir, 'out') }),
      ),
    );
    expect(error.code).toBe('bad_args');
    expect(error.message).toContain('labels line 1');
    expect(error.message).toContain('value');
    expect(s.requests).toEqual([]);
  });
});

describe('scoring', () => {
  it('scoring', () => {
    const labels: BakeoffLabel[] = [
      { text_sha256: SHA, ref: 'o1', field: 'pay_amount', value: 5_290_000 },
      { text_sha256: SHA, ref: 'c1', field: 'filing_closes', value: '2027-03-04' },
      { text_sha256: SHA, ref: 'o1', field: 'seats', value: 5 },
    ];
    const results: BakeoffResult[] = [
      { text_sha256: SHA, ref: 'o1', field: 'pay_amount', value: 5_290_000 },
      { text_sha256: SHA, ref: 'c1', field: 'filing_closes', value: '2027-03-11' },
      { text_sha256: SHA, ref: 'o1', field: 'term_years', value: 4 },
    ];
    expect(scoreBakeoff(labels, results)).toEqual({
      labelled: 3,
      matched: 1,
      wrong: 1,
      missed: 1,
      extra: 1,
      score: 0.25,
      byField: {
        pay_amount: { labelled: 1, matched: 1 },
        filing_closes: { labelled: 1, matched: 0 },
        seats: { labelled: 1, matched: 0 },
      },
    });
  });

  it('compares text case-insensitively, rounds to four decimals and scores nothing as zero', () => {
    const label: BakeoffLabel = {
      text_sha256: SHA,
      ref: 'o1',
      field: 'where_to_file',
      value: 'County Clerk',
    };
    expect(
      scoreBakeoff(
        [label],
        [
          { ...label, value: 'county clerk' },
          { ...label, ref: 'o2' },
        ],
      ).score,
    ).toBe(0.5);
    const three: BakeoffLabel[] = ['o1', 'o2', 'o3'].map((ref) => ({ ...label, ref }));
    expect(scoreBakeoff(three, [three[0] as BakeoffResult]).score).toBe(0.3333);
    expect(scoreBakeoff([], []).score).toBe(0);
  });
});

describe('the pure parts', () => {
  it('parseLocalResponse reads the findings of a chat completion', () => {
    expect(parseLocalResponse(fixtureJson('zz-chat-ok.json'))?.findings).toHaveLength(2);
    expect(parseLocalResponse(fixtureJson('zz-chat-not-json.json'))).toBeNull();
    expect(parseLocalResponse(fixtureJson('zz-chat-wrong-schema.json'))).toBeNull();
    expect(parseLocalResponse({ choices: [] })).toBeNull();
    expect(parseLocalResponse('not an object')).toBeNull();
  });

  it('buildLocalRequest carries no tools and only the asked fields', () => {
    const request = buildLocalRequest({
      text: PAGE,
      url: ENTRY_B.url,
      state: 'ZZ',
      retrievedAt: '2026-11-19T10:00:00.000Z',
      refs: ENTRY_B.refs,
      fields: ['pay_amount'],
      model: 'gpt-oss:20b',
    });
    expect(request.model).toBe('gpt-oss:20b');
    const schema = request.response_format.json_schema.schema as {
      properties: { findings: { items: { properties: { field: { enum: string[] } } } } };
    };
    expect(schema.properties.findings.items.properties.field.enum).toEqual(['o1.pay_amount']);
    expect(Object.keys(request).sort()).toEqual(
      ['messages', 'model', 'response_format', 'stream', 'temperature'].sort(),
    );
  });
});
