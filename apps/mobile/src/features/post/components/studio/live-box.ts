import { useMemo } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import { useSettleValue } from '@/ui/motion';
import type { SpringName } from '@/ui/motion';

/** Where the box under a hand is, on the thread that draws. The view-model hears of it at the end. */
export type LiveBox = {
  /** The box that is moved, sized or turned now; null while none is. */
  id: SharedValue<string | null>;
  /** Its centre, in points of the stage. */
  x: SharedValue<number>;
  y: SharedValue<number>;
  /** Degrees, clockwise. */
  turn: SharedValue<number>;
  /** The scale of its words. */
  scale: SharedValue<number>;
  /** The box that was last in a hand: two fingers that land beside it take it again. */
  last: SharedValue<string | null>;
  /** How much larger than it is that box is drawn while it is in the hand, which settles after. */
  lift: SharedValue<number>;
  /** From 0 to 1, how far it has gone into the bin under it, and where that stands. */
  sink: SharedValue<number>;
  binX: SharedValue<number>;
  binY: SharedValue<number>;
};

/** A box in the hand, and what brings its lift and its way into the bin to where they go. */
export type HeldBox = LiveBox & {
  settleLift: (to: number, spring: SpringName) => void;
  settleSink: (to: number, spring: SpringName) => void;
};

export function useLiveBox(): HeldBox {
  const id = useSharedValue<string | null>(null);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const turn = useSharedValue(0);
  const scale = useSharedValue(1);
  const last = useSharedValue<string | null>(null);
  const { value: lift, settle: settleLift } = useSettleValue(1);
  const { value: sink, settle: settleSink } = useSettleValue(0);
  const binX = useSharedValue(0);
  const binY = useSharedValue(0);
  return useMemo(
    () => ({ id, x, y, turn, scale, last, lift, settleLift, sink, settleSink, binX, binY }),
    [id, x, y, turn, scale, last, lift, settleLift, sink, settleSink, binX, binY],
  );
}

/** Where the photo under a hand is: how far it is enlarged and moved, in points of its frame. */
export type LivePhoto = {
  held: SharedValue<boolean>;
  zoom: SharedValue<number>;
  x: SharedValue<number>;
  y: SharedValue<number>;
};

export function useLivePhoto(): LivePhoto {
  const held = useSharedValue(false);
  const zoom = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  return useMemo(() => ({ held, zoom, x, y }), [held, zoom, x, y]);
}
