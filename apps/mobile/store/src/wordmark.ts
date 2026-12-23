// DS-store-assets: the wordmark and the mark as SVG markup, from the product's own outlines
// (CARD-wordmark, CARD-mark). One color each; no letter is picked out.
import { MarkSvg, WordmarkSvg } from '@citizenrun/cards';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

export type WordmarkInput = {
  capHeight: number;
  fill: string;
};

export function wordmarkSvg(input: WordmarkInput): string {
  return renderToStaticMarkup(createElement(WordmarkSvg, input));
}

/** The mark, its box `size` wide, in one color. */
export function markSvg(input: { size: number; fill: string }): string {
  return renderToStaticMarkup(createElement(MarkSvg, input));
}
