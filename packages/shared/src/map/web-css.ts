// MAP-attribution: the rules that restyle the web map's attribution control (D-207, D-446). The text
// reads CSS custom properties only, so every value comes from the tokens through mapWebCssVariables.
import { mapStyle, radius, rule, shadow, space } from '../design/tokens.ts';
import type { ShadowLayer, ThemeColors, ThemeName } from '../design/tokens.ts';
import { FONT_STACKS } from '../design/type.ts';
import type { TypeRoleSpec } from '../design/type.ts';

const CONTROL = '.maplibregl-ctrl-bottom-right .maplibregl-ctrl.maplibregl-ctrl-attrib';
const COMPACT = `${CONTROL}.maplibregl-compact`;
const COMPACT_CLOSED = `${COMPACT}:not(.maplibregl-compact-show)`;
const COMPACT_OPEN = `${CONTROL}.maplibregl-compact-show`;
const INNER = '.maplibregl-ctrl-attrib-inner';
const BUTTON = '.maplibregl-ctrl-attrib-button';

/**
 * The attribution stylesheet, one rule per line; PM-map adopts it once per page. The control is a
 * chip with a shadow and no edge. Its credit line and its closed label carry the vertical padding,
 * so the chip is as tall as one padded line in every form, and the info mark sits in its right cap.
 * Its button and its links show a ring under the keyboard: `medium` is 3px, the width of rule.focus.
 */
export const MAP_WEB_CSS: string = [
  `${CONTROL} { margin: 0 var(--cr-map-attrib-inset) var(--cr-map-attrib-inset) 0; padding: 0 var(--cr-map-attrib-pad-x); min-height: 0; background-color: var(--cr-map-attrib-bg); border-radius: var(--cr-map-attrib-radius); box-shadow: var(--cr-map-attrib-shadow); font-family: var(--cr-map-attrib-font); font-size: var(--cr-map-attrib-size); line-height: var(--cr-map-attrib-line); color: var(--cr-map-attrib-text); }`,
  `${CONTROL} ${INNER} { padding: var(--cr-map-attrib-pad-y) 0; }`,
  `${CONTROL} a { color: var(--cr-map-attrib-text); text-decoration: none; }`,
  `${CONTROL} a:hover, ${CONTROL} a:focus-visible { color: var(--cr-map-attrib-text); text-decoration: underline; text-decoration-thickness: var(--cr-map-attrib-hairline); }`,
  `${CONTROL} a:focus-visible, ${CONTROL} ${BUTTON}:focus-visible { outline: medium solid var(--cr-map-attrib-text); box-shadow: none; }`,
  `${COMPACT} { padding: 0 0 0 var(--cr-map-attrib-pad-x); }`,
  `${COMPACT_CLOSED}::before { content: var(--cr-map-attrib-label); display: inline-block; padding: var(--cr-map-attrib-pad-y) 0; vertical-align: top; }`,
  `${COMPACT} ${BUTTON} { display: inline-block; position: static; vertical-align: top; background-color: transparent; filter: var(--cr-map-attrib-icon-filter); }`,
  `${COMPACT_OPEN} ${BUTTON} { float: right; }`,
].join('\n');

export type MapWebCssColors = Pick<ThemeColors, 'surface' | 'textSecondary'>;

const px = (n: number): string => `${String(n)}px`;

/** A length in a shadow: a zero is written `0`. */
const length = (n: number): string => (n === 0 ? '0' : px(n));

/** A shadow token as a `box-shadow` value, one layer after another. */
function shadowCss(layers: readonly ShadowLayer[]): string {
  if (layers.length === 0) return 'none';
  return layers
    .map(([x, y, blurRadius, spread, layerColor]) =>
      [length(x), length(y), length(blurRadius), length(spread), layerColor].join(' '),
    )
    .join(',');
}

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
  // The colors say which theme they are: text lighter than its ground is the dark theme. The theme
  // picks the shadow, and inverts the library's info mark, which is drawn dark.
  const theme: ThemeName =
    relativeLuminance(colors.textSecondary) > relativeLuminance(colors.surface) ? 'dark' : 'light';
  return Object.freeze({
    '--cr-map-attrib-bg': colors.surface,
    '--cr-map-attrib-text': colors.textSecondary,
    '--cr-map-attrib-font': FONT_STACKS.sans,
    '--cr-map-attrib-size': px(metaRole.size),
    '--cr-map-attrib-line': px(metaRole.lineHeight),
    '--cr-map-attrib-label': cssString(label),
    '--cr-map-attrib-pad-y': px(space.x1),
    '--cr-map-attrib-pad-x': px(space.x2),
    '--cr-map-attrib-hairline': px(rule.hairline),
    '--cr-map-attrib-inset': px(mapStyle.controlInset),
    '--cr-map-attrib-radius': px(radius.full),
    '--cr-map-attrib-shadow': shadowCss(shadow[theme].row),
    '--cr-map-attrib-icon-filter': theme === 'dark' ? 'invert(1)' : 'none',
  });
}
