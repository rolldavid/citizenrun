import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { UploadProgressProps } from './upload-progress';

/** The bytes of three photos: a fixture size. */
const THREE_PHOTOS = 30_000_000;

export const STATES = {
  starting: { value: 0, max: THREE_PHOTOS, text: 'Uploading 1 of 3' },
  midway: { value: 14_000_000, max: THREE_PHOTOS, text: 'Uploading 2 of 3' },
  // A video is made smaller on the phone before it is sent: a share of the work, not bytes.
  preparingVideo: { value: 0.4, max: 1, text: 'Preparing your video…' },
  almostDone: { value: 29_900_000, max: THREE_PHOTOS, text: 'Uploading 3 of 3' },
  // 120 characters: the sentence wraps under the bar.
  longText: {
    value: 14_000_000,
    max: THREE_PHOTOS,
    text: 'Uploading photo 2 of 3 from the Mill Road meeting at the county board room, which may take a bit longer on this network.',
  },
} as const satisfies Readonly<Record<string, UploadProgressProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
