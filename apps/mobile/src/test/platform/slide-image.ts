import type { SlideFontId } from '@citizenrun/shared/slide';

import type { SlideImageModule, SlideImageOutcome } from '@/platform/slide-image/types';

/** Never the words: a test log cannot hold a typed text. */
export type SlideImageFakeCall =
  | { op: 'loadFonts'; fonts: readonly SlideFontId[] }
  | { op: 'render'; boxes: number; photo: boolean }
  | { op: 'release' };

const HEIGHTS = { square: 1080, portrait: 1350 } as const;

const calls: SlideImageFakeCall[] = [];
const outcomes: SlideImageOutcome[] = [];
let serial = 0;

export const slideImage: SlideImageModule = {
  loadFonts: (fonts) => {
    calls.push({ op: 'loadFonts', fonts });
    return Promise.resolve();
  },
  render: (design, photoUri) => {
    calls.push({ op: 'render', boxes: design.boxes.length, photo: photoUri !== null });
    serial += 1;
    const image = {
      uri: `file:///fixture/slide-${String(serial)}.png`,
      width: 1080,
      height: HEIGHTS[design.ratio],
    };
    return Promise.resolve(outcomes.shift() ?? { kind: 'ready', image });
  },
  release: () => {
    calls.push({ op: 'release' });
  },
  lift: () => 0,
  Host: () => null,
};

export const slideImageFake = {
  calls: calls as readonly SlideImageFakeCall[],
  /** Queues the answer of the next render; an empty queue answers a drawn slide. */
  scriptRender: (outcome: SlideImageOutcome): void => {
    outcomes.push(outcome);
  },
  reset: (): void => {
    calls.length = 0;
    outcomes.length = 0;
    serial = 0;
  },
};
