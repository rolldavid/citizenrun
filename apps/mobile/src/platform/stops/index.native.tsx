import { useMemo, useRef } from 'react';

import { standingAt } from './held';
import type { Stops } from './types';

export const stops: Stops = {
  useStops: (scroll, places) => {
    const drag = useRef<{ from: number; way: 1 | -1 }>({ from: 0, way: 1 });
    const props = useMemo(
      () =>
        places === null
          ? {}
          : {
              snapToOffsets: [...places.at],
              // Under the last stop the page may be a little longer.
              snapToEnd: false,
              disableIntervalMomentum: true,
              onScrollBeginDrag: ({ nativeEvent }: { nativeEvent: DragEnd }) => {
                const { y } = nativeEvent.contentOffset;
                drag.current.from = standingAt(places, y, drag.current.way);
              },
              onScrollEndDrag: ({ nativeEvent }: { nativeEvent: DragEnd }) => {
                const { y } = nativeEvent.contentOffset;
                const { from } = drag.current;
                const way = y >= (places.at[from] ?? 0) ? 1 : -1;
                drag.current.way = way;
                // A finger that has itself gone past the next stop would be led on to the one after it.
                const next = places.at[from + way];
                const isLast = places.at[from + 2 * way] === undefined;
                if (next === undefined || isLast || (y - next) * way <= 0) return;
                scroll.current?.scrollTo({ y: next, animated: true });
              },
            },
      [places, scroll],
    );
    return { props, marks: null };
  },
};

type DragEnd = { contentOffset: { y: number } };

export type * from './types';
