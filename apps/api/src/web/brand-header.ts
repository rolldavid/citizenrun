// The header of a page the server writes whole (DS-css): the mark, then the name, as one link home.
// The drawing is the cards package's; its gradient is the token's.
import { MARK_SMALL } from '@citizenrun/cards';
import { gradient, size } from '@citizenrun/shared';
import { escapeHtml } from './escape.ts';

const PAINT = gradient.light.mark;
const [START, END] = PAINT.stops;

/** The ends of the gradient's line across the mark, as shares of its box, as CSS draws the angle. */
function gradientEnds(): string {
  const turn = (PAINT.angle * Math.PI) / 180;
  const alongX = Math.sin(turn);
  const alongY = -Math.cos(turn);
  const half = (Math.abs(alongX) + Math.abs(alongY)) / 2;
  const share = (value: number): string => String(Math.round(value * 1000) / 1000 || 0);
  return `x1="${share(0.5 - alongX * half)}" y1="${share(0.5 - alongY * half)}" x2="${share(0.5 + alongX * half)}" y2="${share(0.5 + alongY * half)}"`;
}

/**
 * The mark as markup: presentation attributes only, so the page keeps its policy of no inline
 * style. They hold the light theme's colors, and the page's stylesheet gives the dark theme's. It
 * is hidden from screen readers, which read the name beside it.
 */
const MARK_SVG = [
  `<svg width="${String(size.icon.medium)}" height="${String(size.icon.medium)}" viewBox="0 0 ${String(MARK_SMALL.size)} ${String(MARK_SMALL.size)}" aria-hidden="true" focusable="false">`,
  `<defs><linearGradient id="os-mark" ${gradientEnds()}>`,
  `<stop offset="${String(START?.[1] ?? 0)}" stop-color="${START?.[0] ?? ''}"/>`,
  `<stop offset="${String(END?.[1] ?? 1)}" stop-color="${END?.[0] ?? ''}"/>`,
  '</linearGradient></defs>',
  `<path fill="url(#os-mark)" fill-rule="evenodd" d="${MARK_SMALL.d}"/>`,
  '</svg>',
].join('');

/** `<header>` with the lockup as a link to the landing page; the name goes through escapeHtml. */
export function brandHeader(appName: string): string {
  return `<header><a href="/">${MARK_SVG}${escapeHtml(appName)}</a></header>`;
}
