import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { captureLogger } from '../../../testing/capture-log.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { bucketKeys } from '../../bucket.ts';
import type { DataBucket } from '../../bucket.ts';
import { TestClock } from '../test-fakes.ts';
import type { FetchRequest, FetchResult, Fetcher, StreamResult } from '../types.ts';
import {
  CORPUS_LAW_MCP_URL,
  CORPUS_LAW_RATE_WAIT_MS,
  createCorpusLawClient,
  nodeFromText,
  parseEventStream,
  statedInstant,
} from './corpus-law.ts';
import {
  CorpusLawLedgerSchema,
  readCorpusLawLedger,
  corpusUnavailable,
  noteCorpusExhaustion,
} from './corpus-ledger.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const INIT = JSON.parse(
  readFileSync(join(FIXTURES, 'corpus-law-initialize.json'), 'utf8'),
) as Record<string, unknown>;
const NODE = JSON.parse(readFileSync(join(FIXTURES, 'corpus-law-get-node.json'), 'utf8')) as Record<
  string,
  unknown
>;
const RATE_LIMITED = JSON.parse(
  readFileSync(join(FIXTURES, 'corpus-law-rate-limited.json'), 'utf8'),
) as Record<string, unknown>;
/** A test placeholder, not a key. */
const KEY = 'cp_zz-fixture-placeholder';
const NODE_ID = 'a99cab9a-b4bd-4400-96b8-4a75c3ccccde';
const NOW = '2026-12-09T20:00:00.000Z';

type Sent = {
  url: string;
  class: string;
  headers: Readonly<Record<string, string>>;
  body: string;
  method: string;
  id: number;
};
type Answer =
  { status: number; contentType: string; body: string } | Exclude<FetchResult, { kind: 'ok' }>;

/** The fixture answer under the request's id, as the server would number it. */
function withId(message: Record<string, unknown>, id: number): string {
  return JSON.stringify({ ...message, id });
}

const asJson =
  (message: Record<string, unknown>) =>
  (id: number): Answer => ({
    status: 200,
    contentType: 'application/json',
    body: withId(message, id),
  });

