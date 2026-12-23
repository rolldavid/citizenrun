// DS-store-assets: the store icon, the app icon's own drawing: the two letters on the hero
// gradient's stops, with no glow. The store applies its own mask, so the field is a full square.
import { fixed, gradient } from '@citizenrun/shared';

import { wordmarkAspect, wordmarkSvg } from './wordmark.ts';

/** The letters' width as a share of the icon's. */
export const ICON_LETTERS_SHARE = 0.58;

/** The icon's field: the app icon's stops at the hero gradient's angle and offsets. */
function fieldGradient(): string {
  const hero = gradient.light.hero;
  const stops = fixed.appIconField.map((stop, index) => {
    const offset = hero.stops[index]?.[1];
    if (offset === undefined) {
      throw new Error('The icon field has a stop the hero gradient does not.');
    }
    return `${stop} ${String(offset * 100)}%`;
  });
  return `linear-gradient(${String(hero.angle)}deg,${stops.join(',')})`;
}

/** The cap height at which the two letters are `ICON_LETTERS_SHARE` of an icon `sizePx` wide. */
export function iconCapHeight(sizePx: number): number {
  return (sizePx * ICON_LETTERS_SHARE) / wordmarkAspect('monogram');
}

export function iconHtml(sizePx: number, css: string): string {
  const side = `${String(sizePx)}px`;
  const letters = wordmarkSvg({
    variant: 'monogram',
    capHeight: iconCapHeight(sizePx),
    fill: fixed.appIconLetters,
  });
  const layout = [
    `.field{width:${side};height:${side};display:flex;align-items:center;justify-content:center;background:${fieldGradient()}}`,
    '.field svg{display:block;overflow:visible}',
  ].join('\n');
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    `<style>${css}\n${layout}</style>`,
    '</head><body>',
    `<div class="field" data-testid="field">${letters}</div>`,
    '</body></html>',
  ].join('\n');
}
