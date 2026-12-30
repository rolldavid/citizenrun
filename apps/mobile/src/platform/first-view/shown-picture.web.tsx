import { useState } from 'react';
import type { CSSProperties, JSX } from 'react';

const COVER: CSSProperties = {
  position: 'absolute',
  inset: 0,
  width: '100%',
  height: '100%',
  objectFit: 'cover',
};

/** Whether the view the server wrote shows the picture already, whole. */
function isShown(url: string): boolean {
  const at = new URL(url, document.baseURI).href;
  return [...document.querySelectorAll<HTMLImageElement>('#os-hero img')].some(
    (picture) => picture.src === at && picture.complete && picture.naturalWidth > 0,
  );
}

/**
 * Web: the picture that the server's view shows already, drawn at once in the same place, so it does
 * not go and come again as the app takes over. Nothing for any other picture.
 */
export function ShownPicture({ url }: { url: string }): JSX.Element | null {
  const [shown] = useState(() => (isShown(url) ? url : null));
  return shown === null || shown !== url ? null : (
    <img src={url} alt="" decoding="sync" style={COVER} />
  );
}
