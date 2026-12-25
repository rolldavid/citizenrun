import { describe, expect, it } from 'vitest';
import { mixCandidates } from './candidate-stream.ts';

// L-explore-mix: of the four candidates of 24 cards, at most two of one state and one of one body.

function rows(...bodies: string[]): { id: number; state: string; body: string }[] {
  return bodies.map((body, id) => ({ id, state: body.slice(0, 2), body }));
}

describe('mixCandidates', () => {
  it('moves apart the candidates of one body and of one state, the newest first', () => {
    const mixed = mixCandidates(
      rows('ZZ1', 'ZZ1', 'ZZ2', 'ZZ3', 'ZY1', 'ZX1', 'ZZ1', 'ZY2', 'ZX2', 'ZW1', 'ZV1'),
    );
    expect(mixed.map((row) => row.body)).toEqual([
      'ZZ1',
      'ZZ2',
      'ZY1',
      'ZX1',
      'ZZ1',
      'ZZ3',
      'ZY2',
      'ZX2',
      'ZZ1',
      'ZW1',
      'ZV1',
    ]);
    for (let at = 0; at + 4 <= mixed.length; at += 1) {
      const four = mixed.slice(at, at + 4);
      expect(new Set(four.map((row) => row.body)).size).toBe(4);
      expect(four.filter((row) => row.state === 'ZZ').length).toBeLessThanOrEqual(2);
    }
  });

  it('keeps every candidate, in their order, when all are of one body', () => {
    const all = rows('ZZ1', 'ZZ1', 'ZZ1', 'ZZ1', 'ZZ1');
    expect(mixCandidates(all)).toEqual(all);
    expect(mixCandidates([])).toEqual([]);
  });
});
