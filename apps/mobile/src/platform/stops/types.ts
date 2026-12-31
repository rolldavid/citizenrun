import type { ReactNode, RefObject } from 'react';
import type { ScrollViewInstance, ScrollViewProps } from 'react-native';

/** The steps of a page that is read one at a time; lengths in points of the scroll. */
export type StopPlaces = {
  /** Where each step stands whole, from the first to the last. */
  at: readonly number[];
  /** From where each step after the first is the one that stands, on the way down and on the way up. */
  down: readonly number[];
  up: readonly number[];
};

export interface Stops {
  /**
   * One flick of the page leads to the next step and rests there. Without `places` the page scrolls
   * freely. `props` belong on the scroll view, `marks` at the start of what is in it.
   */
  useStops(
    scroll: RefObject<ScrollViewInstance | null>,
    places: StopPlaces | null,
  ): {
    props: Pick<
      ScrollViewProps,
      | 'snapToOffsets'
      | 'snapToEnd'
      | 'disableIntervalMomentum'
      | 'onScrollBeginDrag'
      | 'onScrollEndDrag'
      | 'style'
    >;
    marks: ReactNode;
  };
}
