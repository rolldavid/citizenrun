/**
 * The AI client: the only code that sends a request to the provider (D-282). Requests carry only
 * their own system block and content, never an identity or metadata (D-076).
 */
import Anthropic from '@anthropic-ai/sdk';
import { AI_MODEL } from './config.ts';
import { classifyProviderError, ProviderError } from './errors.ts';
import { toCountTokensParams, toMessageParams, toOutcome } from './messages.ts';
import type { AiOutcome, AiRequest } from './types.ts';

export type AiBatchItem = {
  readonly customId: string;
  readonly request: AiRequest;
  /** Optional model override for this item; falls back to request.model then AI_MODEL. */
  readonly model?: string;
};
export type AiBatchInfo = {
  readonly batchId: string;
  readonly status: 'in_progress' | 'canceling' | 'ended';
  readonly createdAt: string;
  readonly endedAt: string | null;
  readonly requestCount: number;
};
export type AiBatchResult =
  | { readonly customId: string; readonly type: 'succeeded'; readonly outcome: AiOutcome }
  | { readonly customId: string; readonly type: 'errored'; readonly errorType: string }
  | { readonly customId: string; readonly type: 'canceled' }
  | { readonly customId: string; readonly type: 'expired' };

export interface AiClient {
  /** One synchronous call at standard prices; the key names the call for fakes and is never sent. */
  createMessage(request: AiRequest, opts: { readonly key: string }): Promise<AiOutcome>;
  createBatch(items: readonly AiBatchItem[]): Promise<{ readonly batchId: string }>;
  retrieveBatch(batchId: string): Promise<AiBatchInfo>;
  batchResults(batchId: string): AsyncIterable<AiBatchResult>;
  listBatches(opts: { readonly limit: number }): Promise<readonly AiBatchInfo[]>;
  /**
   * The provider's free count of a request's input tokens; reserves nothing and writes no ledger
   * entry. The key names the call for fakes and is never sent.
   */
  countTokens(
    request: AiRequest,
    opts: { readonly key: string },
  ): Promise<{ readonly inputTokens: number }>;
}

export type AnthropicClientOptions = {
  readonly apiKey: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  /**
   * When false, `createMessage` and `createBatch` make a single attempt without retrying
   * retryable errors (timeouts, 429, 5xx) so a lost send is never blindly sent twice.
   * Read-only calls (`retrieveBatch`, `batchResults`, `listBatches`, `countTokens`) still retry.
   * Defaults to true to preserve single-client behavior.
   */
  readonly retryCreates?: boolean;
};

