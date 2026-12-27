import type { SlideBackgroundId, SlideItem } from '@citizenrun/shared/slide';

import type { ChosenTag } from '../view-models/slide-draft';

// What the post studio opens with when something else of the app asks for a post: a slide that is
// made already. Whoever asks says so here and then opens Create, which takes it once.

export type StudioStart = {
  /** What the layers lie on. */
  background: SlideBackgroundId;
  /** Texts and stickers, back to front. */
  layers: readonly SlideItem[];
  /** The tag the post starts with. */
  tag: ChosenTag | null;
};

let waiting: StudioStart | null = null;

/** The next post starts with this slide and this tag. Open Create after it. */
export function startStudioWith(start: StudioStart): void {
  waiting = start;
}

/** True while a slide waits to be opened. */
export function hasStudioStart(): boolean {
  return waiting !== null;
}

/** The slide that waits, which then waits no more. */
export function takeStudioStart(): StudioStart | null {
  const start = waiting;
  waiting = null;
  return start;
}
