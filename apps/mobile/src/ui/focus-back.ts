import { useEffect, useState } from 'react';

import { focusedNow, openerNow } from '@/lib/opener';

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