/** The provider's one host (CTL-37); set here so no environment variable can move it. */
const PROVIDER_BASE_URL = 'https://api.anthropic.com';
/** Every outbound call has a timeout (CTL-37); a 200 MB batch body needs the longer limit. */
const REQUEST_TIMEOUT_MS = 120_000;
/** Waits before the second and third attempt of a retryable call. */
const RETRY_DELAYS_MS = [2_000, 4_000] as const;
const CUSTOM_ID = /^[a-zA-Z0-9_-]{1,64}$/;

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Builds the SDK client with the package's fixed settings; exported for the fixture recorder. */
export function buildSdkClient(opts: {
  readonly apiKey: string;
  readonly fetch?: typeof globalThis.fetch | undefined;
}): Anthropic {
  return new Anthropic({
    apiKey: opts.apiKey,
    authToken: null,
    baseURL: PROVIDER_BASE_URL,
    maxRetries: 0,
    timeout: REQUEST_TIMEOUT_MS,
    logLevel: 'off',
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
}

function batchInfo(batch: Anthropic.Messages.Batches.MessageBatch): AiBatchInfo {
  const counts = batch.request_counts;
  return {
    batchId: batch.id,
    status: batch.processing_status,
    createdAt: batch.created_at,
    endedAt: batch.ended_at,
    requestCount:
      counts.processing + counts.succeeded + counts.errored + counts.canceled + counts.expired,
  };
}

function batchResult(
  line: Anthropic.Messages.Batches.MessageBatchIndividualResponse,
): AiBatchResult {
  const customId = line.custom_id;
  const result = line.result;
  switch (result.type) {
    case 'succeeded':
      return { customId, type: 'succeeded', outcome: toOutcome(result.message) };
    case 'errored': {
      const inner = (result.error as { readonly error?: { readonly type?: unknown } }).error;
      const errorType = typeof inner?.type === 'string' ? inner.type : 'unknown';
      return { customId, type: 'errored', errorType };
    }
    case 'canceled':
      return { customId, type: 'canceled' };
    case 'expired':
      return { customId, type: 'expired' };
  }
}

function assertBatchItems(items: readonly AiBatchItem[]): void {
  const seen = new Set<string>();
  for (const item of items) {
    if (!CUSTOM_ID.test(item.customId)) {
      throw new RangeError('A batch custom id must match ^[a-zA-Z0-9_-]{1,64}$');
    }
    if (seen.has(item.customId)) {
      throw new RangeError('A batch custom id must be unique in the batch');
    }
    seen.add(item.customId);
  }
}

export function createAnthropicClient(opts: AnthropicClientOptions): AiClient {
  const sdk = buildSdkClient({ apiKey: opts.apiKey, fetch: opts.fetch });
  const sleep = opts.sleep ?? realSleep;
  const retryCreates = opts.retryCreates !== false;

  // Retries a retryable provider error twice; a usage limit is a normal state and is thrown at
  // once (D-283); anything else is thrown after classification.
  async function call<T>(send: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await send();
      } catch (err) {
        const classified = classifyProviderError(err);
        const delay = RETRY_DELAYS_MS[attempt];
        if (classified instanceof ProviderError && classified.retryable && delay !== undefined) {
          await sleep(delay);
          continue;
        }
        throw classified;
      }
    }
  }

  /** One attempt only: never blindly retries a write whose outcome is unknown. */
  async function singleCall<T>(send: () => Promise<T>): Promise<T> {
    try {
      return await send();
    } catch (err) {
      throw classifyProviderError(err);
    }
  }

  const sendCreate = retryCreates ? call : singleCall;

  return {
    async createMessage(request) {
      const params = toMessageParams(request.model ?? AI_MODEL, request);
      const message = await sendCreate(() => sdk.messages.create(params));
      return toOutcome(message);
    },

    async createBatch(items) {
      assertBatchItems(items);
      const requests = items.map((item) => ({
        custom_id: item.customId,
        params: toMessageParams(item.model ?? item.request.model ?? AI_MODEL, item.request),
      }));
      const batch = await sendCreate(() => sdk.messages.batches.create({ requests }));
      return { batchId: batch.id };
    },

    async retrieveBatch(batchId) {
      return batchInfo(await call(() => sdk.messages.batches.retrieve(batchId)));
    },

    async *batchResults(batchId) {
      const decoder = await call(() => sdk.messages.batches.results(batchId));
      try {
        for await (const line of decoder) {
          yield batchResult(line);
        }
      } catch (err) {
        throw classifyProviderError(err);
      }
    },

    async listBatches({ limit }) {
      const page = await call(async () => await sdk.messages.batches.list({ limit }));
      return page.data.map(batchInfo);
    },

    async countTokens(request) {
      const params = toCountTokensParams(request.model ?? AI_MODEL, request);
      const counted = await call(() => sdk.messages.countTokens(params));
      return { inputTokens: counted.input_tokens };
    },
  };
}

/** Null when the key is null or empty: no client, no request. */
export function createAiClient(
  apiKey: string | null,
  opts?: Omit<AnthropicClientOptions, 'apiKey'>,
): AiClient | null {
  if (apiKey === null || apiKey === '') {
    return null;
  }
  return createAnthropicClient({ ...opts, apiKey });
}
