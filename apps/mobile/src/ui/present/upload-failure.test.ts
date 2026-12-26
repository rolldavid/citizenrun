import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import { uploadFailureText } from './upload-failure';
import type { UploadFailureCode } from './upload-failure';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const CODES: readonly UploadFailureCode[] = [
  'too_many_photos',
  'photos_or_video',
  'photos_blocked',
  'camera_denied',
  'camera_blocked',
  'camera_failed',
  'unsupported_format',
  'photo_too_large',
  'video_too_long',
  'video_too_large',
  'prepare_failed',
  'upload_failed',
  'posting_paused',
  'uploads_paused',
  'web_video_paused',
  'daily_limit_reached',
  'links_not_allowed',
  'tag_not_allowed',
  'account_suspended',
  'rate_limited',
  'generic',
];

describe('uploadFailureText', () => {
  it('every failure has a sentence', () => {
    const sentences = CODES.map((code) => uploadFailureText(code, t));
    for (const [at, sentence] of sentences.entries()) {
      const code = CODES[at] ?? '';
      expect(sentence.trim(), code).not.toBe('');
      // A sentence, never the key it was looked up by or a slot left unfilled.
      expect(sentence, code).not.toMatch(/^(?:common|errors):|\{\{/u);
      expect(sentence, code).toMatch(/[.…]$/u);
    }
    // Each failure reads its own sentence.
    expect(new Set(sentences).size).toBe(CODES.length);
  });

  it('a failure of the device reads the device sentence, a refusal its error sentence', () => {
    expect(uploadFailureText('upload_failed', t)).toBe("The upload didn't finish.");
    expect(uploadFailureText('too_many_photos', t)).toBe(
      'You can post up to 10 photos. We kept the first 10.',
    );
    expect(uploadFailureText('camera_blocked', t)).toBe(
      'Camera access is off for this app. Turn it on in Settings.',
    );
    expect(uploadFailureText('camera_failed', t)).toBe(
      "We couldn't use the camera. Choose a photo or video you already have.",
    );
    expect(uploadFailureText('links_not_allowed', t)).toBe("New accounts can't include links yet.");
    expect(uploadFailureText('tag_not_allowed', t)).toBe("You can't tag that account.");
    expect(uploadFailureText('generic', t)).toBe('Something went wrong. Try again.');
  });
});
