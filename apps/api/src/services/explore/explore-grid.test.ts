import { loadKeyRing } from '@citizenrun/shared/crypto';
import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from '../../lib/cursor.ts';
import { signCountedCursor } from '../../lib/counted-cursor.ts';
import {
  EXPLORE_CURSOR_LENGTH,
  ExploreCursorSchema,
  explorePhases,
  slotKind,
} from './explore-grid.ts';
import type { ExploreCursor } from './explore-grid.ts';

// L-explore-mix's pure parts: the phases, the pattern and the cursor.

const ALL = { office: true, candidate: true, post: true } as const;
const SLOTS = [0, 1, 2, 3, 4, 5] as const;

describe('L-explore-mix', () => {
  it('phases', () => {
    expect(explorePhases({ scope: 'state', hasDistricts: true })).toEqual(['state']);
    expect(explorePhases({ scope: 'mine', hasDistricts: false })).toEqual(['mine']);
    expect(explorePhases({ scope: null, hasDistricts: true })).toEqual(['mine', 'state', 'nation']);
    expect(explorePhases({ scope: null, hasDistricts: false })).toEqual(['nation']);
  });

  it('the pattern with every stream', () => {
    expect(SLOTS.map((slot) => slotKind(slot, ALL))).toEqual([
      'office',
      'office',
      'office',
      'office',
      'candidate',
      'post',
    ]);
  });

  it('empty candidate and post slots go to offices', () => {
    const officesOnly = { office: true, candidate: false, post: false };
    expect(SLOTS.map((slot) => slotKind(slot, officesOnly))).toEqual(Array(6).fill('office'));
    // Only the post stream out: its slot goes to an office, the candidate slot keeps its candidate.
    expect(slotKind(5, { office: true, candidate: true, post: false })).toBe('office');
    expect(slotKind(4, { office: true, candidate: true, post: false })).toBe('candidate');
  });

  it('offices run out', () => {
    expect(slotKind(0, { office: false, candidate: true, post: true })).toBe('candidate');
    expect(slotKind(0, { office: false, candidate: false, post: true })).toBe('post');
    expect(slotKind(4, { office: false, candidate: false, post: true })).toBe('post');
    expect(slotKind(0, { office: false, candidate: false, post: false })).toBeNull();
    expect(slotKind(5, { office: false, candidate: false, post: false })).toBeNull();
  });

  it('the cursor round trips and stays short', () => {
    const cursor: ExploreCursor = {
      v: 1,
      ph: 'nation',
      slot: 3,
      o: {
        v: 1,
        s: 'opportunity',
        // The longest key a cursor writes: 17 significant digits.
        k: Number('33.123456789012345'),
        id: '0192f0a4-7c1e-7d2b-9a3c-1234567890ab',
        p: false,
      },
      oEnd: false,
      c: null,
      cEnd: true,
      p: null,
      pEnd: true,
    };
    const encoded = encodeCursor(ExploreCursorSchema, cursor);
    expect(encoded.length).toBeLessThanOrEqual(512);
    expect(decodeCursor(ExploreCursorSchema, encoded)).toEqual(cursor);
    expect(ExploreCursorSchema.safeParse({ ...cursor, slot: 6 }).success).toBe(false);
    expect(ExploreCursorSchema.safeParse({ ...cursor, ph: 'world' }).success).toBe(false);
    // The candidate and post places of later streams keep their shapes.
    expect(
      ExploreCursorSchema.safeParse({
        ...cursor,
        c: { k: '2027-03-05T12:00:00.000Z', id: '0192f0a4-7c1e-7d2b-9a3c-1234567890ab' },
        p: { k: 0.5, id: '0192f0a4-7c1e-7d2b-9a3c-1234567890ab' },
      }).success,
    ).toBe(true);
    // An office list cursor alone is not an Explore cursor.
    expect(ExploreCursorSchema.safeParse(cursor.o).success).toBe(false);
  });

  it("the longest cursor of the first offices is read again, a visitor's signed one too", () => {
    const id = '0192f0a4-7c1e-7d2b-9a3c-1234567890ab';
    const cursor: ExploreCursor = {
      v: 1,
      ph: 'nation',
      slot: 5,
      o: {
        v: 1,
        s: 'opportunity',
        k: Number('0.12345678901234567'),
        id,
        p: false,
        w: 480,
        b: { n: 'past', r: '0123456789abcdef' },
      },
      oEnd: false,
      c: { k: '2027-03-05T12:00:00.123456Z', id, n: 160, from: '2027-03-05T12:00:00.123456Z' },
      cEnd: false,
      p: { k: Number('0.12345678901234567'), id },
      pEnd: false,
    };
    const encoded = encodeCursor(ExploreCursorSchema, cursor);
    expect(encoded.length).toBeLessThanOrEqual(EXPLORE_CURSOR_LENGTH);
    expect(decodeCursor(ExploreCursorSchema, encoded, EXPLORE_CURSOR_LENGTH)).toEqual(cursor);
    const ring = loadKeyRing('ab'.repeat(32), null);
    const now = new Date('2027-03-05T12:00:00.000Z');
    const signed = signCountedCursor(
      ring,
      { list: 'explore' },
      { cursor: encoded, taken: 456 },
      now,
    );
    // The longest cursor a page may carry (ExploreItemPage).
    expect(signed.length).toBeLessThanOrEqual(1024);
  });
});
