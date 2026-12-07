import { describe, expect, it } from 'vitest';
import { stubKnownMaterial } from './known-material.ts';

const FIXTURE_MEDIA_ID = '0195d2c4-0000-7000-8000-00000000a001';

describe('stubKnownMaterial', () => {
  it('answers as scripted and records ids and lengths, never bytes', async () => {
    const launch = stubKnownMaterial();
    expect(await launch(new Uint8Array([1, 2, 3]), FIXTURE_MEDIA_ID)).toBe('no_match');
    expect(await launch(new Uint8Array(5))).toBe('no_match');
    expect(launch.calls).toEqual([
      { subjectId: FIXTURE_MEDIA_ID, byteLength: 3 },
      { subjectId: null, byteLength: 5 },
    ]);

    const match = stubKnownMaterial('match');
    const bytes = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    expect(await match(bytes, FIXTURE_MEDIA_ID)).toBe('match');
    expect(match.calls).toEqual([{ subjectId: FIXTURE_MEDIA_ID, byteLength: 4 }]);
    // Only the id and the count are kept.
    for (const call of match.calls) {
      expect(Object.keys(call).sort()).toEqual(['byteLength', 'subjectId']);
    }
  });
});
