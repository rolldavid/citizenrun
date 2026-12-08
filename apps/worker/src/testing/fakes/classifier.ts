import sharp from 'sharp';
import { ClassifierError } from '../../lib/media/classifier.ts';
import type { ClassifierScores, ImageClassifier } from '../../lib/media/classifier.ts';

/** One `score` call as the fake saw it: the number of images and each image's size. */
export type FakeClassifierCall = {
  count: number;
  sizes: { width: number; height: number }[];
};

// A pass, so a test that does not care about the band gets one.
const PASS: ClassifierScores = { nsfw: 0.01, nsfl: 0.01 };

/**
 * The image classifier in tests (TEST-fake-classifier). Answers each call with the next scripted
 * answer, else the default; records each call's image count and sizes. It never loads a model.
 */
export class FakeClassifier implements ImageClassifier {
  readonly calls: FakeClassifierCall[] = [];
  private fallback: ClassifierScores = PASS;
  private readonly scripted: (ClassifierScores | readonly ClassifierScores[])[] = [];
  private failures = 0;
  private failing = false;

  /** The answer of every call with nothing scripted. */
  setDefault(scores: ClassifierScores): void {
    this.fallback = { ...scores };
  }

  /** The answer of the next unscripted call: one value for every image, or one per image index, the last repeated. */
  next(scores: ClassifierScores | readonly ClassifierScores[]): void {
    this.scripted.push(scores);
  }

  /** The next call throws ClassifierError. */
  failNext(): void {
    this.failures += 1;
  }

  /** Every call from now on throws ClassifierError. */
  failAlways(): void {
    this.failing = true;
  }

  async score(images: readonly Uint8Array[], signal?: AbortSignal): Promise<ClassifierScores[]> {
    if (signal?.aborted === true) {
      throw new ClassifierError('aborted');
    }
    const sizes: { width: number; height: number }[] = [];
    for (const bytes of images) {
      try {
        const { width, height } = await sharp(bytes).metadata();
        sizes.push({ width, height });
      } catch {
        // The real classifier cannot decode it either.
        throw new ClassifierError('scoring failed: Error');
      }
    }
    this.calls.push({ count: images.length, sizes });
    if (this.failing) {
      throw new ClassifierError('scoring failed: fixture');
    }
    if (this.failures > 0) {
      this.failures -= 1;
      throw new ClassifierError('scoring failed: fixture');
    }
    const answer = this.scripted.shift() ?? this.fallback;
    return images.map((_, index) => {
      if (!isList(answer)) {
        return { ...answer };
      }
      const value = answer[Math.min(index, answer.length - 1)] ?? this.fallback;
      return { ...value };
    });
  }
}

function isList(
  answer: ClassifierScores | readonly ClassifierScores[],
): answer is readonly ClassifierScores[] {
  return Array.isArray(answer);
}
