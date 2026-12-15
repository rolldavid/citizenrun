import { useEffect, useState } from 'react';

/** What the web's element of the page has; a phone has no document and no element. */
type FocusTarget = { focus: () => void; isConnected: boolean };

/** The page's document on the web; null on a phone. */
function pageDocument(): Document | null {
  const held: { document?: Document } = globalThis;
  return held.document ?? null;
}

/** The element that has the focus now, or null where nothing has it or there is no page. */
function focusedNow(): FocusTarget | null {
  const page = pageDocument();
  const active = page?.activeElement ?? null;
  if (page === null || active === null || active === page.body) return null;
  return active instanceof HTMLElement ? active : null;
}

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
  const [opener] = useState(focusedNow);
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
