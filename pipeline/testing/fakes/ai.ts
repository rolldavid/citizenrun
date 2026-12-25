/**
 * The pipeline's stand-in for the AI client. It implements `AiClient` exactly, applies the same
 * request building (so the token guard holds), records every request, and throws
 * UnexpectedOutboundCall for any call it was not scripted for.
 */
import {
  AI_MODEL,
  ProviderError,
  minutesCustomId,
  ownWordsCustomId,
  tagOnlyCustomId,
  toMessageParams,
  UsageLimitError,
  type AiBatchInfo,
  type AiBatchItem,
  type AiBatchResult,
  type AiClient,
  type AiOutcome,
  type AiRequest,
  type AiUsage,
  type MinutesOutput,
  type MinutesPass,
} from '@citizenrun/ai';

export class UnexpectedOutboundCall extends Error {
  constructor(what: string) {
    super(`Unexpected AI call: ${what}`);
    this.name = 'UnexpectedOutboundCall';
  }
}

export type FakeScript =
  | {
      readonly kind: 'findings';
      readonly findings: readonly { field: string; value: string; quote: string }[];
      readonly usage?: Partial<AiUsage>;
    }
  | {
      readonly kind: 'lines';
      readonly lines: readonly { readonly line: string; readonly citedText: string | null }[];
      readonly usage?: Partial<AiUsage>;
    }
  | { readonly kind: 'json'; readonly value: unknown; readonly usage?: Partial<AiUsage> }
  | {
      readonly kind: 'quotes';
      readonly quotes: readonly { readonly issue: string; readonly quote: string }[];
      readonly usage?: Partial<AiUsage>;
    }
  | {
      readonly kind: 'tags';
      readonly tags: readonly { readonly issue: string; readonly quote: string }[];
      readonly usage?: Partial<AiUsage>;
    }
  | {
      /** A minutes pass's answer, sent as the JSON text the structured output returns. */
      readonly kind: 'minutes';
      readonly output: MinutesOutput;
      readonly usage?: Partial<AiUsage>;
    }
  | { readonly kind: 'refusal'; readonly usage?: Partial<AiUsage> }
  | { readonly kind: 'max_tokens'; readonly usage?: Partial<AiUsage> }
  | { readonly kind: 'schema_error'; readonly usage?: Partial<AiUsage> }
  | { readonly kind: 'other_stop'; readonly stopReason: string }
  | { readonly kind: 'errored' }
  | { readonly kind: 'expired' }
  | { readonly kind: 'canceled' };

export type FakeCreateFailure =
  'workspace_limit' | 'organization_limit' | 'tier_limit' | 'server_error' | 'timeout';

/** The call kind a key names: the label kinds by their custom_id prefix (PC12B-53), else a page. */
export type FakeRequestKind =
  | 'label_a'
  | 'label_b'
  | 'issue_screen'
  | 'own_words'
  | 'tag_only'
  | 'minutes_a'
  | 'minutes_b'
  | 'page';

export function requestKindOf(key: string): FakeRequestKind {
  if (/^L[0-9a-f]{40}A$/.test(key)) return 'label_a';
  if (/^L[0-9a-f]{40}B$/.test(key)) return 'label_b';
  if (/^S[0-9a-f]{40}$/.test(key)) return 'issue_screen';
  if (/^W[0-9a-f]{40}$/.test(key)) return 'own_words';
  if (/^T[0-9a-f]{40}$/.test(key)) return 'tag_only';
  if (/^M[0-9a-f]{40}A$/.test(key)) return 'minutes_a';
  if (/^M[0-9a-f]{40}B$/.test(key)) return 'minutes_b';
  return 'page';
}

export type FakeRequestRecord = {
  readonly via: 'message' | 'batch' | 'count';
  readonly key: string;
  readonly kind: FakeRequestKind;
  readonly request: AiRequest;
  /** toMessageParams(AI_MODEL, request) */
  readonly params: unknown;
};

type FakeBatch = {
  readonly batchId: string;
  readonly createdAt: string;
  readonly items: readonly { readonly customId: string; readonly request: AiRequest }[];
  status: 'in_progress' | 'ended';
  endedAt: string | null;
};

const CUSTOM_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const DEFAULT_OUTPUT_TOKENS = 400;

function failure(kind: FakeCreateFailure): Error {
  switch (kind) {
    case 'workspace_limit':
      return new UsageLimitError('workspace');
    case 'organization_limit':
      return new UsageLimitError('organization');
    case 'tier_limit':
      return new UsageLimitError('tier');
    case 'server_error':
      return new ProviderError(500, true, 'api_error');
    case 'timeout':
      return new ProviderError(null, true, null);
  }
}

