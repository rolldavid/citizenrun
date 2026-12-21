// Corpus Law, a keyed public API that publishes the text of US codes, constitutions and charters
// with each provision's official source (D-1005 item 1, D-981). It is a Model Context
// Protocol server over streamable HTTP: one JSON-RPC message per POST, answered as JSON or as a
// `text/event-stream`. Every request goes through the fetcher (`api` class, the keyed API's pace).
// The key comes from CORPUS_LAW_KEY only, travels only in `Authorization: Bearer`, and is never
// logged. The month's calls stop at CORPUS_LAW_MONTHLY_CAP (corpus-ledger.ts); a rate-limit answer
// waits 60 s once, and a second one stops the run's calls.
import type { Logger } from '@citizenrun/shared';
import { z } from 'zod';
import { CORPUS_LAW_MONTHLY_CAP_DEFAULT } from '../../../env.ts';
import type { PipelineEnv } from '../../../env.ts';
import type { DataBucket } from '../../bucket.ts';
import { systemClock } from '../clock.ts';
import type { Clock } from '../clock.ts';
import type { Fetcher } from '../types.ts';
import { corpusPaused, noteCorpusExhaustion, reserveCorpusLawCall } from './corpus-ledger.ts';
import { readInMemory, resultFields } from './json-export.ts';
import type { InMemoryAnswer } from './json-export.ts';

export const CORPUS_LAW_HOST = 'corpuslaw.us';
export const CORPUS_LAW_MCP_URL = `https://${CORPUS_LAW_HOST}/api/mcp`;
/** The protocol version the client asks for (the server's published card names it). */
export const CORPUS_LAW_PROTOCOL_VERSION = '2025-06-18';
/** The wait after the first rate-limit answer of a run. */
export const CORPUS_LAW_RATE_WAIT_MS = 60_000;
/** The largest answer read. */
export const CORPUS_LAW_MAX_BYTES = 5_000_000;
/** The API's refusal codes, in `_meta["us.corpuslaw/refusal"].code` (or a JSON-RPC error code). */
export const CORPUS_LAW_QUOTA_EXHAUSTED = -32002;
export const CORPUS_LAW_RATE_LIMITED = -32003;
const REFUSAL_META = 'us.corpuslaw/refusal';

export type CorpusLawTool = 'law.list_coverage' | 'law.search' | 'law.get_node';

export type CorpusLawDeps = {
  readonly fetcher: Pick<Fetcher, 'stream'>;
  readonly bucket: DataBucket;
  readonly env: Pick<PipelineEnv, 'CORPUS_LAW_KEY' | 'CORPUS_LAW_MONTHLY_CAP'>;
  readonly log: Logger;
  readonly clock?: Clock;
};

/** Why a call gave no answer. */
export type CorpusLawFailure =
  /** CORPUS_LAW_KEY is unset (OI-corpus-key-ci): no request is made. */
  | { readonly kind: 'no_key' }
  /** The month's ledger reached the cap: no request is made. */
  | { readonly kind: 'cap'; readonly calls: number; readonly cap: number }
  /** The run's calls are stopped: a second rate-limit answer, or the API's quota is spent. */
  | { readonly kind: 'stopped'; readonly reason: 'rate_limited' | 'quota_exhausted' }
  /** The tool answered with an error of its own. */
  | { readonly kind: 'refused'; readonly code: number | null; readonly reason: string }
  /** The fetcher's result when the request was not answered with a 2xx. */
  | { readonly kind: 'failed'; readonly result: Exclude<InMemoryAnswer, { kind: 'read' }> }
  /** An answer that is not the protocol's or the tool's shape. */
  | { readonly kind: 'invalid' };

export type CorpusLawAnswer<T> =
  { readonly kind: 'ok'; readonly value: T; readonly readAt: string } | CorpusLawFailure;

/** A tool's text, and its JSON when the text is JSON. */
export type CorpusLawText = { readonly text: string; readonly json: unknown };

/** One official source of a node, as Corpus Law states it. */
export type CorpusLawSource = {
  readonly publisher: string | null;
  readonly officialUrl: string | null;
  /** When Corpus Law last read the source, as an instant; null when not stated. */
  readonly fetchedAt: string | null;
};

/** One provision, with its provenance (D-1005): its official sources and its as-of date. */
export type CorpusLawNode = {
  readonly nodeId: string;
  readonly nodeType: string | null;
  readonly citation: string | null;
  readonly heading: string | null;
  readonly bodyText: string | null;
  readonly status: string | null;
  readonly effectiveDate: string | null;
  readonly jurisdiction: {
    readonly id: string;
    readonly name: string;
    readonly level: string;
  } | null;
  readonly codeBody: {
    readonly id: string;
    readonly name: string;
    readonly abbreviation: string | null;
  } | null;
  readonly breadcrumb: readonly string[];
  readonly provenance: readonly CorpusLawSource[];
  /**
   * `stated`: the latest time Corpus Law states it read the node's sources. `mirror_read`: none is
   * stated, so the read time is used and the proof marks a mirror read (D-1005).
   */
  readonly asOf: { readonly date: string; readonly basis: 'stated' | 'mirror_read' };
};

