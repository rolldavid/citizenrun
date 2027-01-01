// How the plain CSS of a page the server writes says a token's value (DS-css).
import { FONT_CSS, typeRoles } from './type.ts';
import type { TypeRole } from './type.ts';
import { glow, gradient, rule } from './tokens.ts';
import type { LinearGradientToken } from './tokens.ts';

/** A camelCase token name as a kebab-case custom property name, without the two dashes. */
export function kebabCase(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

export const px = (n: number): string => `${String(n)}px`;

/** Rules for the windows narrower than `width`, up to where the app's own test of a width changes. */
export const under = (width: number, rules: string): string =>
  `@media not all and (min-width:${px(width)}){${rules}}`;

/** Out of sight, and still read by a screen reader. */
export const UNSEEN = `position:absolute;width:${px(rule.hairline)};height:${px(rule.hairline)};overflow:hidden`;

/** A share from 0 to 1 as a percentage. */
export const percent = (share: number): string => `${String(Math.round(share * 1000) / 10)}%`;

export function linearGradientCss(token: LinearGradientToken): string {
  const stops = token.stops.map(([stop, offset]) => `${stop} ${percent(offset)}`);
  return `linear-gradient(${String(token.angle)}deg,${stops.join(',')})`;
}

/** A #RRGGBB color at an alpha, as `rgba(r,g,b,a)`. */
export function rgba(hex: string, alpha: number): string {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  return `rgba(${channels.join(',')},${String(alpha)})`;
}

/** `font` shorthand for a type role: weight, size/line height, and the sans stack's custom property. */
export function cssFont(role: TypeRole): string {
  const r = typeRoles[role];
  return `${String(FONT_CSS[r.face].weight)} ${px(r.size)}/${px(r.lineHeight)} var(--font-sans)`;
}

/** `font` and `letter-spacing` of a type role. */
export function cssRole(role: TypeRole): string {
  return `font:${cssFont(role)};letter-spacing:${String(typeRoles[role].tracking)}em`;
}

/** How far a link's underline sits under the baseline: the one size here that no token holds. */
export const LINK_UNDERLINE_OFFSET = '0.18em';

/** A share of a hero's own width, `--w`. */
const share = (part: number): string => `${String(part)}*var(--w)`;

/** One of the two lights of a hero, in its upper right or its lower left corner. */
function heroLight(which: 'coral' | 'sky'): string {
  const { color: ink, peak, fadeAt, centre, radius: far } = glow[which];
  const [across, down] = centre;
  const at =
    which === 'coral'
      ? `calc(100% - ${share(across)}) calc(${share(down)})`
      : `calc(${share(across)}) calc(100% - ${share(down)})`;
  return `radial-gradient(circle calc(${share(far)}) at ${at},${rgba(ink, peak)} 0%,${rgba(ink, 0)} ${percent(fadeAt)})`;
}

const HERO_PAINTED = `${String(100 * gradient.light.hero.size)}%`;

/** The `background` of a hero: the gradient under its two lights. Its element says how wide it is in `--w`. */
export const HERO_GROUND = `${heroLight('coral')},${heroLight('sky')},var(--gradient-hero) 0 50%/${HERO_PAINTED} ${HERO_PAINTED}`;

/**
 * How the texts of a view the app takes over wrap: a space at the end of a line keeps its place, as
 * in every text of the app, so both are painted at the same size.
 */
export const WRAPS_AS_THE_APP = 'white-space:pre-wrap';
