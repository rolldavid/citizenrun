import { getTestDb, insertMediaHashBlock, sha256Hex } from '@citizenrun/db/testing';
import { describe, expect, it } from 'vitest';
import { HAMMING_NEAR, isExactBlocked, isNearBlocked } from './blocklist.ts';

// The hash block-list of D-353 against the test database.

// A 64-bit value with the lowest `count` bits set.
function lowBits(count: number): bigint {
  return (1n << BigInt(count)) - 1n;
}

describe('the hash block-list', () => {
  it('an exact hash is found', async () => {
    const listed = await insertMediaHashBlock(getTestDb());
    expect(listed.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await isExactBlocked(getTestDb(), listed.sha256 ?? '')).toBe(true);
    expect(await isExactBlocked(getTestDb(), sha256Hex('fixture-not-listed'))).toBe(false);
  });

  it('a near difference hash is within four bits', async () => {
    expect(HAMMING_NEAR).toBe(4);
    await insertMediaHashBlock(getTestDb(), { sha256: null, dhash: 0n });
    expect(await isNearBlocked(getTestDb(), 0n)).toBe(true);
    expect(await isNearBlocked(getTestDb(), lowBits(4))).toBe(true);
    expect(await isNearBlocked(getTestDb(), lowBits(5))).toBe(false);
    // The top bit is the sign: a value spread over the whole word counts the same way.
    expect(await isNearBlocked(getTestDb(), BigInt.asIntN(64, (1n << 63n) | 0b111n))).toBe(true);
    expect(await isNearBlocked(getTestDb(), BigInt.asIntN(64, (1n << 63n) | 0b1111n))).toBe(false);
  });

  it('a listed hash with every bit set matches a candidate with four bits cleared', async () => {
    await insertMediaHashBlock(getTestDb(), { sha256: null, dhash: -1n });
    expect(await isNearBlocked(getTestDb(), -1n ^ lowBits(4))).toBe(true);
    expect(await isNearBlocked(getTestDb(), -1n ^ lowBits(5))).toBe(false);
  });

  it('an empty list blocks nothing', async () => {
    expect(await isExactBlocked(getTestDb(), sha256Hex('fixture-anything'))).toBe(false);
    expect(await isNearBlocked(getTestDb(), 0n)).toBe(false);
    expect(await isNearBlocked(getTestDb(), -1n)).toBe(false);
  });

  it('an entry with only a SHA-256 never matches a difference hash', async () => {
    await insertMediaHashBlock(getTestDb());
    expect(await isNearBlocked(getTestDb(), 0n)).toBe(false);
  });
});
