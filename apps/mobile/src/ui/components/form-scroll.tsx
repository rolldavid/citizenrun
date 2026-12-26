import { useCallback, useEffect, useRef } from 'react';
import type { JSX, Ref } from 'react';
import { Keyboard, ScrollView } from 'react-native';
import type { FocusEvent, HostInstance, ScrollViewInstance, ScrollViewProps } from 'react-native';

import { useReducedMotion } from '@/ui/motion';
import { placeInScroll } from '@/ui/place-in-scroll';
import { space } from '@/ui/tokens';

/** The room kept over and under a field, which takes in the frame drawn round its text. */
const ROOM = space.x6;

/**
 * Whether this system says that its keyboard is about to open. An iPhone does, and leaves the field
 * where it is. Android says it only afterwards and brings the field into view by itself, and a
 * browser says nothing and does the same: neither is scrolled a second time.
 */
let announces = false;

// A focus goes up through a sheet or an area to the page it was opened from, which is not to move.
const taken = new WeakSet<FocusEvent>();

/** Keeps a focus inside a layer over the page from moving the page. */
export function keepFocusHere(event: FocusEvent): void {
  taken.add(event);
}

/**
 * A scroll area that holds a form. Over an on-screen keyboard the field with the focus comes into
 * view: as the keyboard opens, as the focus moves on, and as the field grows with its text. A field
 * in view stays where it is, and so does a page a person has scrolled since.
 */
export function FormScroll({
  ref,
  onFocus,
  onBlur,
  onLayout,
  onContentSizeChange,
  onScrollBeginDrag,
  ...props
}: ScrollViewProps & { ref?: Ref<ScrollViewInstance> }): JSX.Element {
  const area = useRef<ScrollViewInstance | null>(null);
  const field = useRef<HostInstance | null>(null);
  const keyboardUp = useRef(false);
  const scrolledSince = useRef(false);
  const grown = useRef(false);
  const reducedMotion = useReducedMotion();

  const attach = useCallback(
    (node: ScrollViewInstance | null): void => {
      area.current = node;
      if (typeof ref === 'function') ref(node);
      else if (ref !== undefined && ref !== null) ref.current = node;
    },
    [ref],
  );

  const show = useCallback((): void => {
    const scroller = area.current;
    const control = field.current;
    if (!keyboardUp.current || scrolledSince.current) return;
    if (scroller === null || control === null) return;
    placeInScroll(control, scroller, ({ offset, height, top, tall }) => {
      const over = Math.min(0, top - ROOM);
      const under = Math.max(0, top + tall + ROOM - height);
      // Of a field too tall for the room, its end shows once it has grown, and its start before.
      // One that fills the room stays, since the text that was tapped is in it.
      const fits = tall + 2 * ROOM <= height;
      const fills = top <= 0 && top + tall >= height;
      const by = fits || grown.current ? (under === 0 ? over : under) : fills ? 0 : top - ROOM;
      const y = Math.max(0, offset + by);
      if (y !== offset) scroller.scrollTo({ y, animated: !reducedMotion });
    });
  }, [reducedMotion]);

  const latest = useRef(show);
  useEffect(() => {
    latest.current = show;
  }, [show]);
  useEffect(() => {
    // The keyboard of the step before may still be up.
    keyboardUp.current = announces && Keyboard.isVisible();
    const subscriptions = [
      Keyboard.addListener('keyboardWillShow', () => {
        announces = true;
        if (!keyboardUp.current) scrolledSince.current = false;
        keyboardUp.current = true;
      }),
      // Where the area kept its height, nothing else says that the keyboard now stands over it.
      Keyboard.addListener('keyboardDidShow', () => {
        latest.current();
      }),
      Keyboard.addListener('keyboardWillHide', () => {
        keyboardUp.current = false;
      }),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.remove();
    };
  }, []);

  return (
    <ScrollView
      {...props}
      showsVerticalScrollIndicator={false}
      ref={attach}
      onFocus={(event) => {
        onFocus?.(event);
        const control = event.target;
        if (taken.has(event) || control === event.currentTarget) return;
        keepFocusHere(event);
        if (control === undefined || typeof control === 'number') return;
        field.current = control;
        scrolledSince.current = false;
        grown.current = false;
        show();
      }}
      onBlur={(event) => {
        onBlur?.(event);
        if (event.target === field.current) field.current = null;
      }}
      // The room the keyboard leaves: it is laid out as the keyboard starts to move.
      onLayout={(event) => {
        onLayout?.(event);
        show();
      }}
      onContentSizeChange={(width, height) => {
        onContentSizeChange?.(width, height);
        if (field.current !== null && keyboardUp.current) grown.current = true;
        show();
      }}
      onScrollBeginDrag={(event) => {
        onScrollBeginDrag?.(event);
        scrolledSince.current = true;
      }}
    />
  );
}
