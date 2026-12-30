import { useState } from 'react';
import type { CSSProperties, JSX } from 'react';

const COVER: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  objectFit: 'cover',
};

/** Where the view the server wrote has the picture from, if it shows it already, whole. */
function shownAt(imageKey: string): string | null {
  // The server's pages name public media by its key (E-WEB-19), never by a signed address.
  const path = `/m/${imageKey}`;
  const picture = [...document.querySelectorAll<HTMLImageElement>('#os-hero img')].find(
    (each) =>
      new URL(each.src, document.baseURI).pathname === path &&
      each.complete &&
      each.naturalWidth > 0,
  );
  return picture?.src ?? null;
}

/**
 * Web: the picture that the server's view shows already, drawn at once in the same place, so it does
 * not go and come again as the app takes over. It is found by its key and drawn from the view's own
 * address, which the browser still holds. Nothing for any other picture.
 */
export function ShownPicture({ imageKey }: { imageKey: string }): JSX.Element | null {
  const [shown] = useState(() => ({ key: imageKey, src: shownAt(imageKey) }));
  return shown.src === null || shown.key !== imageKey ? null : (
    <img src={shown.src} alt="" decoding="sync" style={COVER} />
  );
}
