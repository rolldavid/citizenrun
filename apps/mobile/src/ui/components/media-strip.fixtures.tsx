import type { ColorToken } from '@/ui/tokens';

import {
  FIXTURE_PHOTO_16X9,
  FIXTURE_PHOTO_1X1,
  FIXTURE_PHOTO_4X5,
  FIXTURE_PHOTO_9X16,
} from './__fixtures__/media';
import type { MediaStripProps } from './media-strip';
import type { InteractionPreviewState } from './pressable';

type Item = MediaStripProps['items'][number];

const press = (): void => undefined;

/** The four synthetic pictures, taken in turn. */
const PICTURES = [
  FIXTURE_PHOTO_4X5,
  FIXTURE_PHOTO_1X1,
  FIXTURE_PHOTO_16X9,
  FIXTURE_PHOTO_9X16,
] as const;

/** `count` chosen photos, each named by its place: "Photo 2 of 4". */
function photos(count: number): readonly Item[] {
  return Array.from({ length: count }, (_, at): Item => {
    const picture = PICTURES[at % PICTURES.length] ?? FIXTURE_PHOTO_4X5;
    return {
      id: `photo-${String(at + 1)}`,
      uri: picture.url,
      label: `Photo ${String(at + 1)} of ${String(count)}`,
    };
  });
}

const BASE = {
  onSelect: press,
  onRemove: press,
  onAdd: press,
  addLabel: 'Add photos',
} as const;

export const STATES = {
  one: {
    ...BASE,
    items: photos(1),
    selectedId: 'photo-1',
    removeLabel: 'Remove photo 1',
    testID: 'gallery.media-strip-one',
  },
  many: {
    ...BASE,
    items: photos(4),
    selectedId: 'photo-2',
    removeLabel: 'Remove photo 2',
    testID: 'gallery.media-strip-many',
  },
  // The most a post holds: nothing more may be added, so the add cell is not drawn.
  full: {
    ...BASE,
    items: photos(10),
    selectedId: 'photo-10',
    onAdd: null,
    removeLabel: 'Remove photo 10',
    testID: 'gallery.media-strip-full',
  },
  // Names are read aloud and the remove button is drawn: neither is cut.
  longLabels: {
    ...BASE,
    items: photos(3).map((item, at) => ({
      ...item,
      label: `Photo ${String(at + 1)} of 3, taken at the Mill Road meeting of the county board`,
    })),
    selectedId: 'photo-3',
    addLabel: 'Add more photos from this phone or take a new photo',
    removeLabel: 'Remove photo 3, taken at the Mill Road meeting of the county board',
    testID: 'gallery.media-strip-long-labels',
  },
} as const satisfies Readonly<Record<string, MediaStripProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
