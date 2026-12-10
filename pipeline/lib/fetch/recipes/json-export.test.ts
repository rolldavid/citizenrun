import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { captureLogger } from '../../../testing/capture-log.ts';
import { FetchRequestError } from '../errors.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../test-fakes.ts';
import type { Scripted } from '../test-fakes.ts';
import type { TransportRequest } from '../transport.ts';
import { JSON_EXPORT_ACCEPT, jsonExport, readInMemory } from './json-export.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const ACCESS_DENIED = readFileSync(join(FIXTURES, 'nh-export-access-denied.html'), 'utf8');
const URL_NH = 'https://cfsapi.sos.nh.gov/api/ExportPublicData/GetExportPublicDownloadData';
const NH_BODY = { type: 'CSV', filingYear: '2024', transactionTypeCode: 'TCON' };
const DATASET_KEY = 'datasets/zz-fixture/2024-tcon.csv';
/** A test body standing for an export's answer; not a real file. */
const TEST_CSV = 'zz fixture column\r\nzz fixture value\r\n';

type Sent = { method: string; headers: Readonly<Record<string, string>>; body: string };

async function setup(answer: Scripted) {
  const sent: Sent[] = [];
  const handler = (req: TransportRequest, url: URL): Scripted => {
    if (url.pathname === '/robots.txt') {
      return robotsAnswer(url);
    }
    sent.push({
      method: req.method,
      headers: req.headers,
      body: Buffer.from(req.body ?? new Uint8Array()).toString('utf8'),
    });
    return answer;
  };
  return { ...(await makeFetcher({ handler })), sent };
}

afterEach(async () => {
  await removeStateDirs();
});

describe('jsonExport', () => {
  it('sends a JSON body with its content type and downloads the answer to its key', async () => {
    const { fetcher, bucket, sent } = await setup({
      status: 200,
      headers: { 'content-type': 'text/csv' },
      body: TEST_CSV,
    });
    const { log, lines } = captureLogger();
    const result = await jsonExport(fetcher, {
      url: URL_NH,
      method: 'POST',
      json: NH_BODY,
      sink: { rawKey: DATASET_KEY },
      maxBytes: 1_000_000,
      log,
    });
    expect(result).toMatchObject({ kind: 'ok', cacheKey: DATASET_KEY });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.method).toBe('POST');
    expect(sent[0]?.headers['content-type']).toBe('application/json');
    expect(sent[0]?.headers.accept).toBe(JSON_EXPORT_ACCEPT);
    expect(JSON.parse(sent[0]?.body ?? '')).toEqual(NH_BODY);
    expect(Buffer.from((await bucket.getBytes(DATASET_KEY)) ?? []).toString('utf8')).toBe(TEST_CSV);
    expect(lines.map((line) => line.parsed)).toEqual([
      expect.objectContaining({
        event: 'recipe.json_export',
        host: 'cfsapi.sos.nh.gov',
        method: 'POST',
        sink: 'download',
        result: 'ok',
        status: 200,
      }),
    ]);
    expect(lines[0]?.raw).not.toContain('ExportPublicData');
    expect(lines[0]?.raw).not.toContain('filingYear');
  });

  it('a challenge is a challenge, and nothing is stored', async () => {
    const { fetcher, bucket } = await setup({
      status: 403,
      headers: { 'content-type': 'text/html' },
      body: ACCESS_DENIED,
    });
    const result = await jsonExport(fetcher, {
      url: URL_NH,
      method: 'POST',
      json: NH_BODY,
      sink: { rawKey: DATASET_KEY },
      maxBytes: 1_000_000,
    });
    expect(result).toMatchObject({ kind: 'challenge', status: 403 });
    expect(await bucket.getBytes(DATASET_KEY)).toBeNull();
  });

  it('a 500 from the public endpoint keeps bodyHead', async () => {
    const { fetcher } = await setup({ status: 500, body: 'zz fixture server error' });
    const result = await jsonExport(fetcher, {
      url: URL_NH,
      method: 'POST',
      json: NH_BODY,
      sink: { rawKey: DATASET_KEY },
      maxBytes: 1_000_000,
    });
    expect(result).toEqual({
      kind: 'error',
      status: 500,
      reason: 'http_status',
      bodyHead: 'zz fixture server error',
    });
  });

  it('a GET sends no body and no content type; a GET with a body is refused', async () => {
    const { fetcher, sent } = await setup({
      status: 200,
      headers: { 'content-type': 'application/json' },
      body: '{"zz":true}',
    });
    const result = await jsonExport(fetcher, {
      url: 'https://api.example.test/menus',
      method: 'GET',
      sink: 'cache',
      maxBytes: 1_000_000,
    });
    expect(result.kind).toBe('ok');
    expect(sent[0]?.method).toBe('GET');
    expect(sent[0]?.headers['content-type']).toBeUndefined();
    await expect(
      jsonExport(fetcher, {
        url: 'https://api.example.test/menus',
        method: 'GET',
        json: {},
        sink: 'cache',
        maxBytes: 1_000_000,
      }),
    ).rejects.toThrow(FetchRequestError);
  });
});

describe('readInMemory', () => {
  it('reads an answer into memory without storing it, and refuses one over the limit', async () => {
    const { fetcher, bucket } = await setup({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      body: 'x'.repeat(100),
    });
    const read = await readInMemory(
      fetcher,
      { url: 'https://api.example.test/a', class: 'api' },
      1000,
    );
    expect(read).toMatchObject({ kind: 'read', status: 200, contentType: 'text/plain' });
    expect(read.kind === 'read' ? read.bytes.byteLength : 0).toBe(100);
    const over = await readInMemory(
      fetcher,
      { url: 'https://api.example.test/b', class: 'api' },
      10,
    );
    expect(over).toMatchObject({ kind: 'error', reason: 'too_large' });
    const keys: string[] = [];
    for await (const object of bucket.list('')) {
      keys.push(object.key);
    }
    expect(keys.filter((key) => key.startsWith('cache/raw/'))).toEqual([]);
  });
});