/** A fetcher whose `stream` answers from a script, recording every request. */
function scriptedFetcher(toolAnswers: ((id: number) => Answer)[]) {
  const sent: Sent[] = [];
  const queue = [...toolAnswers];
  const fetcher: Pick<Fetcher, 'stream'> = {
    async stream(req: FetchRequest, consume): Promise<StreamResult> {
      const body = Buffer.from(req.body ?? new Uint8Array()).toString('utf8');
      const message = JSON.parse(body) as { id: number; method: string };
      sent.push({
        url: req.url,
        class: req.class,
        headers: req.headers ?? {},
        body,
        method: message.method,
        id: message.id,
      });
      const answer =
        message.method === 'initialize'
          ? asJson(INIT)(message.id)
          : (queue.shift() ?? asJson(NODE))(message.id);
      if ('kind' in answer) {
        return answer;
      }
      if (answer.status < 200 || answer.status >= 300) {
        return { kind: 'error', status: answer.status, reason: 'http_status' };
      }
      const bytes = Buffer.from(answer.body, 'utf8');
      const verdict = await consume(Readable.from([bytes]), {
        status: answer.status,
        contentType: answer.contentType,
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: answer.status,
        bytes: bytes.byteLength,
        aborted: verdict === 'abort',
      };
    },
  };
  return { fetcher, sent };
}

function client(
  answers: ((id: number) => Answer)[],
  opts: { key?: string | undefined; bucket?: DataBucket; cap?: number } = {},
) {
  const { fetcher, sent } = scriptedFetcher(answers);
  const { log, lines } = captureLogger();
  const clock = new TestClock(NOW);
  const bucket = opts.bucket ?? createMemoryBucket();
  const corpus = createCorpusLawClient({
    fetcher,
    bucket,
    env: {
      CORPUS_LAW_KEY: 'key' in opts ? opts.key : KEY,
      CORPUS_LAW_MONTHLY_CAP: opts.cap,
    },
    log,
    clock,
  });
  return { corpus, sent, lines, clock, bucket };
}

const status429 = (): Answer => ({ kind: 'error', status: 429, reason: 'http_status' });

describe('the Corpus Law client', () => {
  it('sends the key only in Authorization, and no log line holds it', async () => {
    const { corpus, sent, lines } = client([asJson(NODE)]);
    const answer = await corpus.getNode(NODE_ID);
    expect(answer.kind).toBe('ok');
    expect(sent.map((request) => request.method)).toEqual(['initialize', 'tools/call']);
    for (const request of sent) {
      expect(request.url).toBe(CORPUS_LAW_MCP_URL);
      expect(request.class).toBe('api');
      expect(request.headers.authorization).toBe(`Bearer ${KEY}`);
      const others = Object.entries(request.headers).filter(([name]) => name !== 'authorization');
      expect(others.some(([, value]) => value.includes(KEY))).toBe(false);
      expect(request.url).not.toContain(KEY);
      expect(request.body).not.toContain(KEY);
    }
    expect(JSON.parse(sent[1]?.body ?? '')).toEqual({
      jsonrpc: '2.0',
      id: sent[1]?.id,
      method: 'tools/call',
      params: { name: 'law.get_node', arguments: { id: NODE_ID } },
    });
    expect(sent[1]?.headers['mcp-protocol-version']).toBe('2025-06-18');
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.raw).not.toContain(KEY);
      expect(line.raw).not.toContain(NODE_ID);
    }
  });

  it('makes no request without the key and logs corpus_law.no_key once', async () => {
    const { corpus, sent, lines } = client([], { key: undefined });
    expect(await corpus.getNode(NODE_ID)).toEqual({ kind: 'no_key' });
    expect(await corpus.search({ query: 'zz' })).toEqual({ kind: 'no_key' });
    expect(sent).toEqual([]);
    expect(lines.map((line) => line.parsed.event)).toEqual(['corpus_law.no_key']);
  });

  it('parses an event-stream answer', async () => {
    const { corpus } = client([
      (id) => ({
        status: 200,
        contentType: 'text/event-stream',
        body: `event: message\nid: 1\ndata: ${withId(NODE, id)}\n\n`,
      }),
    ]);
    const answer = await corpus.getNode(NODE_ID);
    expect(answer.kind).toBe('ok');
    expect(answer.kind === 'ok' ? answer.value.citation : null).toBe('Miss. Code Ann. § 75-29-951');
  });

  it('a 429 waits 60 s once, then stops the run', async () => {
    const { corpus, sent, clock, lines } = client([status429, status429]);
    expect(await corpus.getNode(NODE_ID)).toEqual({ kind: 'stopped', reason: 'rate_limited' });
    expect(clock.sleeps).toEqual([CORPUS_LAW_RATE_WAIT_MS]);
    const calls = sent.filter((request) => request.method === 'tools/call').length;
    expect(calls).toBe(2);
    expect(await corpus.search({ query: 'zz' })).toEqual({
      kind: 'stopped',
      reason: 'rate_limited',
    });
    expect(sent.filter((request) => request.method === 'tools/call')).toHaveLength(calls);
    expect(lines.map((line) => line.parsed.event)).toContain('corpus_law.stopped');
  });

  it('the API rate-limit answer waits once, and a later one stops the run', async () => {
    const { corpus, clock } = client([asJson(RATE_LIMITED), asJson(NODE), asJson(RATE_LIMITED)]);
    const first = await corpus.getNode(NODE_ID);
    expect(first.kind).toBe('ok');
    expect(clock.sleeps).toEqual([CORPUS_LAW_RATE_WAIT_MS]);
    expect(await corpus.getNode(NODE_ID)).toEqual({ kind: 'stopped', reason: 'rate_limited' });
    expect(clock.sleeps).toEqual([CORPUS_LAW_RATE_WAIT_MS]);
  });

  it('a spent quota stops the run without a wait', async () => {
    const quota = {
      ...RATE_LIMITED,
      result: {
        ...(RATE_LIMITED.result as Record<string, unknown>),
        _meta: { 'us.corpuslaw/refusal': { code: -32002, reason: 'quota_exhausted' } },
      },
    };
    const { corpus, clock, bucket } = client([asJson(quota)]);
    expect(await corpus.getNode(NODE_ID)).toEqual({ kind: 'stopped', reason: 'quota_exhausted' });
    expect(clock.sleeps).toEqual([]);
    expect(await corpusUnavailable(bucket, new Date(NOW), 900)).toBe(true);
    const second = client([], { bucket });
    expect(await second.corpus.getNode(NODE_ID)).toEqual({
      kind: 'stopped',
      reason: 'quota_exhausted',
    });
    expect(second.sent).toHaveLength(0);
    expect((await readCorpusLawLedger(bucket, '2026-12'))?.calls).toBe(1);
    expect(await corpusUnavailable(bucket, new Date('2026-12-10T20:00:00Z'), 900)).toBe(false);
    expect(await corpusUnavailable(bucket, new Date('2026-12-10T20:00:00Z'), 1)).toBe(true);
    await noteCorpusExhaustion(bucket, new Date('2026-12-31T22:00:00Z'));
    expect(await corpusUnavailable(bucket, new Date('2027-01-01T00:00:00Z'), 900)).toBe(false);
  });

  it('an unreadable pause hint never bypasses the billing ledger', async () => {
    const bucket = createMemoryBucket();
    await bucket.putBytes(
      bucketKeys.corpusLawPause('2026-12'),
      Buffer.from('{}'),
      'application/json',
    );
    const { corpus, lines } = client([asJson(NODE)], { bucket, cap: 1 });
    expect((await corpus.getNode(NODE_ID)).kind).toBe('ok');
    expect(lines.map((line) => line.parsed.event)).toContain('corpus_law.pause_read_failed');
    expect((await corpus.getNode(NODE_ID)).kind).toBe('cap');
    expect((await readCorpusLawLedger(bucket, '2026-12'))?.calls).toBe(1);
  });

  it('the 901st call of the month is refused at the default cap', async () => {
    const bucket = createMemoryBucket();
    const key = bucketKeys.corpusLawLedger('2026-12');
    await bucket.putJson(
      key,
      { month: '2026-12', calls: 899, updated_at: '2026-12-01T00:00:00.000Z' },
      CorpusLawLedgerSchema,
    );
    const { corpus, sent, lines } = client([asJson(NODE)], { bucket });
    expect((await corpus.getNode(NODE_ID)).kind).toBe('ok');
    expect((await readCorpusLawLedger(bucket, '2026-12'))?.calls).toBe(900);
    const before = sent.length;
    expect(await corpus.getNode(NODE_ID)).toEqual({ kind: 'cap', calls: 900, cap: 900 });
    expect(sent).toHaveLength(before);
    expect(lines.map((line) => line.parsed)).toContainEqual(
      expect.objectContaining({ event: 'corpus_law.cap', calls: 900, cap: 900 }),
    );
    expect((await readCorpusLawLedger(bucket, '2026-12'))?.calls).toBe(900);
  });

  it('counts each tool call in the month, not the handshake', async () => {
    const { corpus, bucket } = client([asJson(NODE), asJson(NODE)]);
    await corpus.getNode(NODE_ID);
    await corpus.getNode(NODE_ID);
    expect(await readCorpusLawLedger(bucket, '2026-12')).toEqual({
      month: '2026-12',
      calls: 2,
      updated_at: NOW,
    });
  });

  it('returns a node with its official sources and the stated as-of date', async () => {
    const { corpus } = client([asJson(NODE)]);
    const answer = await corpus.getNode(NODE_ID);
    if (answer.kind !== 'ok') {
      throw new Error(answer.kind);
    }
    expect(answer.value).toMatchObject({
      nodeId: NODE_ID,
      citation: 'Miss. Code Ann. § 75-29-951',
      jurisdiction: { name: 'Mississippi', level: 'state' },
      provenance: [
        {
          publisher: 'Public.Resource.Org MS Code',
          officialUrl:
            'https://unicourt.github.io/cic-code-ms/transforms/ms/ocms/r78/gov.ms.code.title.75.html',
          fetchedAt: '2026-06-09T22:53:35.342Z',
        },
        {
          publisher: 'Mississippi Code Ann. § 75-29-951 (Laws 2020, ch. 383)',
          officialUrl:
            'https://billstatus.ls.state.ms.us/documents/2020/html/HB/0300-0399/HB0326SG.htm',
          fetchedAt: '2026-08-21T19:06:35.756Z',
        },
      ],
      asOf: { date: '2026-08-21T19:06:35.756Z', basis: 'stated' },
    });
    expect(answer.readAt).toBe(NOW);
  });

  it('a node with no stated source date takes the read date as a mirror read', () => {
    const node = nodeFromText(JSON.stringify({ nodeId: 'zz', provenance: [] }), NOW);
    expect(node?.asOf).toEqual({ date: NOW, basis: 'mirror_read' });
    expect(nodeFromText('not json', NOW)).toBeNull();
  });

  it('a tool error of its own is refused, not retried', async () => {
    const refused = {
      jsonrpc: '2.0',
      id: 0,
      result: { content: [{ type: 'text', text: 'zz' }], isError: true },
    };
    const { corpus, clock } = client([asJson(refused)]);
    expect(await corpus.search({ query: 'zz' })).toEqual({
      kind: 'refused',
      code: null,
      reason: 'tool_error',
    });
    expect(clock.sleeps).toEqual([]);
  });
});

describe('parseEventStream and statedInstant', () => {
  it('reads every data event and skips the rest', () => {
    expect(
      parseEventStream(
        ': keep-alive\n\nevent: message\ndata: {"a":1}\n\ndata: {"b":\ndata: 2}\n\ndata: x\n\n',
      ),
    ).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('reads the API stated times as instants', () => {
    expect(statedInstant('2026-06-09 22:53:35.342663+00')).toBe('2026-06-09T22:53:35.342Z');
    expect(statedInstant('2026-06-09T22:53:35Z')).toBe('2026-06-09T22:53:35.000Z');
    expect(statedInstant('2026-06-09 22:53:35-05:00')).toBe('2026-06-10T03:53:35.000Z');
    expect(statedInstant('June 9')).toBeNull();
    expect(statedInstant(null)).toBeNull();
  });
});
