/**
 * The one place a request becomes the SDK's message parameters and a message becomes an outcome
 * (D-282): no sampling parameter, no assistant turn before the answer, low effort, a cached fixed
 * block, and the stop reason read before any content.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { z } from 'zod';
import type { AiUsage } from '../pricing.ts';
import { AI_EFFORT, CACHE_CONTROL } from './config.ts';
import { assertWithinLimit } from './tokens.ts';
import type { AiContentBlock, AiOutcome, AiRequest, AiTextBlock } from './types.ts';

type MessageCreateParams = Anthropic.Messages.MessageCreateParamsNonStreaming;
type MessageCountTokensParams = Anthropic.Messages.MessageCountTokensParams;
type Message = Anthropic.Messages.Message;
type ContentBlockParam = Anthropic.Messages.ContentBlockParam;

function toContentBlock(block: AiContentBlock): ContentBlockParam {
  switch (block.type) {
    case 'text':
      return { type: 'text', text: block.text };
    case 'document_text':
      return {
        type: 'document',
        source: { type: 'text', media_type: 'text/plain', data: block.text },
        title: block.title,
        citations: { enabled: block.citations },
      };
    case 'document_pdf':
      return {
        type: 'document',
        source: { type: 'base64', media_type: 'application/pdf', data: block.base64 },
        title: block.title,
      };
  }
}

/** The SDK's message parameters for a request; refuses a prompt over the token limit first. */
export function toMessageParams(model: string, req: AiRequest): MessageCreateParams {
  assertWithinLimit(req.estimatedPromptTokens);
  return {
    model,
    max_tokens: req.maxTokens,
    system: [
      req.cacheSystem === false
        ? { type: 'text', text: req.system }
        : { type: 'text', text: req.system, cache_control: { ...CACHE_CONTROL } },
    ],
    messages: [{ role: 'user', content: req.content.map(toContentBlock) }],
    output_config: {
      effort: AI_EFFORT,
      ...(req.outputSchema
        ? { format: { type: 'json_schema', schema: { ...req.outputSchema } } }
        : {}),
    },
    ...(req.thinking === 'disabled' ? { thinking: { type: 'disabled' } } : {}),
  };
}

/**
 * The counting endpoint's parameters for a request: the message parameters the endpoint takes
 * (model, system, messages, output_config, thinking), without max_tokens.
 */
export function toCountTokensParams(model: string, req: AiRequest): MessageCountTokensParams {
  const params = toMessageParams(model, req);
  return {
    model: params.model,
    system: params.system ?? [],
    messages: params.messages,
    ...(params.output_config ? { output_config: params.output_config } : {}),
    ...(params.thinking ? { thinking: params.thinking } : {}),
  };
}

function toUsage(usage: Message['usage']): AiUsage {
  const breakdown = usage.cache_creation;
  return {
    inputTokens: usage.input_tokens,
    outputTokens: usage.output_tokens,
    cacheReadTokens: usage.cache_read_input_tokens ?? 0,
    // Without the breakdown every write counts as 1-hour: this package caches only 1-hour blocks,
    // and the 1-hour price is the higher.
    cacheWrite5mTokens: breakdown ? breakdown.ephemeral_5m_input_tokens : 0,
    cacheWrite1hTokens: breakdown
      ? breakdown.ephemeral_1h_input_tokens
      : (usage.cache_creation_input_tokens ?? 0),
  };
}

/** The outcome of a message, branching on the stop reason before reading content (D-282). */
export function toOutcome(message: Message): AiOutcome {
  const usage = toUsage(message.usage);
  const stopReason = message.stop_reason;
  if (stopReason === 'refusal') {
    return { kind: 'refusal', usage };
  }
  if (stopReason === 'max_tokens') {
    return { kind: 'max_tokens', usage };
  }
  if (stopReason !== 'end_turn') {
    return { kind: 'other_stop', stopReason: stopReason ?? 'none', usage };
  }
  const blocks: AiTextBlock[] = [];
  for (const block of message.content) {
    if (block.type !== 'text') {
      continue;
    }
    blocks.push({
      text: block.text,
      citedTexts: (block.citations ?? []).map((citation) => citation.cited_text),
    });
  }
  return { kind: 'end_turn', blocks, usage };
}

export type JsonOutputParse<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: 'not_end_turn' | 'not_json' | 'schema' };

/** Parses an end_turn outcome's text as JSON and validates it; the schema is not guaranteed otherwise. */
export function parseJsonOutput<T>(outcome: AiOutcome, schema: z.ZodType<T>): JsonOutputParse<T> {
  if (outcome.kind !== 'end_turn') {
    return { ok: false, reason: 'not_end_turn' };
  }
  const text = outcome.blocks.map((block) => block.text).join('');
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: 'schema' };
}