export interface CorpusLawClient {
  listCoverage(): Promise<CorpusLawAnswer<CorpusLawText>>;
  search(args: {
    readonly query: string;
    readonly jurisdiction?: string;
    readonly limit?: number;
  }): Promise<CorpusLawAnswer<CorpusLawText>>;
  getNode(id: string): Promise<CorpusLawAnswer<CorpusLawNode>>;
}

/** The JSON-RPC messages of an event-stream answer, one per event with data. */
export function parseEventStream(text: string): unknown[] {
  const messages: unknown[] = [];
  for (const block of text.split(/\r?\n\r?\n/u)) {
    const data = block
      .split(/\r?\n/u)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).replace(/^ /u, ''));
    if (data.length === 0) {
      continue;
    }
    try {
      messages.push(JSON.parse(data.join('\n')) as unknown);
    } catch {
      // An event that is not JSON is not a protocol message.
    }
  }
  return messages;
}

const RpcErrorSchema = z.object({ code: z.number(), message: z.string().optional() });
const RpcMessageSchema = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.number(), z.string(), z.null()]).optional(),
  result: z.record(z.string(), z.unknown()).optional(),
  error: RpcErrorSchema.optional(),
});
type RpcMessage = z.infer<typeof RpcMessageSchema>;

const RefusalSchema = z.object({
  code: z.number().optional(),
  reason: z.string().optional(),
});

const ToolResultSchema = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })).optional(),
  structuredContent: z.looseObject({ text: z.string().optional() }).optional(),
  isError: z.boolean().optional(),
  _meta: z.record(z.string(), z.unknown()).optional(),
});

/** The answer's message with `id`, from a JSON body or an event stream; null when none. */
export function answerMessage(
  bytes: Uint8Array,
  contentType: string | null,
  id: number,
): RpcMessage | null {
  const text = Buffer.from(bytes).toString('utf8');
  let candidates: unknown[];
  if ((contentType ?? '').toLowerCase().startsWith('text/event-stream')) {
    candidates = parseEventStream(text);
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      return null;
    }
    candidates = Array.isArray(parsed) ? parsed : [parsed];
  }
  for (const candidate of candidates) {
    const message = RpcMessageSchema.safeParse(candidate);
    if (
      message.success &&
      message.data.id === id &&
      (message.data.result !== undefined || message.data.error !== undefined)
    ) {
      return message.data;
    }
  }
  return null;
}

const STATED_AT =
  /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}(?::?\d{2})?)?$/u;

