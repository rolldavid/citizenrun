// DS-store-assets: the wordmark and the two icon letters as SVG markup, from the product's own
// outlines (CARD-wordmark). One color; no letter is picked out.
import { MONOGRAM, WORDMARK, WordmarkSvg } from '@citizenrun/cards';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

export type WordmarkInput = {
  variant: 'wordmark' | 'monogram';
  capHeight: number;
  fill: string;
};

export function wordmarkSvg(input: WordmarkInput): string {
  return renderToStaticMarkup(createElement(WordmarkSvg, input));
}

/** How wide the outlines are for each unit of cap height. */
export function wordmarkAspect(variant: WordmarkInput['variant']): number {
  const data = variant === 'wordmark' ? WORDMARK : MONOGRAM;
  return data.width / data.height;
}