function usageFor(request: AiRequest, override: Partial<AiUsage> | undefined): AiUsage {
  return {
    inputTokens: request.estimatedPromptTokens,
    outputTokens: DEFAULT_OUTPUT_TOKENS,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
    cacheReadTokens: 0,
    ...override,
  };
}

/** The outcome a script stands for, or null for the batch-only states. */
function outcomeOf(script: FakeScript, request: AiRequest): AiOutcome | null {
  switch (script.kind) {
    case 'findings':
      return {
        kind: 'end_turn',
        blocks: [{ text: JSON.stringify({ findings: script.findings }), citedTexts: [] }],
        usage: usageFor(request, script.usage),
      };
    case 'lines':
      return {
        kind: 'end_turn',
        // The provider starts each later block with the line break, as its citation blocks do.
        blocks: script.lines.map((line, index) => ({
          text: index === 0 ? line.line : `\n${line.line}`,
          citedTexts: line.citedText === null ? [] : [line.citedText],
        })),
        usage: usageFor(request, script.usage),
      };
    case 'json':
      return {
        kind: 'end_turn',
        blocks: [{ text: JSON.stringify(script.value), citedTexts: [] }],
        usage: usageFor(request, script.usage),
      };
    case 'quotes':
      return {
        kind: 'end_turn',
        blocks: [{ text: JSON.stringify({ quotes: script.quotes }), citedTexts: [] }],
        usage: usageFor(request, script.usage),
      };
    case 'tags':
      return {
        kind: 'end_turn',
        blocks: [{ text: JSON.stringify({ tags: script.tags }), citedTexts: [] }],
        usage: usageFor(request, script.usage),
      };
    case 'minutes':
      return {
        kind: 'end_turn',
        blocks: [{ text: JSON.stringify(script.output), citedTexts: [] }],
        usage: usageFor(request, script.usage),
      };
    case 'refusal':
      return { kind: 'refusal', usage: usageFor(request, script.usage) };
    case 'max_tokens':
      return { kind: 'max_tokens', usage: usageFor(request, script.usage) };
    case 'schema_error':
      return {
        kind: 'end_turn',
        blocks: [{ text: '{"findings":"not a list"}', citedTexts: [] }],
        usage: usageFor(request, script.usage),
      };
    case 'other_stop':
      return {
        kind: 'other_stop',
        stopReason: script.stopReason,
        usage: usageFor(request, undefined),
      };
    case 'errored':
    case 'expired':
    case 'canceled':
      return null;
  }
}

export class FakeAi implements AiClient {
  readonly #now: () => Date;
  readonly #scripts = new Map<string, FakeScript>();
  readonly #counts = new Map<string, number>();
  readonly #requests: FakeRequestRecord[] = [];
  readonly #batches: FakeBatch[] = [];
  #nextFailure: FakeCreateFailure | null = null;

  constructor(opts?: { readonly now?: () => Date }) {
    this.#now = opts?.now ?? (() => new Date());
  }

  /** Scripts the answer for a batch custom_id or a createMessage key; a later script replaces it. */
  script(key: string, outcome: FakeScript): void {
    this.#scripts.set(key, outcome);
  }

  /** Scripts the own-words answer for the page text with this SHA-256 (its `W` custom_id). */
  scriptOwnWords(textSha256: string, outcome: FakeScript): void {
    this.script(ownWordsCustomId(textSha256), outcome);
  }

  /** Scripts the tag answer for the tag document with this SHA-256 (its `T` custom_id). */
  scriptTagOnly(textSha256: string, outcome: FakeScript): void {
    this.script(tagOnlyCustomId(textSha256), outcome);
  }

  /**
   * Scripts a minutes pass for the text with this SHA-256 (its `M` custom_id with A or B): an
   * answer, or any stop reason or batch state of FakeScript.
   */
  scriptMinutes(textSha256: string, pass: MinutesPass, outcome: FakeScript): void {
    this.script(minutesCustomId(textSha256, pass), outcome);
  }

  /** Scripts the answer of a countTokens call with this key; an unscripted count answers the estimate. */
  scriptCount(key: string, inputTokens: number): void {
    this.#counts.set(key, inputTokens);
  }

  /** in_progress → ended; the batch's results become readable. */
  endBatch(batchId: string): void {
    const batch = this.#batch(batchId);
    if (batch.status !== 'ended') {
      batch.status = 'ended';
      batch.endedAt = this.#now().toISOString();
    }
  }

