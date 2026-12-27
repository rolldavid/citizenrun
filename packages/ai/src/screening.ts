/**
 * Screening of public captions, comments and bios, and the second look at a mid-band photo
 * (D-288). A request carries only the fixed prompt and the content: no handle, user id, email or
 * other identifying field (D-076). Nothing here logs; the caller logs statuses only, and no
 * provider message, header or body reaches the caller beyond the failure code.
 */
import Anthropic, { APIConnectionTimeoutError, APIUserAbortError } from '@anthropic-ai/sdk';
import { ModeratedTextKindSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { costMicroUsd, reservationMicroUsd, type AiUsage } from '../pricing.ts';
import { AI_EFFORT, AI_MODEL, CACHE_CONTROL } from './config.ts';
import { classifyProviderError, isAuthFailure, UsageLimitError } from './errors.ts';
import type { AiKeySlot } from './ledger.ts';
import { parseJsonOutput, toOutcome } from './messages.ts';
import { restReasonFromScope } from './pool.ts';
import type { KeyRestReason } from './pool.ts';
import {
  buildTextUserTurn,
  MODERATION_SYSTEM_PROMPT,
  PHOTO_USER_TEXT,
} from './prompts/moderation.ts';
import { assertWithinLimit, estimateTokens, PromptTooLargeError } from './tokens.ts';

export const MODERATION_MAX_TOKENS = 1024; // D-282
export const SCREEN_TIMEOUT_MS = 10_000; // D-288, CTL-37
/** At most one retry inside the call. */
export const SCREEN_MAX_RETRIES = 1; // D-288
export const SCREEN_RETRY_DELAY_MS = 1_000; // D-288
/** How long a key that was refused is not asked again, in this process (D-1155). */
export const SCREEN_KEY_REST_MS = 3_600_000;
/** The verdict's reason is cut to this many code points. */
export const SCREEN_REASON_MAX = 200; // D-288
/** The long edge of the second look's copy, in pixels. */
export const SCREEN_PHOTO_MAX_EDGE = 768; // D-288
/** The provider's vision rule: ceil(w / 28) x ceil(h / 28) visual tokens. */
export const SCREEN_IMAGE_PATCH = 28; // D-282
/** caption, comment and bio; never a message kind (D-288). */
export const SCREEN_KINDS = ModeratedTextKindSchema.options;
export type ScreenKind = (typeof SCREEN_KINDS)[number];
export const SCREEN_CATEGORIES = [
  'none',
  'harassment',
  'threat',
  'doxxing',
  'impersonation',
  'sexual',
  'violence',
  'voting_misinfo',
] as const; // D-288, D-404
export type ScreenCategory = (typeof SCREEN_CATEGORIES)[number];
export type HoldCategory = Exclude<ScreenCategory, 'none'>;
export type ScreenVerdict =
  | { decision: 'allow'; category: 'none'; reason: string }
  | { decision: 'hold'; category: HoldCategory; reason: string };
export type ScreenStatus = 'ok' | 'refused' | 'error' | 'budget';
export type ScreenFailure =
  | 'refusal'
  | 'max_tokens'
  | 'other_stop'
  | 'schema'
  | 'invalid_verdict'
  | 'timeout'
  | 'network'
  | 'http_4xx'
  | 'http_5xx'
  | 'workspace_limit'
  | 'too_large';
export type ScreenResult =
  | { status: 'ok'; verdict: ScreenVerdict; usage: AiUsage; costMicroUsd: number }
  | {
      status: 'refused' | 'error' | 'budget';
      failure: ScreenFailure;
      usage: AiUsage | null;
      costMicroUsd: number;
    };
export type ScreenTextInput = { kind: ScreenKind; text: string; parentCaption: string | null };
export type ScreenPhotoInput = { jpeg: Uint8Array; width: number; height: number };

/** A kind outside SCREEN_KINDS reached the client; nothing was sent. */
export class ScreenKindError extends Error {
  constructor() {
    super('Only a caption, comment or bio can be screened');
    this.name = 'ScreenKindError';
  }
}

/** The caller's signal aborted; never a verdict and never a status. */
export class ScreenAbortedError extends Error {
  constructor() {
    super('The screening call was aborted');
    this.name = 'ScreenAbortedError';
  }
}

export type ScreeningClient = {
  readonly model: string;
  /** D-283's worst case of one call, micro-USD. */
  reserveMicroUsd(input: ScreenTextInput | ScreenPhotoInput): number;
  screenText(input: ScreenTextInput, options: { signal: AbortSignal }): Promise<ScreenResult>;
  screenPhoto(input: ScreenPhotoInput, options: { signal: AbortSignal }): Promise<ScreenResult>;
};

/** A key was refused and rests; it names the key as 1 or 2, never a value. */
export type ScreenKeyRest = { readonly key: AiKeySlot; readonly reason: KeyRestReason };

export type ScreeningClientOptions = {
  /** Key 1. */
  apiKey: string;
  /** Key 2, optional. Without it the client works with key 1 alone and no key ever rests. */
  secondApiKey?: string;
  /** Which key is asked first; read only with a second key. Default 1, then 2. */
  keyOrder?: readonly AiKeySlot[];
  /** Called each time a key starts to rest; only with a second key. */
  onKeyRest?: (rest: ScreenKeyRest) => void;
  /**
   * Called when the provider rejects a key (401 or 403), at most once per key in
   * SCREEN_KEY_REST_MS; only with a second key.
   */
  onKeyRejected?: (key: AiKeySlot) => void;
  /** The clock of the rest, in milliseconds; tests inject one. */
  now?: () => number;
  userAgent: string;
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
};

/** Reads the answer: loose strings, because the enum's case is not guaranteed. */
export const RawVerdictSchema: z.ZodType<{ decision: string; category: string; reason: string }> = z
  .object({
    decision: z.string().max(40),
    category: z.string().max(40),
    reason: z.string().max(4000),
  })
  .strict();

/** The schema sent; its JSON schema equals SCREEN_VERDICT_JSON_SCHEMA. */
export const VerdictOutputSchema: z.ZodType<{
  decision: 'allow' | 'hold';
  category: ScreenCategory;
  reason: string;
}> = z
  .object({
    decision: z.enum(['allow', 'hold']),
    category: z.enum(SCREEN_CATEGORIES),
    reason: z.string(),
  })
  .strict();

/** The output format sent with every call; no length keyword, which structured outputs reject. */
export const SCREEN_VERDICT_JSON_SCHEMA: Readonly<Record<string, unknown>> = {
  type: 'object',
  additionalProperties: false,
  required: ['decision', 'category', 'reason'],
  properties: {
    decision: { type: 'string', enum: ['allow', 'hold'] },
    category: { type: 'string', enum: [...SCREEN_CATEGORIES] },
    reason: { type: 'string' },
  },
};

function isPhoto(input: ScreenTextInput | ScreenPhotoInput): input is ScreenPhotoInput {
  return 'jpeg' in input;
}

/** Estimated input tokens of one call: the prompt and the user turn, plus a photo's visual tokens. */
export function estimateScreenInputTokens(input: ScreenTextInput | ScreenPhotoInput): number {
  if (isPhoto(input)) {
    return (
      estimateTokens(MODERATION_SYSTEM_PROMPT.length + PHOTO_USER_TEXT.length) +
      Math.ceil(input.width / SCREEN_IMAGE_PATCH) * Math.ceil(input.height / SCREEN_IMAGE_PATCH)
    );
  }
  return estimateTokens(MODERATION_SYSTEM_PROMPT.length + buildTextUserTurn(input).length);
}

/** D-283's worst case of one call in micro-USD, at the standard card: the call is synchronous. */
export function reserveForScreen(input: ScreenTextInput | ScreenPhotoInput): number {
  return reservationMicroUsd(
    AI_MODEL,
    'standard',
    estimateScreenInputTokens(input),
    MODERATION_MAX_TOKENS,
  );
}

/** The cost of one call in micro-USD from its usage, cache writes and reads included. */
export function screenCostMicroUsd(usage: AiUsage): number {
  return costMicroUsd(AI_MODEL, 'standard', usage);
}

const HOLD_CATEGORY_SET: ReadonlySet<string> = new Set(
  SCREEN_CATEGORIES.filter((category) => category !== 'none'),
);

/** A normalised verdict, or null for an invalid one (D-288). */
function toVerdict(raw: {
  decision: string;
  category: string;
  reason: string;
}): ScreenVerdict | null {
  const decision = raw.decision.trim().toLowerCase();
  const category = raw.category.trim().toLowerCase();
  const reason = Array.from(raw.reason.trim()).slice(0, SCREEN_REASON_MAX).join('');
  if (decision === 'allow' && category === 'none') {
    return { decision: 'allow', category: 'none', reason };
  }
  if (decision === 'hold' && HOLD_CATEGORY_SET.has(category)) {
    return { decision: 'hold', category: category as HoldCategory, reason };
  }
  return null;
}

function noAnswer(
  status: 'refused' | 'error' | 'budget',
  failure: ScreenFailure,
  usage: AiUsage | null,
): ScreenResult {
  return {
    status,
    failure,
    usage,
    costMicroUsd: usage === null ? 0 : screenCostMicroUsd(usage),
  };
}

/** A message that arrived: the stop reason first, then the answer (D-282). Every one was billed. */
function fromMessage(message: Anthropic.Messages.Message): ScreenResult {
  const outcome = toOutcome(message);
  switch (outcome.kind) {
    case 'refusal':
      return noAnswer('refused', 'refusal', outcome.usage);
    case 'max_tokens':
      return noAnswer('error', 'max_tokens', outcome.usage);
    case 'other_stop':
      return noAnswer('error', 'other_stop', outcome.usage);
    case 'end_turn': {
      const parsed = parseJsonOutput(outcome, RawVerdictSchema);
      if (!parsed.ok) {
        return noAnswer('error', 'schema', outcome.usage);
      }
      const verdict = toVerdict(parsed.value);
      if (verdict === null) {
        return noAnswer('error', 'invalid_verdict', outcome.usage);
      }
      return {
        status: 'ok',
        verdict,
        usage: outcome.usage,
        costMicroUsd: screenCostMicroUsd(outcome.usage),
      };
    }
  }
}

/** The failure of a call that got no answer after its last attempt; it settles at 0. */
function failureOf(status: number | null, err: unknown): ScreenFailure {
  if (status !== null) {
    return status >= 500 ? 'http_5xx' : 'http_4xx';
  }
  return err instanceof APIConnectionTimeoutError ? 'timeout' : 'network';
}

const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;

function assertPhoto(input: ScreenPhotoInput): void {
  const { jpeg, width, height } = input;
  if (!JPEG_MAGIC.every((byte, index) => jpeg[index] === byte)) {
    throw new RangeError('The second look takes a JPEG');
  }
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError('A photo needs a positive integer width and height');
  }
  if (Math.max(width, height) > SCREEN_PHOTO_MAX_EDGE) {
    throw new RangeError('The second look takes a copy at most 768 pixels on the long edge');
  }
}

const realSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Read through a call: the signal can abort while a request is awaited. */
function isAborted(signal: AbortSignal): boolean {
  return signal.aborted;
}

type UserContent = Anthropic.Messages.ContentBlockParam[];

type ScreenKey = { readonly slot: AiKeySlot; readonly sdk: Anthropic };

/**
 * The screening client. The SDK makes no retry of its own (maxRetries 0): it would retry a tier
 * 429; this client makes D-288's one retry for what classifyProviderError marks retryable.
 *
 * With a second key (D-1155), a key that is refused for money or rejected (401, 403) rests for an
 * hour and the other one is asked once, in the same call and within what is left of the attempt's
 * time. Nothing else changes the key: not a timeout, a rate limit or a server error. With no key
 * left, a refusal for money answers as a reached workspace limit; a rejected key then does not
 * rest and answers as any other 4xx. A key that starts to rest for money ends the rest of a
 * rejected one, which is asked again at the next call: a passing 403 costs one item, not an hour.
 */
export function createScreeningClient(options: ScreeningClientOptions): ScreeningClient {
  if (options.apiKey === '') {
    throw new RangeError('The screening client needs an API key');
  }
  if (options.secondApiKey === '') {
    throw new RangeError('The second API key of the screening client is empty');
  }
  const timeoutMs = options.timeoutMs ?? SCREEN_TIMEOUT_MS;
  const keyOf = (slot: AiKeySlot, apiKey: string): ScreenKey => ({
    slot,
    sdk: new Anthropic({
      apiKey,
      timeout: timeoutMs,
      maxRetries: 0,
      defaultHeaders: { 'User-Agent': options.userAgent },
      ...(options.fetch ? { fetch: options.fetch } : {}),
    }),
  });
  const first = keyOf(1, options.apiKey);
  const second = options.secondApiKey === undefined ? null : keyOf(2, options.secondApiKey);
  // The keys in the order they are asked; key 1 alone without a second one.
  const keys: readonly ScreenKey[] =
    second === null ? [first] : options.keyOrder?.[0] === 2 ? [second, first] : [first, second];
  const sleep = options.sleep ?? realSleep;
  const now = options.now ?? Date.now;
  // Until when each key rests and why; kept by this client, so by one process.
  const rests = new Map<AiKeySlot, { readonly until: number; readonly reason: KeyRestReason }>();
  // Until when a further rejection of each key is not reported.
  const reportedUntil = new Map<AiKeySlot, number>();

  /** The first key in the order that does not rest, leaving out `except`, or null. */
  function awakeKey(except: ScreenKey | null = null): ScreenKey | null {
    return keys.find((key) => key !== except && (rests.get(key.slot)?.until ?? 0) <= now()) ?? null;
  }

  function rest(key: ScreenKey, reason: KeyRestReason): void {
    if (reason !== 'auth_error') {
      // The rejected key counted on this one: with no money here it is worth another try.
      for (const [slot, other] of rests) {
        if (other.reason === 'auth_error') {
          rests.delete(slot);
        }
      }
    }
    rests.set(key.slot, { until: now() + SCREEN_KEY_REST_MS, reason });
    options.onKeyRest?.({ key: key.slot, reason });
  }

  function reportRejected(key: ScreenKey): void {
    if ((reportedUntil.get(key.slot) ?? 0) <= now()) {
      reportedUntil.set(key.slot, now() + SCREEN_KEY_REST_MS);
      options.onKeyRejected?.(key.slot);
    }
  }

  function params(content: UserContent): Anthropic.Messages.MessageCreateParamsNonStreaming {
    // No sampling parameter, reasoning switch, identifying field, tool, stop sequence or
    // assistant turn (D-282, D-076). messages.create with the JSON schema, not messages.parse: the installed
    // SDK's parse throws on an answer that fails the zod schema, a case-only enum difference
    // included, before the stop reason and the normalised verdict can be read.
    return {
      model: AI_MODEL,
      max_tokens: MODERATION_MAX_TOKENS,
      system: [
        { type: 'text', text: MODERATION_SYSTEM_PROMPT, cache_control: { ...CACHE_CONTROL } },
      ],
      messages: [{ role: 'user', content }],
      output_config: {
        effort: AI_EFFORT,
        format: { type: 'json_schema', schema: { ...SCREEN_VERDICT_JSON_SCHEMA } },
      },
    };
  }

  async function send(
    input: ScreenTextInput | ScreenPhotoInput,
    content: () => UserContent,
    signal: AbortSignal,
  ): Promise<ScreenResult> {
    try {
      assertWithinLimit(estimateScreenInputTokens(input));
    } catch (err) {
      if (err instanceof PromptTooLargeError) {
        return noAnswer('error', 'too_large', null);
      }
      throw err;
    }
    let key = awakeKey();
    if (key === null) {
      return noAnswer('budget', 'workspace_limit', null);
    }
    const request = params(content());
    // Set once the call has gone over to the other key: when the refused attempt began.
    let refusedAttemptAt: number | null = null;
    for (let attempt = 0; ; attempt += 1) {
      if (isAborted(signal)) {
        throw new ScreenAbortedError();
      }
      const attemptAt: number = refusedAttemptAt ?? performance.now();
      const left = Math.max(1, Math.ceil(timeoutMs - (performance.now() - attemptAt)));
      let message: Anthropic.Messages.Message;
      try {
        message = await key.sdk.messages.create(
          request,
          refusedAttemptAt === null ? { signal } : { signal, timeout: left },
        );
      } catch (err) {
        if (isAborted(signal) || err instanceof APIUserAbortError) {
          throw new ScreenAbortedError();
        }
        const classified = classifyProviderError(err);
        const rejected = isAuthFailure(classified);
        if (keys.length > 1 && (rejected || classified instanceof UsageLimitError)) {
          // Nothing was answered or billed, so the other key takes the call, once.
          const other: ScreenKey | null = refusedAttemptAt === null ? awakeKey(key) : null;
          if (rejected) {
            reportRejected(key);
            if (other === null) {
              return noAnswer('error', 'http_4xx', null);
            }
            rest(key, 'auth_error');
          } else {
            rest(key, restReasonFromScope(classified.scope));
            if (other === null) {
              return noAnswer('budget', 'workspace_limit', null);
            }
          }
          key = other;
          refusedAttemptAt = attemptAt;
          continue;
        }
        if (classified instanceof UsageLimitError) {
          // The workspace limit is a normal state (D-283); an organization or tier limit is any
          // other 4xx. Neither is retried.
          return classified.scope === 'workspace'
            ? noAnswer('budget', 'workspace_limit', null)
            : noAnswer('error', 'http_4xx', null);
        }
        // The other key is asked once: its own failure is final.
        if (classified.retryable && attempt < SCREEN_MAX_RETRIES && refusedAttemptAt === null) {
          await sleep(SCREEN_RETRY_DELAY_MS);
          continue;
        }
        return noAnswer('error', failureOf(classified.status, err), null);
      }
      return fromMessage(message);
    }
  }

  return {
    model: AI_MODEL,
    reserveMicroUsd: reserveForScreen,

    async screenText(input, { signal }) {
      // The runtime guard: a message kind never reaches the provider (D-076, D-288).
      if (!(SCREEN_KINDS as readonly string[]).includes(input.kind)) {
        throw new ScreenKindError();
      }
      return send(input, () => [{ type: 'text', text: buildTextUserTurn(input) }], signal);
    },

    async screenPhoto(input, { signal }) {
      assertPhoto(input);
      return send(
        input,
        () => [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: 'image/jpeg',
              data: Buffer.from(input.jpeg).toString('base64'),
            },
          },
          { type: 'text', text: PHOTO_USER_TEXT },
        ],
        signal,
      );
    },
  };
}
