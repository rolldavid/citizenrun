import { useEffect, useRef } from 'react';
import type { GestureResponderEvent, ViewProps, ViewStyle } from 'react-native';
import { useAnimatedStyle } from 'react-native-reanimated';
import { isWorkletFunction, scheduleOnUI } from 'react-native-worklets';

import { useSettleValue } from '@/ui/motion';
import type { AnimatedStyle } from '@/ui/motion';

/** How far down a hand goes before the sheet comes with it. */
const DRAG_FROM = 4;
/** How far down a sheet goes by itself when it is let go. */
const LETS_GO = 160;
/** A flick, in points a millisecond, closes it from anywhere. */
const FLICK = 0.5;
/** How long a hand may rest before it lets go and still have flicked. */
const RESTS_MS = 80;

// The page under a finger here does not scroll: a web style that React Native's types leave out.
const HELD = { touchAction: 'none', userSelect: 'none' } as ViewStyle;

/** What C-Sheet draws and hears of a pull. */
export type SheetPull = {
  pulled: ViewProps;
  follows: AnimatedStyle;
  wasDrag: () => boolean;
};

type Hand = { from: number; last: number; at: number; speed: number };

/**
 * A sheet that is pulled down by its top: it follows the hand, goes when it is let go far enough
 * down or with a flick, and settles back otherwise. `pulled` goes on what a hand takes and `follows`
 * on the frame, whose own rise is a transition of its transform and stays so. A press that a drag
 * ends in is none: `wasDrag` says so.
 */
export function useSheetDrag({ open, onClose }: { open: boolean; onClose: () => void }): SheetPull {
  const { value: down, settle } = useSettleValue(0);
  const hand = useRef<Hand | null>(null);
  const dragged = useRef(false);
  const stands = useRef(open);
  useEffect(() => {
    stands.current = open;
    if (open) down.set(0);
  }, [down, open]);

  const begin = (event: GestureResponderEvent): void => {
    const { pageY, timestamp } = event.nativeEvent;
    dragged.current = false;
    hand.current = { from: pageY, last: pageY, at: timestamp, speed: 0 };
  };
  const move = (event: GestureResponderEvent): void => {
    const now = hand.current;
    if (now === null) return;
    const { pageY, timestamp } = event.nativeEvent;
    const passed = timestamp - now.at;
    const speed = passed > 0 ? (pageY - now.last) / passed : now.speed;
    hand.current = { ...now, last: pageY, at: timestamp, speed };
    down.set(Math.max(pageY - now.from, 0));
  };
  const release = (event: GestureResponderEvent): void => {
    const now = hand.current;
    hand.current = null;
    // The press a browser makes of the release comes before this runs.
    setTimeout(() => {
      dragged.current = false;
    }, 0);
    if (now === null) return;
    const gone = now.last - now.from;
    const speed = event.nativeEvent.timestamp - now.at > RESTS_MS ? 0 : now.speed;
    const back = (): void => {
      scheduleOnUI(settle, 0, 'snap');
    };
    if (gone <= 0 || (gone <= LETS_GO && speed <= FLICK)) {
      back();
      return;
    }
    onClose();
    // One that was asked to go and stays, because its owner keeps it, comes back up.
    requestAnimationFrame(() => {
      if (stands.current) back();
    });
  };
  const pulls = (event: GestureResponderEvent): boolean => {
    const now = hand.current;
    // Up as well as down: a pull that ends above its start is a pull too, and no press on Close.
    if (!open || now === null || Math.abs(event.nativeEvent.pageY - now.from) < DRAG_FROM) {
      return false;
    }
    dragged.current = true;
    return true;
  };

  const place = (): ViewStyle => {
    'worklet';
    return { top: down.get() };
  };
  const follows = useAnimatedStyle(place, isWorkletFunction(place) ? undefined : [down]);
  return {
    pulled: {
      style: HELD,
      // A mouse is off the grabber at its next move when it is fast: what it pressed keeps it.
      onPointerDown: (event) => {
        const { pointerId, pointerType } = event.nativeEvent;
        const pressed: unknown = event.target;
        if (pointerType !== 'mouse' || typeof pressed !== 'object' || pressed === null) return;
        if ('setPointerCapture' in pressed) (pressed as Element).setPointerCapture(pointerId);
      },
      onStartShouldSetResponderCapture: (event) => {
        begin(event);
        return false;
      },
      onMoveShouldSetResponderCapture: pulls,
      onResponderMove: move,
      onResponderRelease: release,
      onResponderTerminate: release,
      onResponderTerminationRequest: () => false,
    },
    follows,
    wasDrag: () => dragged.current,
  };
}