/** A stated time such as `2026-06-09 22:53:35.342663+00` as an ISO instant, or null. */
export function statedInstant(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const match = STATED_AT.exec(value.trim());
  if (match === null) {
    return null;
  }
  const [, date, time, fraction, zone] = match;
  const ms = (fraction ?? '').padEnd(3, '0').slice(0, 3);
  let offset = zone ?? 'Z';
  if (offset !== 'Z') {
    const digits = offset.slice(1).replace(':', '');
    offset = `${offset[0] ?? '+'}${digits.slice(0, 2)}:${digits.slice(2, 4).padEnd(2, '0')}`;
  }
  const parsed = new Date(`${date ?? ''}T${time ?? ''}.${ms}${offset}`);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function httpUrl(value: string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

const NodeSchema = z.object({
  nodeId: z.string().min(1),
  nodeType: z.string().nullish(),
  citation: z.string().nullish(),
  heading: z.string().nullish(),
  bodyText: z.string().nullish(),
  status: z.string().nullish(),
  effectiveDate: z.string().nullish(),
  jurisdiction: z.object({ id: z.string(), name: z.string(), level: z.string() }).nullish(),
  codeBody: z
    .object({ id: z.string(), name: z.string(), abbreviation: z.string().nullish() })
    .nullish(),
  breadcrumb: z.array(z.string()).nullish(),
  provenance: z
    .array(
      z.object({
        source: z.string().nullish(),
        sourceUrl: z.string().nullish(),
        fetchedAt: z.string().nullish(),
      }),
    )
    .nullish(),
});

/** A `law.get_node` text as a node with its provenance, or null when it is not a node. */
export function nodeFromText(text: string, readAt: string): CorpusLawNode | null {
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    return null;
  }
  const parsed = NodeSchema.safeParse(json);
  if (!parsed.success) {
    return null;
  }
  const node = parsed.data;
  const provenance: CorpusLawSource[] = (node.provenance ?? []).map((source) => ({
    publisher: source.source ?? null,
    officialUrl: httpUrl(source.sourceUrl),
    fetchedAt: statedInstant(source.fetchedAt),
  }));
  const stated = provenance
    .map((source) => source.fetchedAt)
    .filter((at): at is string => at !== null)
    .sort();
  const latest = stated.at(-1);
  return {
    nodeId: node.nodeId,
    nodeType: node.nodeType ?? null,
    citation: node.citation ?? null,
    heading: node.heading ?? null,
    bodyText: node.bodyText ?? null,
    status: node.status ?? null,
    effectiveDate: node.effectiveDate ?? null,
    jurisdiction: node.jurisdiction ?? null,
    codeBody:
      node.codeBody === null || node.codeBody === undefined
        ? null
        : {
            id: node.codeBody.id,
            name: node.codeBody.name,
            abbreviation: node.codeBody.abbreviation ?? null,
          },
    breadcrumb: node.breadcrumb ?? [],
    provenance,
    asOf:
      latest === undefined
        ? { date: readAt, basis: 'mirror_read' }
        : { date: latest, basis: 'stated' },
  };
}

type Exchange =
  | { readonly kind: 'ok'; readonly result: Record<string, unknown> }
  | { readonly kind: 'rate_limited' }
  | { readonly kind: 'quota_exhausted' }
  | Extract<CorpusLawFailure, { kind: 'refused' | 'failed' | 'invalid' }>;

/** What a JSON-RPC answer came to: the result, a refusal, or a failure. */
function exchangeOf(answer: InMemoryAnswer, id: number): Exchange {
  if (answer.kind !== 'read') {
    return 'status' in answer && answer.status === 429
      ? { kind: 'rate_limited' }
      : { kind: 'failed', result: answer };
  }
  const message = answerMessage(answer.bytes, answer.contentType, id);
  if (message === null) {
    return { kind: 'invalid' };
  }
  if (message.error !== undefined) {
    return refusalOf(message.error.code, 'rpc_error');
  }
  const result = message.result ?? {};
  const tool = ToolResultSchema.safeParse(result);
  if (tool.success && tool.data.isError === true) {
    const refusal = RefusalSchema.safeParse(tool.data._meta?.[REFUSAL_META]);
    const code = refusal.success ? (refusal.data.code ?? null) : null;
    const reason = refusal.success ? (refusal.data.reason ?? 'tool_error') : 'tool_error';
    if (reason === 'rate_limited') {
      return { kind: 'rate_limited' };
    }
    if (reason === 'quota_exhausted') {
      return { kind: 'quota_exhausted' };
    }
    return refusalOf(code, reason);
  }
  return { kind: 'ok', result };
}

function refusalOf(code: number | null, reason: string): Exchange {
  if (code === CORPUS_LAW_RATE_LIMITED) {
    return { kind: 'rate_limited' };
  }
  if (code === CORPUS_LAW_QUOTA_EXHAUSTED) {
    return { kind: 'quota_exhausted' };
  }
  return { kind: 'refused', code, reason };
}

/** A tool result's text: its first text content, else its structured text. */
function toolText(result: Record<string, unknown>): string | null {
  const tool = ToolResultSchema.safeParse(result);
  if (!tool.success) {
    return null;
  }
  const content = tool.data.content?.find(
    (item) => item.type === 'text' && item.text !== undefined,
  );
  return content?.text ?? tool.data.structuredContent?.text ?? null;
}

function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * The Corpus Law client of one run. Without CORPUS_LAW_KEY every call is `no_key` and no request
 * is made (OI-corpus-key-ci). Each tool call is counted in the month's ledger before it is sent.
 */
export function createCorpusLawClient(deps: CorpusLawDeps): CorpusLawClient {
  const clock = deps.clock ?? systemClock;
  const cap = deps.env.CORPUS_LAW_MONTHLY_CAP ?? CORPUS_LAW_MONTHLY_CAP_DEFAULT;
  let nextId = 1;
  let protocolVersion: string | null = null;
  let waited = false;
  let stopped: 'rate_limited' | 'quota_exhausted' | null = null;
  let noKeyLogged = false;
  let checkedPause = false;

  const post = async (key: string, method: string, params: unknown, id: number) => {
    const headers: Record<string, string> = {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...(protocolVersion === null ? {} : { 'mcp-protocol-version': protocolVersion }),
    };
    const body = new Uint8Array(
      Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params }), 'utf8'),
    );
    return readInMemory(
      deps.fetcher,
      { url: CORPUS_LAW_MCP_URL, class: 'api', method: 'POST', headers, body },
      CORPUS_LAW_MAX_BYTES,
    );
  };

  const stop = (reason: 'rate_limited' | 'quota_exhausted'): CorpusLawFailure => {
    stopped = reason;
    deps.log.warn('corpus_law.stopped', { reason });
    return { kind: 'stopped', reason };
  };

  /** One exchange: initialize when the run has not, then the call. */
  const exchange = async (
    key: string,
    tool: CorpusLawTool,
    args: Record<string, unknown>,
  ): Promise<Exchange> => {
    if (protocolVersion === null) {
      const id = nextId++;
      const init = exchangeOf(
        await post(
          key,
          'initialize',
          {
            protocolVersion: CORPUS_LAW_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: { name: 'pipeline', version: '1' },
          },
          id,
        ),
        id,
      );
      if (init.kind !== 'ok') {
        return init;
      }
      const version = init.result.protocolVersion;
      if (typeof version !== 'string' || version === '') {
        return { kind: 'invalid' };
      }
      protocolVersion = version;
    }
    const id = nextId++;
    return exchangeOf(await post(key, 'tools/call', { name: tool, arguments: args }, id), id);
  };

  const call = async (
    tool: CorpusLawTool,
    args: Record<string, unknown>,
  ): Promise<{ kind: 'ok'; text: string; readAt: string } | CorpusLawFailure> => {
    if (stopped !== null) {
      return { kind: 'stopped', reason: stopped };
    }
    const key = deps.env.CORPUS_LAW_KEY;
    if (key === undefined || key === '') {
      if (!noKeyLogged) {
        noKeyLogged = true;
        deps.log.info('corpus_law.no_key', {});
      }
      return { kind: 'no_key' };
    }
    if (!checkedPause) {
      // The hint is optional. A read failure must still go through the mandatory ledger.
      try {
        if (await corpusPaused(deps.bucket, new Date(clock.now()))) return stop('quota_exhausted');
      } catch {
        deps.log.warn('corpus_law.pause_read_failed', {});
      }
      checkedPause = true;
    }
    for (;;) {
      const reservation = await reserveCorpusLawCall(deps.bucket, {
        at: new Date(clock.now()),
        cap,
      });
      if (!reservation.allowed) {
        deps.log.warn('corpus_law.cap', { calls: reservation.calls, cap });
        return { kind: 'cap', calls: reservation.calls, cap };
      }
      const started = clock.now();
      const outcome = await exchange(key, tool, args);
      deps.log.info('corpus_law.call', {
        tool,
        result: outcome.kind,
        status: outcome.kind === 'failed' ? resultFields(outcome.result).status : null,
        calls: reservation.calls,
        durationMs: clock.now() - started,
      });
      switch (outcome.kind) {
        case 'ok': {
          const text = toolText(outcome.result);
          return text === null
            ? { kind: 'invalid' }
            : { kind: 'ok', text, readAt: new Date(clock.now()).toISOString() };
        }
        case 'rate_limited':
          if (waited) {
            return stop('rate_limited');
          }
          waited = true;
          deps.log.warn('corpus_law.rate_limited', { waitMs: CORPUS_LAW_RATE_WAIT_MS });
          await clock.sleep(CORPUS_LAW_RATE_WAIT_MS);
          continue;
        case 'quota_exhausted':
          // Do not let an optional planning hint turn a provider refusal into a failed state.
          try {
            await noteCorpusExhaustion(deps.bucket, new Date(started));
          } catch {
            deps.log.warn('corpus_law.pause_write_failed', {});
          }
          return stop('quota_exhausted');
        case 'refused':
        case 'failed':
        case 'invalid':
          return outcome;
      }
    }
  };

  const textAnswer = async (
    tool: CorpusLawTool,
    args: Record<string, unknown>,
  ): Promise<CorpusLawAnswer<CorpusLawText>> => {
    const answer = await call(tool, args);
    return answer.kind === 'ok'
      ? {
          kind: 'ok',
          value: { text: answer.text, json: jsonOrNull(answer.text) },
          readAt: answer.readAt,
        }
      : answer;
  };

  return {
    listCoverage: () => textAnswer('law.list_coverage', {}),
    search: (args) =>
      textAnswer('law.search', {
        query: args.query,
        ...(args.jurisdiction === undefined ? {} : { jurisdiction: args.jurisdiction }),
        ...(args.limit === undefined ? {} : { limit: args.limit }),
      }),
    getNode: async (id) => {
      const answer = await call('law.get_node', { id });
      if (answer.kind !== 'ok') {
        return answer;
      }
      const node = nodeFromText(answer.text, answer.readAt);
      return node === null
        ? { kind: 'invalid' }
        : { kind: 'ok', value: node, readAt: answer.readAt };
    },
  };
}
