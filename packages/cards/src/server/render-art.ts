import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OfficeArtSvg } from '../art/office-art.tsx';
import type { OfficeArtSvgProps } from '../art/office-art.tsx';

/** An office's drawing as the server writes it into a page: the app's own, `size` points square. */
export function renderOfficeArt(props: OfficeArtSvgProps, prefix: string): string {
  return renderToStaticMarkup(createElement(OfficeArtSvg, props), { identifierPrefix: prefix });
}
