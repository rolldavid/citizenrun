import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OfficeArtSvg } from '../art/office-art.tsx';
import type { OfficeArtSvgProps } from '../art/office-art.tsx';
import { OfficeGlyphSvg } from '../art/office-glyph.tsx';
import type { OfficeGlyphSvgProps } from '../art/office-glyph.tsx';

/** An office's drawing as the server writes it into a page: the app's own, `size` points square. */
export function renderOfficeArt(props: OfficeArtSvgProps, prefix: string): string {
  return renderToStaticMarkup(createElement(OfficeArtSvg, props), { identifierPrefix: prefix });
}

/** An office's one-color sign as the server writes it into a page: what the app's small tile holds. */
export function renderOfficeGlyph(props: OfficeGlyphSvgProps): string {
  return renderToStaticMarkup(createElement(OfficeGlyphSvg, props));
}
