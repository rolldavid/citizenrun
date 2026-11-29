import { CHARS_PER_TOKEN, PROMPT_TOKEN_LIMIT } from './config.ts';

/** Estimated prompt tokens for a number of characters (D-282). */
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/** A prompt estimated above PROMPT_TOKEN_LIMIT tokens: a hard error, raised before sending (D-282). */
export class PromptTooLargeError extends Error {
  readonly estimatedTokens: number;

  constructor(estimatedTokens: number) {
    super(`Prompt estimated at ${String(estimatedTokens)} tokens is over the limit`);
    this.name = 'PromptTooLargeError';
    this.estimatedTokens = estimatedTokens;
  }
}

export function assertWithinLimit(estimatedTokens: number): void {
  if (!(estimatedTokens <= PROMPT_TOKEN_LIMIT)) {
    throw new PromptTooLargeError(estimatedTokens);
  }
}
