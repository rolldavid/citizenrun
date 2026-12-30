import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, JSX } from 'react';

import type { ShownCardProps } from './types';

const CARD_CLASS = 'os-landing__card';

type Kept = { drawing: Element; style: CSSProperties };

/** The card of the server's view as it stands, measured from the top of what the view scrolls. */
function cardOf(): Kept | null {
  const view = document.getElementById('os-hero');
  const card = view?.querySelector(`.${CARD_CLASS}`) ?? null;
  const drawing = card?.querySelector('svg') ?? null;
  if (view === null || card === null || drawing === null) return null;
  const { left, top, width, height } = card.getBoundingClientRect();
  if (width === 0) return null;
  const style: CSSProperties = {
    display: 'block',
    position: 'absolute',
    margin: 0,
    left,
    top: top - view.getBoundingClientRect().top + view.scrollTop,
    width,
    height,
  };
  // A copy: the view keeps its own until it goes.
  return { drawing: drawing.cloneNode(true) as Element, style };
}

/**
 * Web: the card that the server's view shows already, drawn at once in the same place, so it stands
 * until the app's own does. Nothing on a page without one, and in a window that has become another.
 */
export function ShownCard({ windowWidth }: ShownCardProps): JSX.Element | null {
  const [kept] = useState(cardOf);
  const [firstWidth] = useState(windowWidth);
  const place = useRef<HTMLDivElement>(null);
  const isShown = kept !== null && firstWidth === windowWidth;
  useLayoutEffect(() => {
    if (isShown) place.current?.replaceChildren(kept.drawing);
  }, [isShown, kept]);
  return isShown ? (
    <div ref={place} className={CARD_CLASS} aria-hidden={true} style={kept.style} />
  ) : null;
}
