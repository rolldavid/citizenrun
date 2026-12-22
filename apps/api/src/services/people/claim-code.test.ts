import { describe, expect, it } from 'vitest';
import { newClaimCode } from './claim-code.ts';

const CLAIM_CODE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

describe('newClaimCode', () => {
  it('codes have the claim form', () => {
    const codes = Array.from({ length: 1000 }, () => newClaimCode());
    for (const code of codes) {
      expect(code).toMatch(CLAIM_CODE);
      expect(code).not.toMatch(/[01IO]/);
    }
    // Drawn at random: a thousand codes are not all one.
    expect(new Set(codes).size).toBeGreaterThan(990);
  });
});
