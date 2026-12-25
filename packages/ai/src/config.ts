/** The extraction and screening model (D-282). */
export const AI_MODEL = 'claude-haiku-5-5' as const; // D-282
/** The escalation model for hard extraction pages. */
export const ESCALATION_MODEL = 'claude-opus-5-6' as const;
/** Whether hard extraction pages escalate to ESCALATION_MODEL within its spend caps. */
export const ESCALATION_ON = true as const;
/** Strict monthly spend ceiling in US dollars for escalated extraction pages. */
export const ESCALATION_MONTHLY_BUDGET_USD = 150 as const;
/** Rolling daily spend ceiling in US dollars for escalated extraction pages. */
export const ESCALATION_DAILY_BUDGET_USD = 5 as const;
/** Output token limit for escalated extraction requests so dense boards do not truncate. */
export const ESCALATION_MAX_TOKENS = 4096 as const;
/** Output effort for every request; the calibration fallback is 'medium' (D-282). */
export const AI_EFFORT = 'low' as const; // D-282
export const EXTRACTION_MAX_TOKENS = 2500; // D-282
/** A prompt estimated above this many tokens is refused before it is built for sending. */
export const PROMPT_TOKEN_LIMIT = 60_000; // D-282
/** The provider's tokenizer averages about this many characters per token. */
export const CHARS_PER_TOKEN = 2.5; // D-282
/** Carried by every fixed instruction block. */
export const CACHE_CONTROL = { type: 'ephemeral', ttl: '1h' } as const; // D-282
/** The monthly shares of the AI budget in US dollars. */
export const AI_SHARE_USD = { pipeline: 500, screening: 8 } as const; // D-283, D-942
/** Prompt tokens per page of a PDF sent as a document: page text plus page image. */
export const NATIVE_PDF_TOKENS_PER_PAGE = 5500; // PIPE-text-extract
/** Pass A and pass B of a label: the first max_tokens. */
export const LABEL_MAX_TOKENS = 2500; // PIPE-ai-label
/** The one retry of a label after a max_tokens stop. */
export const LABEL_RETRY_MAX_TOKENS = 4000; // PIPE-ai-label
/** The issue screen's max_tokens. */
export const SCREEN_MAX_TOKENS = 1000; // PIPE-ai-label
/** A label quote longer than this many characters is dropped. */
export const LABEL_QUOTE_MAX = 600; // PIPE-ai-label
/** Items in one issue screen request. */
export const SCREEN_ITEMS_MAX = 25; // PIPE-issue-screen
/** Characters of the abstract or text an issue screen item carries. */
export const SCREEN_EXCERPT_CHARS = 1500; // PIPE-issue-screen
/** Label requests stay under this many estimated tokens. */
export const LABEL_TOKEN_GUARD = 55_000; // PIPE-version-match; under the 60,000 of D-282
/** The highest monthly `summaries` sub-cap in dollars the pipeline accepts. */
export const SUMMARY_BUDGET_MAX_USD = 10; // D-943
/** A position summary sentence longer than this many characters is dropped. */
export const SUMMARY_SENTENCE_MAX_CHARS = 240; // D-943
/** A person and an issue make a summary pair from this many shown record items. */
export const SUMMARY_MIN_ITEMS = 2; // D-943
/** The position summary instruction block's version; part of every summary's input hash. */
export const SUMMARY_PROMPT_VERSION = 'summary-v1' as const; // D-943
