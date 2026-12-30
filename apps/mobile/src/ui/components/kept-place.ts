import type { FlashListRef } from '@shopify/flash-list';
import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';

import { space } from '@/ui/tokens';

import { isElement } from './focus-rest';

// A thread is read in both directions, so items come and go before those on screen. The library keeps
// the first item in view where it is, but it counts the height of an item it has not measured again
// by its number, and what stands over the first item not at all. Here the item in the middle of the
// view is held in its place, whatever changes above it.

/** An item in view, how far under the list's top edge it starts, and the room over the first item. */
type Held = { key: string; under: number; over: number };

/** Less than this is the list still moving under a finger, not a place that was lost. */
const SLACK = space.x2;
/** On a phone, a list that has moved within this time may still be moving, and is left alone. */
const RESTS_AFTER_MS = 100;

export type KeptPlace = {
  /** Reads what is in view: at every scroll. */
  look: () => void;
  /** Puts the item back that was in view, once the library has laid out what changed. */
  settle: () => void;
};

/** Where the list stands: the page says it at once, a phone with its last scroll. */
function offsetOf<T>(list: FlashListRef<T>): number {
  const host: unknown = list.getScrollableNode();
  return isElement(host) ? host.scrollTop : list.getAbsoluteLastScrollOffset();
}

/** `isOn` is true for a thread that is drawn. `isHeld` says no where there is nothing to hold: at its end the list follows its last item. */
export function useKeptPlace<T>(
  listRef: RefObject<FlashListRef<T> | null>,
  items: readonly T[],
  keyOf: (item: T) => string,
  isOn: boolean,
  isHeld: () => boolean,
): KeptPlace {
  const place = useRef<Held | null>(null);
  const drawn = useRef(items);
  const changed = useRef(false);
  const movedAt = useRef(0);
  const frame = useRef(0);
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
    },
    [],
  );

  const look = useCallback((): void => {
    const list = isOn ? listRef.current : null;
    movedAt.current = performance.now();
    changed.current = false;
    place.current = null;
    if (list === null) return;
    const { startIndex, endIndex } = list.computeVisibleIndices();
    const index = Math.floor((startIndex + endIndex) / 2);
    const item = drawn.current[index];
    const layout = list.getLayout(index);
    if (item === undefined || layout === undefined) return;
    const over = list.getFirstItemOffset();
    place.current = { key: keyOf(item), under: layout.y + over - offsetOf(list), over };
  }, [isOn, listRef, keyOf]);
  // The library tells of no scroll for a moment after it has moved the list itself.
  useEffect(() => {
    const host: unknown = isOn ? listRef.current?.getScrollableNode() : null;
    if (!isElement(host)) return undefined;
    host.addEventListener('scroll', look, { passive: true });
    return () => {
      host.removeEventListener('scroll', look);
    };
  }, [isOn, listRef, look]);
  // What changed is measured over a few layouts; after them the place is let be.
  const begin = useCallback((): void => {
    changed.current = true;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      frame.current = requestAnimationFrame(look);
    });
  }, [look]);
  // The library may lay the items out after this, or have done so before.
  useEffect(() => {
    if (drawn.current === items) return;
    drawn.current = items;
    begin();
  }, [items, begin]);
  const settle = (): void => {
    const list = listRef.current;
    const held = place.current;
    if (!isOn || list === null || held === null || !isHeld()) return;
    const over = list.getFirstItemOffset();
    if (!changed.current && drawn.current === items && over === held.over) return;
    if (!changed.current) begin();
    const index = items.findIndex((item) => keyOf(item) === held.key);
    const layout = index === -1 ? undefined : list.getLayout(index);
    if (layout === undefined) return;
    const isPage = isElement(list.getScrollableNode());
    if (!isPage && performance.now() - movedAt.current < RESTS_AFTER_MS) return;
    const offset = Math.max(0, layout.y + over - held.under);
    if (Math.abs(offset - offsetOf(list)) < SLACK) return;
    list.scrollToOffset({ offset, animated: false });
  };
  return { look, settle };
}
