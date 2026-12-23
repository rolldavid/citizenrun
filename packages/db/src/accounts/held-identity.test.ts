import { describe, expect, it } from 'vitest';
import { heldIdentity, isHeldIdentity, plainIdentity } from './held-identity.ts';

const USER = '0195a7e0-0000-7000-8000-000000000001';
const OTHER = '0195a7e0-0000-7000-8000-000000000002';
const ADDRESS = 'someone@example.test';

describe('held identities', () => {
  it('holds a value once and gives it back', () => {
    const held = heldIdentity(USER, ADDRESS);
    expect(held).not.toBe(ADDRESS);
    expect(heldIdentity(USER, held)).toBe(held);
    expect(plainIdentity(USER, held)).toBe(ADDRESS);
    expect(plainIdentity(USER, ADDRESS)).toBe(ADDRESS);
  });

  it('tells a held value from a plain one and from another account', () => {
    expect(isHeldIdentity(USER, heldIdentity(USER, ADDRESS))).toBe(true);
    expect(isHeldIdentity(USER, ADDRESS)).toBe(false);
    expect(isHeldIdentity(OTHER, heldIdentity(USER, ADDRESS))).toBe(false);
    expect(heldIdentity(USER, ADDRESS)).not.toBe(heldIdentity(OTHER, ADDRESS));
  });
});
