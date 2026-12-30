import { useEffect, useRef, useState } from 'react';

import { focusedNow, openerNow } from '@/lib/opener';
import type { FocusTarget } from '@/lib/opener';

/**
 * Gives the focus back to what opened a screen when the screen leaves (DS-focus, 06a section 8.2):
 * the element that had the focus as the screen was first drawn, the cell or the link it was opened
 * from. A screen that opens as a layer over a page (the post's dialog at expanded) takes the focus
 * to its own heading while it loads, so the layer drawn after that has no note of the opener, and
 * closing it would leave the focus on nothing. Once the screen has gone, and only where the focus
 * is then on nothing and the opener is still on the page, the opener has it again. A phone has no
 * document: its screen reader goes back to the screen it is shown.
 */
export function useFocusBackOnLeave(): void {
  const [opener] = useState(openerNow);
  useEffect(() => {
    if (opener === null) return undefined;
    return () => {
      // After every layer the screen held has let go of the focus, as the page settles.
      setTimeout(() => {
        if (opener.isConnected && focusedNow() === null) opener.focus();
      }, 0);
    };
  }, [opener]);
}

/**
 * The same for a layer that what opened it may have left with: once the layer has gone, the first of
 * `ways` that can take the focus has it, unless something else took it. `ways` is read as the layer
 * is drawn. Called inside the layer, so that it leaves when the layer does.
 */
export function useFocusBackOnClose(ways: () => readonly FocusTarget[]): void {
  const [back] = useState(ways);
  useEffect(
    () => () => {
      setTimeout(() => {
        for (const way of back) {
          if (focusedNow() !== null) return;
          if (way.isConnected) way.focus();
        }
      }, 0);
    },
    [back],
  );
}

/**
 * The same from the side of the page underneath, for one that opens screens which give nothing back:
 * once it is `inFront` again and the focus is on nothing, the control the screen over it was opened
 * from has the focus. A page that is seen for the first time takes none.
 */
export function useFocusBackOnReturn(inFront: boolean): void {
  const left = useRef<FocusTarget | null>(null);
  useEffect(() => {
    if (!inFront) return undefined;
    const opener = left.current;
    left.current = null;
    // Once the navigator has let the page be reached again.
    const timer =
      opener === null
        ? null
        : setTimeout(() => {
            if (opener.isConnected && focusedNow() === null) opener.focus();
          }, 0);
    return () => {
      if (timer !== null) clearTimeout(timer);
      left.current = openerNow();
    };
  }, [inFront]);
}
