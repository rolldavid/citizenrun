// DS-store-assets: the store icon, the app icon's own drawing: the mark on the hero gradient's
// stops, with no glow. The store applies its own mask, so the field is a full square.
import { MARK, markSizeOnTile } from '@citizenrun/cards';
import { fixed, gradient } from '@citizenrun/shared';

import { markSvg } from './wordmark.ts';

/** The width of the mark's disc as a share of the icon's: the share it has of its tile. */
export const ICON_MARK_SHARE = (markSizeOnTile(1) * MARK.disc) / MARK.size;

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

export function iconHtml(sizePx: number, css: string): string {
  const side = `${String(sizePx)}px`;
  const mark = markSvg({ size: markSizeOnTile(sizePx), fill: fixed.appIconMark });
  const layout = [
    `.field{width:${side};height:${side};display:flex;align-items:center;justify-content:center;background:${fieldGradient()}}`,
    '.field svg{display:block;overflow:visible}',
  ].join('\n');
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    `<style>${css}\n${layout}</style>`,
    '</head><body>',
    `<div class="field" data-testid="field">${mark}</div>`,
    '</body></html>',
  ].join('\n');
}
