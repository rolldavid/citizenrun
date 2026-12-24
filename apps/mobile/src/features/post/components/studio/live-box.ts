import { useMemo } from 'react';
import { useSharedValue } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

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
};

export function useLiveBox(): LiveBox {
  const id = useSharedValue<string | null>(null);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const turn = useSharedValue(0);
  const scale = useSharedValue(1);
  return useMemo(() => ({ id, x, y, turn, scale }), [id, x, y, turn, scale]);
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
