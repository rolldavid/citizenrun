import type { fitBox, freeSpot } from '@citizenrun/cards/slide';

// The layout of slides and its width tables load on demand, with the first slide that is edited: a
// page that only reads posts never loads them.

export type SlideKit = { fitBox: typeof fitBox; freeSpot: typeof freeSpot };

let kit: SlideKit | null = null;
let loading: Promise<void> | null = null;

/** The kit once it has loaded; null until then. */
export function slideKit(): SlideKit | null {
  return kit;
}

/** Loads the kit once. A failed load may be tried again, and leaves boxes at the size they were set. */
export function loadSlideKit(): Promise<void> {
  loading ??= import('@citizenrun/cards/slide').then(
    (loaded) => {
      kit = loaded;
    },
    () => {
      loading = null;
    },
  );
  return loading;
}
