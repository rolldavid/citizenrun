import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { matchKnownMaterial } from './known-material.ts';

describe('the known-material seam', () => {
  it('the launch implementation never matches', async () => {
    expect(await matchKnownMaterial(new Uint8Array(randomBytes(4096)))).toBe('no_match');
    expect(await matchKnownMaterial(new Uint8Array(0))).toBe('no_match');
    expect(
      await matchKnownMaterial(
        new Uint8Array([0xff, 0xd8, 0xff]),
        '0195d2c4-0000-7000-8000-000000000001',
      ),
    ).toBe('no_match');
  });
});
