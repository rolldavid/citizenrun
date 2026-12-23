// DS-store-assets: the feature graphic. The hero gradient with its coral glow, the mark and the
// wordmark at the left, and one Run-against canvas of an invented office on a white card at the
// right.
import { CANVAS } from '@citizenrun/cards';
import { glow } from '@citizenrun/shared';

import { STORE_SIZES } from './sizes.ts';

const WIDTH = STORE_SIZES.featureGraphic.viewport.width;
const HEIGHT = STORE_SIZES.featureGraphic.viewport.height;

/** Canvas units to the graphic's pixels: the canvas's width is the graphic's. */
const UNIT = WIDTH / CANVAS.width;

/** The canvas margin, in the graphic's pixels. */
export const FEATURE_MARGIN = CANVAS.margin * UNIT;

/** The wordmark's cap height: the shared image's, in the graphic's pixels. */
export const FEATURE_WORDMARK_CAP = CANVAS.type.share.wordmarkCap * UNIT;

/** The mark beside it, white with no tile: one and a half cap heights, 0.4 of a cap height away. */
export const FEATURE_MARK_SIZE = FEATURE_WORDMARK_CAP * 1.5;
export const FEATURE_MARK_GAP = FEATURE_WORDMARK_CAP * 0.4;

/** The card: inside the graphic's top, bottom and right by the margin, as wide as its canvas. */
export const FEATURE_CARD = {
  top: FEATURE_MARGIN,
  right: FEATURE_MARGIN,
  height: HEIGHT - 2 * FEATURE_MARGIN,
  width: ((HEIGHT - 2 * FEATURE_MARGIN) * CANVAS.width) / CANVAS.height,
} as const;

/** The coral glow: where its centre stands, how far it reaches, and where text may not go. */
export const FEATURE_GLOW = {
  x: WIDTH - glow.coral.centre[0] * WIDTH,
  y: glow.coral.centre[1] * WIDTH,
  reach: glow.coral.radius * WIDTH,
  /** Inside this radius the glow is stronger than its text limit. */
  textLimitRadius:
    glow.coral.radius * WIDTH * glow.coral.fadeAt * (1 - glow.coral.textLimit / glow.coral.peak),
} as const;

const px = (n: number): string => `${String(Math.round(n * 1000) / 1000)}px`;

/** A #RRGGBB color at an alpha. */
function rgba(hex: string, alpha: number): string {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  return `rgba(${channels.join(',')},${String(alpha)})`;
}

function layoutCss(): string {
  const fade = `radial-gradient(circle closest-side,${rgba(glow.coral.color, glow.coral.peak)} 0%,${rgba(glow.coral.color, 0)} ${String(glow.coral.fadeAt * 100)}%)`;
  return [
    `body{position:relative;width:${px(WIDTH)};height:${px(HEIGHT)};overflow:hidden;background:var(--gradient-hero)}`,
    `.glow{position:absolute;left:${px(FEATURE_GLOW.x - FEATURE_GLOW.reach)};top:${px(FEATURE_GLOW.y - FEATURE_GLOW.reach)};width:${px(2 * FEATURE_GLOW.reach)};height:${px(2 * FEATURE_GLOW.reach)};background:${fade}}`,
    `.lockup{position:absolute;left:${px(FEATURE_MARGIN)};top:${px((HEIGHT - FEATURE_MARK_SIZE) / 2)};height:${px(FEATURE_MARK_SIZE)};display:flex;align-items:center;gap:${px(FEATURE_MARK_GAP)}}`,
    '.lockup svg{display:block;overflow:visible}',
    `.canvas{position:absolute;top:${px(FEATURE_CARD.top)};right:${px(FEATURE_CARD.right)};width:${px(FEATURE_CARD.width)};height:${px(FEATURE_CARD.height)};overflow:hidden;background:var(--surface);border-radius:var(--radius-card);box-shadow:var(--shadow-featured)}`,
    '.canvas>svg{display:block;width:100%;height:100%}',
  ].join('\n');
}

/**
 * `mark` is the mark's SVG at `FEATURE_MARK_SIZE` and `wordmark` the wordmark's at
 * `FEATURE_WORDMARK_CAP`, both in the on-hero color; `canvasSvg` is the canvas's own SVG, set into
 * the card unchanged: no rule here reaches inside it.
 */
export function featureGraphicHtml(input: {
  css: string;
  canvasSvg: string;
  mark: string;
  wordmark: string;
}): string {
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    `<style>${input.css}\n${layoutCss()}</style>`,
    '</head><body>',
    '<div class="glow"></div>',
    '<div class="lockup" data-testid="lockup">',
    `<div data-testid="mark">${input.mark}</div>`,
    `<div data-testid="wordmark">${input.wordmark}</div>`,
    '</div>',
    `<div class="canvas" data-testid="canvas">${input.canvasSvg}</div>`,
    '</body></html>',
  ].join('\n');
}
