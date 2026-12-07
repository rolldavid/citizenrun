import type { ColorToken } from '@/ui/tokens';

import { FIXTURE_PHOTO_4X5, FIXTURE_PHOTO_9X16 } from './__fixtures__/media';
import type { HeldMediaProps } from './held-media';
import type { InteractionPreviewState } from './pressable';

const reveal = (): void => undefined;

/** A fixture picture as the held item of an admin page names it. */
function held(picture: {
  key: string;
  url: string;
  width: number | null;
  height: number | null;
}): HeldMediaProps['image'] {
  return { key: picture.key, url: picture.url, width: picture.width, height: picture.height };
}

const WORDS = {
  coverText: 'Held for review. This may be disturbing.',
  showLabel: 'Show',
  hideLabel: 'Hide',
  onReveal: reveal,
} as const;

export const STATES = {
  blurred: {
    image: held(FIXTURE_PHOTO_4X5),
    blurred: true,
    ...WORDS,
    testID: 'gallery.held-media-blurred',
  },
  // A picture that is not marked: as it is, with nothing to press.
  notBlurred: {
    image: held(FIXTURE_PHOTO_4X5),
    blurred: false,
    ...WORDS,
    testID: 'gallery.held-media-not-blurred',
  },
  blurredTall: {
    image: held(FIXTURE_PHOTO_9X16),
    blurred: true,
    ...WORDS,
    testID: 'gallery.held-media-blurred-tall',
  },
  // A picture whose size is not known stands in a square box.
  blurredUnknownSize: {
    image: {
      ...held(FIXTURE_PHOTO_4X5),
      key: 'fixture-held-unknown-size',
      width: null,
      height: null,
    },
    blurred: true,
    ...WORDS,
    testID: 'gallery.held-media-blurred-unknown-size',
  },
  // 200 characters of cover text: the notice grows and stays inside the box.
  longCoverText: {
    image: held(FIXTURE_PHOTO_4X5),
    blurred: true,
    ...WORDS,
    coverText:
      'Held for review after 3 reports from people in Wren County. It may show an injury or a threat. Open it only when you are ready to decide, and hide it again before you leave this page for another item.',
    testID: 'gallery.held-media-long-cover-text',
  },
} as const satisfies Readonly<Record<string, HeldMediaProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
