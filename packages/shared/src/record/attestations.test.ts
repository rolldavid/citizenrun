import { describe, expect, it } from 'vitest';
import { ATTESTATION_CODES, isAttestationCode, requiredAttestFor } from './attestations.ts';

describe('attestations', () => {
  it('funding_on needs owner_reviews', () => {
    expect(requiredAttestFor('funding_on')).toEqual(['owner_reviews']);
  });

  it('a flag the table does not name needs nothing', () => {
    expect(requiredAttestFor('signups_open')).toEqual([]);
    expect(requiredAttestFor('toString')).toEqual([]);
  });

  it('only owner_reviews is a code', () => {
    expect(ATTESTATION_CODES).toEqual(['owner_reviews']);
    expect(isAttestationCode('owner_reviews')).toBe(true);
    expect(isAttestationCode('rq3')).toBe(false);
    expect(isAttestationCode('spike22')).toBe(false);
  });
});