  endAllBatches(): void {
    for (const batch of this.#batches) this.endBatch(batch.batchId);
  }

  /** The next createBatch or createMessage throws this error. */
  failNextCreate(error: FakeCreateFailure): void {
    this.#nextFailure = error;
  }

  get requests(): readonly FakeRequestRecord[] {
    return this.#requests;
  }

  get batches(): readonly { readonly batchId: string; readonly customIds: readonly string[] }[] {
    return this.#batches.map((b) => ({
      batchId: b.batchId,
      customIds: b.items.map((i) => i.customId),
    }));
  }

  createMessage(request: AiRequest, opts: { readonly key: string }): Promise<AiOutcome> {
    return Promise.resolve().then(() => {
      const params = toMessageParams(request.model ?? AI_MODEL, request);
      this.#throwPendingFailure();
      const script = this.#scripts.get(opts.key);
      if (script === undefined) throw new UnexpectedOutboundCall(`message ${opts.key}`);
      this.#requests.push({
        via: 'message',
        key: opts.key,
        kind: requestKindOf(opts.key),
        request,
        params,
      });
      const outcome = outcomeOf(script, request);
      if (outcome === null) {
        // A batch-only state answers a synchronous call as a failed request.
        throw new ProviderError(500, true, 'api_error');
      }
      return outcome;
    });
  }

  /** Counting spends nothing, so an unscripted count is allowed: it answers the request's estimate. */
  countTokens(
    request: AiRequest,
    opts: { readonly key: string },
  ): Promise<{ readonly inputTokens: number }> {
    return Promise.resolve().then(() => {
      const params = toMessageParams(request.model ?? AI_MODEL, request);
      this.#throwPendingFailure();
      this.#requests.push({
        via: 'count',
        key: opts.key,
        kind: requestKindOf(opts.key),
        request,
        params,
      });
      return { inputTokens: this.#counts.get(opts.key) ?? request.estimatedPromptTokens };
    });
  }

  createBatch(items: readonly AiBatchItem[]): Promise<{ readonly batchId: string }> {
    return Promise.resolve().then(() => {
      const seen = new Set<string>();
      for (const item of items) {
        if (!CUSTOM_ID.test(item.customId) || seen.has(item.customId)) {
          throw new RangeError('A batch custom id must match ^[a-zA-Z0-9_-]{1,64}$ and be unique');
        }
        seen.add(item.customId);
      }
      const params = items.map((item) =>
        toMessageParams(item.model ?? item.request.model ?? AI_MODEL, item.request),
      );
      this.#throwPendingFailure();
      for (const item of items) {
        if (!this.#scripts.has(item.customId)) {
          throw new UnexpectedOutboundCall(`batch item ${item.customId}`);
        }
      }
      items.forEach((item, index) => {
        this.#requests.push({
          via: 'batch',
          key: item.customId,
          kind: requestKindOf(item.customId),
          request: item.request,
          params: params[index],
        });
      });
      const batchId = `msgbatch_fake_${String(this.#batches.length + 1)}`;
      this.#batches.push({
        batchId,
        createdAt: this.#now().toISOString(),
        items: items.map((item) => ({ customId: item.customId, request: item.request })),
        status: 'in_progress',
        endedAt: null,
      });
      return { batchId };
    });
  }

  retrieveBatch(batchId: string): Promise<AiBatchInfo> {
    return Promise.resolve().then(() => this.#info(this.#batch(batchId)));
  }

  async *batchResults(batchId: string): AsyncIterable<AiBatchResult> {
    const batch = this.#batch(batchId);
    if (batch.status !== 'ended') {
      // The provider has no results file before a batch ends.
      throw new ProviderError(null, false, null);
    }
    for (const item of batch.items) {
      await Promise.resolve();
      const script = this.#scripts.get(item.customId);
      if (script === undefined) throw new UnexpectedOutboundCall(`batch item ${item.customId}`);
      if (script.kind === 'errored') {
        yield { customId: item.customId, type: 'errored', errorType: 'api_error' };
      } else if (script.kind === 'expired' || script.kind === 'canceled') {
        yield { customId: item.customId, type: script.kind };
      } else {
        const outcome = outcomeOf(script, item.request);
        if (outcome === null) throw new UnexpectedOutboundCall(`batch item ${item.customId}`);
        yield { customId: item.customId, type: 'succeeded', outcome };
      }
    }
  }

  listBatches(opts: { readonly limit: number }): Promise<readonly AiBatchInfo[]> {
    return Promise.resolve(
      [...this.#batches]
        .reverse()
        .slice(0, opts.limit)
        .map((batch) => this.#info(batch)),
    );
  }

  #throwPendingFailure(): void {
    const pending = this.#nextFailure;
    if (pending !== null) {
      this.#nextFailure = null;
      throw failure(pending);
    }
  }

  #batch(batchId: string): FakeBatch {
    const batch = this.#batches.find((b) => b.batchId === batchId);
    if (batch === undefined) throw new UnexpectedOutboundCall(`batch ${batchId}`);
    return batch;
  }

  #info(batch: FakeBatch): AiBatchInfo {
    return {
      batchId: batch.batchId,
      status: batch.status,
      createdAt: batch.createdAt,
      endedAt: batch.endedAt,
      requestCount: batch.items.length,
    };
  }
}
