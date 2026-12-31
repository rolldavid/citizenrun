import { useEffect, useState } from 'react';
import type { RefObject } from 'react';
import { StyleSheet, View } from 'react-native';
import type { ScrollViewInstance, ViewStyle } from 'react-native';

import { holdScroll, standingAt } from './held';
import type { StopPlaces, Stops } from './types';

/** What a browser knows of a style and React Native's types do not. */
const web = (style: Record<string, string>): ViewStyle => style;
const styles = StyleSheet.create({
  held: web({ scrollSnapType: 'y mandatory' }),
  mark: {
    position: 'absolute',
    left: 0,
    right: 0,
    ...web({ scrollSnapAlign: 'start', scrollSnapStop: 'always' }),
  },
});
const MARK = 'stops.mark';
/** What a line of a wheel is long, where a browser counts in lines. */
const LINE = 32;
/** A browser rounds where it is sent to; more than this is somebody else's scroll. */
const ROUNDED = 2;
/** A page that has not moved for this long stands. */
const STILL_MS = 200;

/** The browser's own stops hold a finger's flick; with a wheel they spring back or pass a step. */
const isTouched = (): boolean => window.matchMedia('(pointer: coarse)').matches;

function pointsOf(event: WheelEvent, page: number): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * LINE;
  return event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? event.deltaY * page : event.deltaY;
}

/** Leads a wheel's turn and a trackpad's flick to the next step. */
function holdWheel(node: HTMLElement, places: StopPlaces): () => void {
  const end = (): number => node.scrollHeight - node.clientHeight;
  const held = holdScroll(places, end, node.scrollTop);
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = (): void => {
    node.style.overflowY = '';
  };
  const follow = (): void => {
    if (Math.abs(node.scrollTop - held.at) > ROUNDED) held.moved(node.scrollTop);
  };
  const goOn = (time: number): void => {
    frame = 0;
    follow();
    const { isGoing } = held;
    held.frame(time);
    if (isGoing) node.scrollTop = held.at;
    if (held.isAwake) frame = requestAnimationFrame(goOn);
  };
  const onWheel = (event: WheelEvent): void => {
    // Two fingers that pinch, and a way to the side, are the browser's.
    if (event.ctrlKey || event.shiftKey) return;
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
    event.preventDefault();
    follow();
    const before = held.at;
    held.push(pointsOf(event, node.clientHeight), event.timeStamp);
    if (held.isAwake) frame ||= requestAnimationFrame(goOn);
    if (event.cancelable) {
      if (!held.isGoing) node.scrollTop = held.at;
      return;
    }
    // A busy Safari scrolls a whole gesture by itself; a page that cannot scroll lets go of it.
    if (!held.isGoing && held.at !== before) {
      held.moved(before);
      return;
    }
    node.style.overflowY = 'hidden';
    clearTimeout(timer);
    timer = setTimeout(release, STILL_MS);
  };
  const stop = (): void => {
    held.stop();
  };
  node.addEventListener('wheel', onWheel, { passive: false });
  node.addEventListener('scroll', follow, { passive: true });
  node.addEventListener('pointerdown', stop);
  window.addEventListener('keydown', stop);
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    release();
    node.removeEventListener('wheel', onWheel);
    node.removeEventListener('scroll', follow);
    node.removeEventListener('pointerdown', stop);
    window.removeEventListener('keydown', stop);
  };
}

/** While a finger moves the page only the steps beside the one that stands can hold it. */
function holdTouch(node: HTMLElement, places: StopPlaces): () => void {
  let at = node.scrollTop;
  let way: 1 | -1 = 1;
  let isDown = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const allow = (from: number | null): void => {
    node.querySelectorAll<HTMLElement>(`[data-testid="${MARK}"]`).forEach((mark, index) => {
      const isBeside = from === null || Math.abs(index - from) <= 1;
      mark.style.scrollSnapAlign = isBeside ? '' : 'none';
    });
  };
  const settle = (): void => {
    clearTimeout(timer);
    if (!isDown) {
      timer = setTimeout(() => {
        allow(null);
      }, STILL_MS);
    }
  };
  const onScroll = (): void => {
    if (node.scrollTop !== at) way = node.scrollTop > at ? 1 : -1;
    at = node.scrollTop;
    settle();
  };
  const onTouch = (event: TouchEvent): void => {
    isDown = event.touches.length > 0;
    // The first finger: a busy browser may have kept the end of the touch before to itself.
    if (event.type === 'touchstart' && event.touches.length === 1) {
      allow(standingAt(places, node.scrollTop, way));
    }
    settle();
  };
  const touches = ['touchstart', 'touchend', 'touchcancel'] as const;
  node.addEventListener('scroll', onScroll, { passive: true });
  for (const name of touches) node.addEventListener(name, onTouch, { passive: true });
  return () => {
    clearTimeout(timer);
    allow(null);
    node.removeEventListener('scroll', onScroll);
    for (const name of touches) node.removeEventListener(name, onTouch);
  };
}

const nodeOf = (scroll: RefObject<ScrollViewInstance | null>): HTMLElement | undefined =>
  scroll.current?.getScrollableNode() as unknown as HTMLElement | undefined;

export const stops: Stops = {
  useStops: (scroll, places) => {
    const [hasTouch] = useState(isTouched);
    useEffect(() => {
      const node = nodeOf(scroll);
      if (node === undefined || places === null) return undefined;
      return hasTouch ? holdTouch(node, places) : holdWheel(node, places);
    }, [scroll, places, hasTouch]);
    if (places === null || !hasTouch) return { props: {}, marks: null };
    return {
      props: { style: styles.held },
      marks: places.at.map((top) => (
        <View key={top} testID={MARK} style={[styles.mark, { top }]} />
      )),
    };
  },
};

export type * from './types';
