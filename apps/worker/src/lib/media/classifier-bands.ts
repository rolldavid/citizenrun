import type { ClassifierScores } from './classifier.ts';
import { T_HIGH, T_LOW } from './classifier-thresholds.ts';

// The bands of D-279 (TC-20, D-498). The comparisons are exactly `>=` and `<`; nothing rounds a score.

export type ImageBand = 'pass' | 'ai_review' | 'admin_only';
export type VideoBand = 'pass' | 'admin_only';

/** pass: nsfw < T_LOW and nsfl < T_LOW. admin_only: nsfw >= T_LOW, or nsfl >= T_HIGH. ai_review: nsfw < T_LOW and T_LOW <= nsfl < T_HIGH. */
export function imageBand(scores: ClassifierScores): ImageBand {
  if (scores.nsfw >= T_LOW || scores.nsfl >= T_HIGH) {
    return 'admin_only';
  }
  if (scores.nsfl >= T_LOW) {
    return 'ai_review';
  }
  return 'pass';
}

/** A frame's score: the larger of its two scores (TC-20). */
export function frameScore(scores: ClassifierScores): number {
  return Math.max(scores.nsfw, scores.nsfl);
}

/** admin_only when any frame score >= T_HIGH or two or more are >= T_LOW; otherwise pass. The frames include the poster. */
export function videoBand(frames: readonly ClassifierScores[]): VideoBand {
  let overLow = 0;
  for (const frame of frames) {
    const score = frameScore(frame);
    if (score >= T_HIGH) {
      return 'admin_only';
    }
    if (score >= T_LOW) {
      overLow += 1;
    }
  }
  return overLow >= 2 ? 'admin_only' : 'pass';
}

/** The flag label of a held image: nsfw when nsfw >= T_LOW, else nsfl (J-media.process). */
export function holdLabel(scores: ClassifierScores): 'nsfw' | 'nsfl' {
  return scores.nsfw >= T_LOW ? 'nsfw' : 'nsfl';
}
