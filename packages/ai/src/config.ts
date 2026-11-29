/** The extraction and screening model (D-282). */
export const AI_MODEL = 'claude-haiku-5-5' as const; // D-282
/** The escalation model; off, and turning it on is the owner's decision (D-282). */
export const ESCALATION_MODEL = 'claude-sonnet-5-5' as const; // D-282
export const ESCALATION_ON = false as const; // D-282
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
export const AI_SHARE_USD = { pipeline: 42, screening: 8 } as const; // D-283
/** Prompt tokens per page of a PDF sent as a document: page text plus page image. */
export const NATIVE_PDF_TOKENS_PER_PAGE = 5500; // PIPE-text-extract
