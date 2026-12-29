import type { JobContext } from '../../context.ts';
import { RetryableJobError } from '../../jobs/types.ts';
import { ClassifierError } from './classifier.ts';
import type { ClassifierScores } from './classifier.ts';
import type { MediaFailureReason, MediaHold, PostMediaTarget } from './post-media.ts';

// What the photo and the video steps of a post medium share, before and after the post exists.

export type PostUpload = NonNullable<PostMediaTarget['upload']>;

/** The upload a medium comes from, who the medium belongs to and what the upload was made for. */
export type MediaSource = { upload: PostUpload | null; ownerId: string; purpose?: 'post' | 'chat' };

/** Called between two steps: it keeps the job alive, and throws when the file is not wanted any more. */
export type NextStep = () => Promise<void>;

export type MediaBand = 'pass' | 'ai_review' | 'admin_only' | 'blocklist_near';
export type Screened = { band: MediaBand; hold: MediaHold | null; scores: ClassifierScores | null };

// D-249: derivatives never change under their key.
export const DERIVATIVE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/** A failure no retry can fix: the post fails (photo step 13) and the job returns. */
export class MediaRefused extends Error {
  override readonly name = 'MediaRefused';
  readonly reason: MediaFailureReason;

  constructor(reason: MediaFailureReason) {
    super(reason);
    this.reason = reason;
  }
}

/** How far one attempt got. */
export type Progress = {
  /** The medium's row and the post decision are committed: nothing is left to fail. */
  recorded: boolean;
  /** The classifier failed on the last attempt and the medium is held for it (CTL-59). */
  classifierHeld: boolean;
};

/** The screen of a post's medium; a classifier that fails is tried again, and at last holds it. */
export async function screenOrHold(
  ctx: JobContext,
  progress: Progress,
  screen: () => Promise<Screened>,
): Promise<Screened> {
  try {
    return await screen();
  } catch (error) {
    if (!(error instanceof ClassifierError) || ctx.signal.aborted) {
      throw error;
    }
    if (!ctx.job.isFinalAttempt) {
      throw new RetryableJobError('classifier');
    }
    // CTL-59: never published unscored; held for the admin, and the job still reaches ops.dead.
    progress.classifierHeld = true;
    return {
      band: 'admin_only',
      hold: { source: 'image', label: 'classifier_error', blurred: true },
      scores: null,
    };
  }
}
