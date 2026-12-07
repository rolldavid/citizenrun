import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_PHOTO_16X9, FIXTURE_PHOTO_4X5, FIXTURE_PHOTO_9X16 } from './__fixtures__/media';
import type { CropperProps } from './cropper';
import type { InteractionPreviewState } from './pressable';

const change = (): void => undefined;

/** A fixture picture as the cropper takes it: its address and its size in pixels. */
function imageOf(picture: { url: string; width: number; height: number }): CropperProps['image'] {
  return { uri: picture.url, width: picture.width, height: picture.height };
}

const BASE = {
  image: imageOf(FIXTURE_PHOTO_4X5),
  onRatioChange: change,
  onChange: change,
} as const;

export const STATES = {
  // A 4:5 photo under the square frame: the scrim covers what is above and below it.
  square: { ...BASE, ratio: 'square', testID: 'gallery.cropper-square' },
  // The same photo under the 4:5 frame, which is the whole stage.
  portrait: { ...BASE, ratio: 'portrait', testID: 'gallery.cropper-portrait' },
  wide: {
    ...BASE,
    image: imageOf(FIXTURE_PHOTO_16X9),
    ratio: 'square',
    testID: 'gallery.cropper-wide',
  },
  tall: {
    ...BASE,
    image: imageOf(FIXTURE_PHOTO_9X16),
    ratio: 'portrait',
    testID: 'gallery.cropper-tall',
  },
  // An earlier crop comes back: the lower right quarter of the photo, at twice the size.
  restored: {
    ...BASE,
    ratio: 'portrait',
    initialCrop: {
      x: FIXTURE_PHOTO_4X5.width / 2,
      y: FIXTURE_PHOTO_4X5.height / 2,
      width: FIXTURE_PHOTO_4X5.width / 2,
      height: FIXTURE_PHOTO_4X5.height / 2,
    },
    testID: 'gallery.cropper-restored',
  },
} as const satisfies Readonly<Record<string, CropperProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
