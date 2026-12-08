import { describe, expect, it } from 'vitest';
import { frameScore, holdLabel, imageBand, videoBand } from './classifier-bands.ts';
import { combineViewScores, maxScores } from './classifier.ts';
import type { ClassifierScores, ModelOutput } from './classifier.ts';

// TEST-moderation-bands: the band rules of D-279 on the published default thresholds.

const PRIMARY: ModelOutput = {
  name: 'probabilities',
  kind: 'probabilities',
  labels: ['NSFW', 'NSFL', 'SFW'],
};
const SECOND: ModelOutput = { name: 'logits', kind: 'probabilities', labels: ['normal', 'nsfw'] };

function frames(...scores: number[]): ClassifierScores[] {
  return scores.map((nsfw) => ({ nsfw, nsfl: 0.01 }));
}

describe('moderation bands', () => {
  it('clean', () => {
    expect(imageBand({ nsfw: 0.19, nsfl: 0.19 })).toBe('pass');
  });

  it('second model decides nsfw', () => {
    const scores = combineViewScores([0.1, 0.05, 0.85], [0.8, 0.2], {
      primary: PRIMARY,
      second: SECOND,
    });
    expect(scores).toEqual({ nsfw: 0.2, nsfl: 0.05 });
    expect(imageBand(scores)).toBe('admin_only');
  });

  it('nsfl at the low line', () => {
    expect(imageBand({ nsfw: 0.01, nsfl: 0.2 })).toBe('ai_review');
  });

  it('nsfl just under the high line', () => {
    expect(imageBand({ nsfw: 0.01, nsfl: 0.84 })).toBe('ai_review');
  });

  it('nsfl at the high line', () => {
    expect(imageBand({ nsfw: 0.01, nsfl: 0.85 })).toBe('admin_only');
  });

  it('tall image', () => {
    // Three crops and the whole: the second crop's NSFW score decides.
    const scores = maxScores([...frames(0.05, 0.3, 0.1), { nsfw: 0.08, nsfl: 0.01 }]);
    expect(scores.nsfw).toBe(0.3);
    expect(imageBand(scores)).toBe('admin_only');
  });

  it('video, one high frame', () => {
    expect(videoBand(frames(0.1, 0.1, 0.86))).toBe('admin_only');
  });

  it('video, two frames over the low line', () => {
    expect(videoBand(frames(0.21, 0.22, 0.1))).toBe('admin_only');
  });

  it('video, one frame over the low line', () => {
    expect(videoBand(frames(0.21, 0.1, 0.1))).toBe('pass');
  });

  it('the band boundaries', () => {
    const cases: [ClassifierScores, string][] = [
      [{ nsfw: 0.199, nsfl: 0 }, 'pass'],
      [{ nsfw: 0.2, nsfl: 0 }, 'admin_only'],
      [{ nsfw: 0.849, nsfl: 0 }, 'admin_only'],
      [{ nsfw: 0.85, nsfl: 0 }, 'admin_only'],
      [{ nsfw: 0, nsfl: 0.199 }, 'pass'],
      [{ nsfw: 0, nsfl: 0.2 }, 'ai_review'],
      [{ nsfw: 0, nsfl: 0.849 }, 'ai_review'],
      [{ nsfw: 0, nsfl: 0.85 }, 'admin_only'],
      [{ nsfw: 0.199, nsfl: 0.849 }, 'ai_review'],
      [{ nsfw: 0.2, nsfl: 0.5 }, 'admin_only'],
    ];
    for (const [scores, band] of cases) {
      expect(imageBand(scores), JSON.stringify(scores)).toBe(band);
    }
    // A video frame: the larger score against the same lines.
    expect(videoBand([{ nsfw: 0, nsfl: 0.849 }])).toBe('pass');
    expect(videoBand([{ nsfw: 0, nsfl: 0.85 }])).toBe('admin_only');
    expect(
      videoBand([
        { nsfw: 0.199, nsfl: 0 },
        { nsfw: 0, nsfl: 0.199 },
      ]),
    ).toBe('pass');
    expect(
      videoBand([
        { nsfw: 0.2, nsfl: 0 },
        { nsfw: 0, nsfl: 0.2 },
      ]),
    ).toBe('admin_only');
    expect(videoBand([])).toBe('pass');
  });

  it('the hold label', () => {
    expect(holdLabel({ nsfw: 0.2, nsfl: 0.9 })).toBe('nsfw');
    expect(holdLabel({ nsfw: 0.19, nsfl: 0.9 })).toBe('nsfl');
    expect(holdLabel({ nsfw: 0.01, nsfl: 0.3 })).toBe('nsfl');
  });

  it("a frame's score is the larger of the two", () => {
    expect(frameScore({ nsfw: 0.3, nsfl: 0.1 })).toBe(0.3);
    expect(frameScore({ nsfw: 0.1, nsfl: 0.4 })).toBe(0.4);
  });
});
