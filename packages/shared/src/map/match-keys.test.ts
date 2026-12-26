import { describe, expect, it } from 'vitest';
import { parseMatchDay, parseMatchProfile, parseMatchVote } from './match-keys.ts';

describe('the filter keys', () => {
  it('reads the level, the bands and the issue bits', () => {
    expect(parseMatchProfile('x3121.40005')).toEqual({
      level: 'special',
      pay: 3,
      dayJob: true,
      hours: 2,
      ease: 1,
      issues: [0, 2, 18],
    });
    expect(parseMatchProfile('f0000.0')?.issues).toEqual([]);
    expect(parseMatchProfile('f0000.40000000')?.issues).toEqual([30]);
  });

  it('reads the day before a profile', () => {
    expect(parseMatchDay('20882.c1010.3')).toMatchObject({
      day: 20882,
      profile: { level: 'county' },
    });
  });

  it('reads the vote day and the seat before a deadline day and a profile', () => {
    expect(parseMatchVote('20900.1.20882.c1010.3')).toMatchObject({
      voteDay: 20900,
      open: true,
      day: 20882,
      profile: { level: 'county' },
    });
    expect(parseMatchVote('20900.0.0.c1010.3')).toMatchObject({ open: false, day: 0 });
    for (const text of [
      '',
      '20882.c1010.3',
      '20900.2.0.c1010.3',
      '20900.1.c1010.3',
      '.1.0.c1010.3',
    ]) {
      expect(parseMatchVote(text), text).toBeNull();
    }
  });

  it('gives null for any other text', () => {
    for (const text of ['', 'f0000', 'z0000.0', 'f4000.0', 'f0000.g', '20882.f0000.0']) {
      expect(parseMatchProfile(text), text).toBeNull();
    }
    for (const text of ['', 'f0000.0', '.f0000.0', '20882.f0000']) {
      expect(parseMatchDay(text), text).toBeNull();
    }
  });
});
