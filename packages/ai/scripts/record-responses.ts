/**
 * Rewrites the response fixtures from real calls on the synthetic page (D-563). Run by hand with
 * the pipeline workspace's key once the owner has said yes to the spend; it spends cents and is
 * never run by a test or a workflow. Without the key it sends nothing and exits 2.
 *
 *   ANTHROPIC_API_KEY=<key> pnpm --filter @citizenrun/ai exec tsx scripts/record-responses.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { buildSdkClient, createAnthropicClient } from '../src/client.ts';
import { AI_MODEL } from '../src/config.ts';
import { buildExtractionRequest, buildSecondPassRequest } from '../src/extraction.ts';
import { toMessageParams } from '../src/messages.ts';
import { SYNTHETIC_PAGE } from '../src/__fixtures__/synthetic-page.ts';
import { recorderApiKey } from './env.ts';

const RESPONSES = new URL('../src/__fixtures__/responses/', import.meta.url);
const POLL_MS = 60_000;
const MAX_WAIT_MS = 60 * 60_000;
const KEPT_HEADERS = new Set(['content-type', 'retry-after', 'request-id']);

type Exchange = {
  readonly method: string;
  readonly path: string;
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly text: string;
};

/** The script's output: one line to standard error. */
function say(line: string): void {
  process.stderr.write(`${line}\n`);
}

const apiKey = recorderApiKey();
if (apiKey === null) {
  say('ANTHROPIC_API_KEY is not set (owner input OI-anthropic-workspaces); nothing was sent.');
  process.exit(2);
}

const exchanges: Exchange[] = [];
const recordingFetch: typeof globalThis.fetch = async (input, init) => {
  const response = await globalThis.fetch(input, init);
  const url = new URL(input instanceof Request ? input.url : String(input));
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    if (KEPT_HEADERS.has(name.toLowerCase())) headers[name.toLowerCase()] = value;
  });
  const text = await response.clone().text();
  exchanges.push({
    method: (init?.method ?? 'GET').toUpperCase(),
    path: url.pathname,
    status: response.status,
    headers,
    text,
  });
  return response;
};

const today = new Date().toISOString().slice(0, 10);
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function lastExchange(path: string): Exchange {
  const found = exchanges.findLast((e) => e.path === path);
  if (!found) throw new Error(`No recorded response for ${path}`);
  return found;
}

function writeWrapper(name: string, exchange: Exchange): void {
  const wrapper = {
    origin: 'recorded',
    recorded_on: today,
    request: { method: exchange.method, path: exchange.path },
    status: exchange.status,
    headers: exchange.headers,
    body: JSON.parse(exchange.text) as unknown,
  };
  writeFileSync(new URL(name, RESPONSES), `${JSON.stringify(wrapper, null, 2)}\n`);
}

const client = createAnthropicClient({ apiKey, fetch: recordingFetch });
const sdk = buildSdkClient({ apiKey, fetch: recordingFetch });
const request = buildExtractionRequest(SYNTHETIC_PAGE);

await client.createMessage(request, { key: 'record-findings' });
writeWrapper('message-findings.json', lastExchange('/v1/messages'));
await client.createMessage({ ...request, maxTokens: 16 }, { key: 'record-max-tokens' });
writeWrapper('message-max-tokens.json', lastExchange('/v1/messages'));
await client.createMessage(buildSecondPassRequest(SYNTHETIC_PAGE, ['o1.pay_amount']), {
  key: 'record-citations',
});
writeWrapper('message-citations.json', lastExchange('/v1/messages'));

/** Retrieves the batch every minute until it ends; false when it has not ended after an hour. */
async function waitForEnd(batchId: string): Promise<boolean> {
  const started = Date.now();
  for (;;) {
    const info = await client.retrieveBatch(batchId);
    if (info.status === 'ended') return true;
    if (Date.now() - started >= MAX_WAIT_MS) return false;
    await sleep(POLL_MS);
  }
}

/** The raw JSONL lines of an ended batch's results. */
async function resultLines(batchId: string): Promise<string[]> {
  const seen: unknown[] = [];
  for await (const result of client.batchResults(batchId)) seen.push(result);
  return lastExchange(`/v1/messages/batches/${batchId}/results`)
    .text.split('\n')
    .filter((line) => line.trim() !== '');
}

function lineType(line: string): string {
  return (JSON.parse(line) as { result: { type: string } }).result.type;
}

const { batchId } = await client.createBatch([
  { customId: 'record_a', request },
  { customId: 'record_b', request },
]);
const created = lastExchange('/v1/messages/batches');
if (!(await waitForEnd(batchId))) {
  say(`Batch ${batchId} has not ended after 60 minutes; no batch fixture was written.`);
  process.exit(1);
}
const ended = lastExchange(`/v1/messages/batches/${batchId}`);
const succeeded = (await resultLines(batchId)).find((line) => lineType(line) === 'succeeded');

const toCancel = await sdk.messages.batches.create({
  requests: [{ custom_id: 'record_c', params: toMessageParams(AI_MODEL, request) }],
});
await sdk.messages.batches.cancel(toCancel.id);
if (!(await waitForEnd(toCancel.id))) {
  say(`Batch ${toCancel.id} has not ended after 60 minutes; no batch fixture was written.`);
  process.exit(1);
}
const canceled = (await resultLines(toCancel.id)).find((line) => lineType(line) === 'canceled');

writeWrapper('batch-created.json', created);
writeWrapper('batch-ended.json', ended);

const resultsFile = new URL('batch-results.json', RESPONSES);
const reference = JSON.parse(readFileSync(resultsFile, 'utf8')) as {
  headers: Record<string, string>;
  bodyText: string;
};
const lines = reference.bodyText
  .split('\n')
  .filter((line) => line.trim() !== '')
  .map((line) => {
    const type = lineType(line);
    if (type === 'succeeded' && succeeded !== undefined) return succeeded;
    if (type === 'canceled' && canceled !== undefined) return canceled;
    return line;
  });
const resultsExchange = lastExchange(`/v1/messages/batches/${batchId}/results`);
const results = {
  origin: 'recorded',
  recorded_on: today,
  reference_lines: ['errored', 'expired'],
  request: { method: 'GET', path: resultsExchange.path },
  status: resultsExchange.status,
  headers: resultsExchange.headers,
  bodyText: `${lines.join('\n')}\n`,
};
writeFileSync(resultsFile, `${JSON.stringify(results, null, 2)}\n`);
say('Recorded the message, citation and batch fixtures; read every diff before committing.');
