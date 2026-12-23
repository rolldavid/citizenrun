// The header of a page the server writes whole (DS-css): the mark on its tile, then the name, as
// one link home. The drawing is the cards package's; the tile is the lockup's, at an icon's size.
import { MARK_SMALL, MARK_TILE } from '@citizenrun/cards';
import { color, gradient, radius, size } from '@citizenrun/shared';
import { escapeHtml } from './escape.ts';

const TILE = MARK_TILE.size;
// The tile's gradient is the same in both themes.
const AVATAR = gradient.light.avatar;
const [START, END] = AVATAR.stops;

/** The ends of the gradient's line across the tile, as shares of its box, as CSS draws the angle. */
function gradientEnds(): string {
  const turn = (AVATAR.angle * Math.PI) / 180;
  const alongX = Math.sin(turn);
  const alongY = -Math.cos(turn);
  const half = (Math.abs(alongX) + Math.abs(alongY)) / 2;
  const share = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);
  return `x1="${share(0.5 - alongX * half)}" y1="${share(0.5 - alongY * half)}" x2="${share(0.5 + alongX * half)}" y2="${share(0.5 + alongY * half)}"`;
}

/**
 * The tile as markup: presentation attributes only, so the page keeps its policy of no inline
 * style. It is hidden from screen readers, which read the name beside it.
 */
const TILE_SVG = [
  `<svg width="${String(size.icon.standard)}" height="${String(size.icon.standard)}" viewBox="0 0 ${String(TILE)} ${String(TILE)}" aria-hidden="true" focusable="false">`,
  `<defs><linearGradient id="os-mark" ${gradientEnds()}>`,
  `<stop offset="${String(START?.[1] ?? 0)}" stop-color="${START?.[0] ?? ''}"/>`,
  `<stop offset="${String(END?.[1] ?? 1)}" stop-color="${END?.[0] ?? ''}"/>`,
  '</linearGradient></defs>',
  `<rect width="${String(TILE)}" height="${String(TILE)}" rx="${String((TILE * radius.small) / size.chipSmall)}" fill="url(#os-mark)"/>`,
  `<path transform="translate(${String(MARK_TILE.inset)} ${String(MARK_TILE.inset)})" fill="${color.light.onHero}" fill-rule="evenodd" d="${MARK_SMALL.d}"/>`,
  '</svg>',
].join('');

/** `<header>` with the lockup as a link to the landing page; the name goes through escapeHtml. */
export function brandHeader(appName: string): string {
  return `<header><a href="/">${TILE_SVG}${escapeHtml(appName)}</a></header>`;
}
