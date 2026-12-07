import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_PHOTO_1X1, FIXTURE_PHOTO_4X5, FIXTURE_PHOTO_9X16 } from './__fixtures__/media';
import type { MediaCarouselProps } from './media-carousel';
import type { InteractionPreviewState } from './pressable';

type Item = MediaCarouselProps['items'][number];

// Dana Okafor is one of the invented people of the reference mockups.
const ALT = 'Photo by Dana Okafor';

/** One photo of a post, under a key of its own, named as the post's caller names it. */
function photo(picture: Omit<Item, 'alt'>, key: string, alt: string = ALT): Item {
  return { ...picture, key, alt };
}

/** A 4:5 photo, a square one, then a 4:5 one. */
const THREE: readonly Item[] = [
  photo(FIXTURE_PHOTO_4X5, 'fixture-three-1', 'Photo 1 of 3 by Dana Okafor'),
  photo(FIXTURE_PHOTO_1X1, 'fixture-three-2', 'Photo 2 of 3 by Dana Okafor'),
  photo(FIXTURE_PHOTO_4X5, 'fixture-three-3', 'Photo 3 of 3 by Dana Okafor'),
];

/** The most photos a post holds. */
const TEN: readonly Item[] = Array.from({ length: 10 }, (_, at) =>
  photo(
    at % 2 === 0 ? FIXTURE_PHOTO_4X5 : FIXTURE_PHOTO_1X1,
    `fixture-ten-${String(at + 1)}`,
    `Photo ${String(at + 1)} of 10 by Dana Okafor`,
  ),
);

export const STATES = {
  // One photo: no counter and no pager.
  one: {
    items: [photo(FIXTURE_PHOTO_4X5, 'fixture-one')],
    testID: 'gallery.media-carousel-one',
  },
  three: { items: THREE, testID: 'gallery.media-carousel-three' },
  // A square photo stands whole at the middle of the box, with the well above and below it.
  square: {
    items: [photo(FIXTURE_PHOTO_1X1, 'fixture-square')],
    testID: 'gallery.media-carousel-square',
  },
  ten: { items: TEN, testID: 'gallery.media-carousel-ten' },
  startAtSecond: { items: THREE, index: 1, testID: 'gallery.media-carousel-start-at-second' },
  // No BlurHash: the box waits on the well.
  noBlurhash: {
    items: [photo(FIXTURE_PHOTO_9X16, 'fixture-no-blurhash')],
    testID: 'gallery.media-carousel-no-blurhash',
  },
  // The list names the photos that come next, and they are fetched ahead.
  prefetching: {
    items: THREE,
    prefetch: [FIXTURE_PHOTO_4X5.url, FIXTURE_PHOTO_1X1.url, FIXTURE_PHOTO_9X16.url],
    testID: 'gallery.media-carousel-prefetching',
  },
} as const satisfies Readonly<Record<string, MediaCarouselProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
