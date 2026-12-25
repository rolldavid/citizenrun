import type { AiUsage } from '../pricing.ts';

export type AiContentBlock =
  | { readonly type: 'text'; readonly text: string }
  | {
      readonly type: 'document_text';
      readonly text: string;
      readonly title: string;
      readonly citations: boolean;
    }
  | { readonly type: 'document_pdf'; readonly base64: string; readonly title: string };

export type AiRequest = {
  /** The fixed block; sent with CACHE_CONTROL unless cacheSystem is false. */
  readonly system: string;
  /** The one user turn. */
  readonly content: readonly AiContentBlock[];
  readonly maxTokens: number;
  /** JSON schema for output_config.format, or null. */
  readonly outputSchema: Readonly<Record<string, unknown>> | null;
  readonly estimatedPromptTokens: number;
  /** Optional model override; absent uses AI_MODEL. */
  readonly model?: string;
  /** False sends the system block without CACHE_CONTROL; absent or true caches it. */
  readonly cacheSystem?: boolean;
  /** 'disabled' turns thinking off; absent leaves the model's adaptive default. */
  readonly thinking?: 'disabled';
};

export type AiTextBlock = { readonly text: string; readonly citedTexts: readonly string[] };

export type AiOutcome =
  | { readonly kind: 'end_turn'; readonly blocks: readonly AiTextBlock[]; readonly usage: AiUsage }
  | { readonly kind: 'refusal'; readonly usage: AiUsage }
  | { readonly kind: 'max_tokens'; readonly usage: AiUsage }
  | { readonly kind: 'other_stop'; readonly stopReason: string; readonly usage: AiUsage };
