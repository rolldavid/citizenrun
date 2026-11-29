import { describe, expect, it } from 'vitest';
import { assertWithinLimit, estimateTokens, PromptTooLargeError } from './tokens.ts';

describe('estimateTokens', () => {
  it('is ceil(chars / 2.5)', () => {
    expect(estimateTokens(0)).toBe(0);
    expect(estimateTokens(1)).toBe(1);
    expect(estimateTokens(5)).toBe(2);
    expect(estimateTokens(150_001)).toBe(60_001);
  });
});

describe('assertWithinLimit', () => {
  it('60,000 passes and 60,001 throws PromptTooLargeError', () => {
    expect(() => {
      assertWithinLimit(60_000);
    }).not.toThrow();
    let caught: unknown = null;
    try {
      assertWithinLimit(60_001);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(PromptTooLargeError);
    expect((caught as PromptTooLargeError).estimatedTokens).toBe(60_001);
  });
});
