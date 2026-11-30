// MAP-attribution: the rules that restyle the web map's attribution control (D-207, D-446). The text
// reads CSS custom properties only, so every value comes from the tokens through mapWebCssVariables.
import { FONT_STACKS, mapStyle, rule, space } from '../design/index.ts';
import type { ThemeColors, TypeRoleSpec } from '../design/index.ts';

const CONTROL = '.maplibregl-ctrl-bottom-right .maplibregl-ctrl.maplibregl-ctrl-attrib';
const COMPACT_CLOSED = `${CONTROL}.maplibregl-compact:not(.maplibregl-compact-show)`;
const BUTTON = '.maplibregl-ctrl-attrib-button';

/** The attribution stylesheet, one rule per line; PM-map adopts it once per page. */
export const MAP_WEB_CSS: string = [
  `${CONTROL} { margin: 0 var(--cr-map-attrib-inset) var(--cr-map-attrib-inset) 0; padding: var(--cr-map-attrib-pad-y) var(--cr-map-attrib-pad-x); min-height: 0; background-color: var(--cr-map-attrib-bg); border: var(--cr-map-attrib-hairline) solid var(--cr-map-attrib-rule); border-radius: 0; font-family: var(--cr-map-attrib-font); font-size: var(--cr-map-attrib-size); line-height: var(--cr-map-attrib-line); color: var(--cr-map-attrib-text); }`,
  `${CONTROL} a { color: var(--cr-map-attrib-text); text-decoration: none; }`,
  `${CONTROL} a:hover, ${CONTROL} a:focus-visible { color: var(--cr-map-attrib-text); text-decoration: underline; }`,
  `${COMPACT_CLOSED}::before { content: var(--cr-map-attrib-label); vertical-align: middle; }`,
  `${CONTROL}.maplibregl-compact ${BUTTON} { display: inline-block; position: static; vertical-align: middle; background-color: transparent; filter: var(--cr-map-attrib-icon-filter); }`,
  `${CONTROL}.maplibregl-compact-show ${BUTTON} { float: right; }`,
].join('\n');

export type MapWebCssColors = Pick<ThemeColors, 'surface' | 'rule' | 'textSecondary'>;

const px = (n: number): string => `${String(n)}px`;

/** WCAG relative luminance of a #RRGGBB color (TC-43); NaN for any other form. */
function relativeLuminance(hex: string): number {
  if (!/^#[0-9A-Fa-f]{6}$/.test(hex)) return Number.NaN;
  const channel = (offset: number): number => {
    const c = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** A CSS string literal: the text in double quotes, with `\` and `"` escaped by a backslash. */
function cssString(text: string): string {
  return `"${text.replace(/[\\"]/g, (ch) => `\\${ch}`)}"`;
}

/** The CSS custom properties MAP_WEB_CSS reads, from the tokens; set on the map's container by PM-map. */
export function mapWebCssVariables(
  colors: MapWebCssColors,
  metaRole: TypeRoleSpec,
  label: string,
): Readonly<Record<string, string>> {
  // The library draws its info mark dark; it is inverted where the text is lighter than its ground.
  const isLightText = relativeLuminance(colors.textSecondary) > relativeLuminance(colors.surface);
  return Object.freeze({
    '--cr-map-attrib-bg': colors.surface,
    '--cr-map-attrib-rule': colors.rule,
    '--cr-map-attrib-text': colors.textSecondary,
    '--cr-map-attrib-font': FONT_STACKS.sans,
    '--cr-map-attrib-size': px(metaRole.size),
    '--cr-map-attrib-line': px(metaRole.lineHeight),
    '--cr-map-attrib-label': cssString(label),
    '--cr-map-attrib-pad-y': px(space.x1),
    '--cr-map-attrib-pad-x': px(space.x2),
    '--cr-map-attrib-hairline': px(rule.hairline),
    '--cr-map-attrib-inset': px(mapStyle.controlInset),
    '--cr-map-attrib-icon-filter': isLightText ? 'invert(1)' : 'none',
  });
}
