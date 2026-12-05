import { describe, expect, it } from 'vitest';
import { BALLOT_TRACK_CASES } from '../testing/ballot-track-cases.ts';
import { nonpartisanTrackServesLine, onlyNonpartisanTrack } from './ballot-track.ts';

describe('onlyNonpartisanTrack', () => {
  it('is true for the nonpartisan track alone, the incumbent track aside', () => {
    expect(onlyNonpartisanTrack(['nonpartisan'])).toBe(true);
    expect(onlyNonpartisanTrack(['incumbent', 'nonpartisan'])).toBe(true);
    expect(onlyNonpartisanTrack(['nonpartisan', 'independent'])).toBe(false);
    expect(onlyNonpartisanTrack(['nonpartisan', 'write_in'])).toBe(false);
    expect(onlyNonpartisanTrack(['incumbent'])).toBe(false);
    expect(onlyNonpartisanTrack([])).toBe(false);
  });
});

describe('nonpartisanTrackServesLine', () => {
  it('agrees with every shared case', () => {
    for (const { name, line, trackKinds, selects } of BALLOT_TRACK_CASES) {
      const served = nonpartisanTrackServesLine(line, trackKinds);
      expect(served, name).toBe(selects === 'nonpartisan');
    }
  });

  it('never serves the write-in line', () => {
    expect(nonpartisanTrackServesLine('write_in', ['nonpartisan'])).toBe(false);
  });
});
