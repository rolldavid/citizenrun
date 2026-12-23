// DS-store-assets: the stylesheet of the store art. The font faces and the custom properties are
// the server pages' own (DS-css); every value of the three rules after them is read from the token
// modules, so the art cannot drift from the app.
import {
  FONT_CSS,
  FONT_FACE_CSS,
  FONT_URL_BASE,
  rule,
  tokensCss,
  typeRoles,
} from '@citizenrun/shared';

const px = (n: number): string => `${String(n)}px`;

/** The one line above a framed screenshot, in the `title` role. */
function titleRule(): string {
  const role = typeRoles.title;
  const font = `${String(FONT_CSS[role.face].weight)} ${px(role.size)}/${px(role.lineHeight)} var(--font-sans)`;
  return `.title{margin:0;font:${font};letter-spacing:${String(role.tracking)}em;white-space:nowrap}`;
}

/**
 * The font faces with their files under `fontUrlBase`, the custom properties of both themes, then
 * the page's ground, the title line and the keyline round a capture. The page follows the color
 * scheme of the browser context that draws it.
 */
export function storeCss(fontUrlBase: string): string {
  const fonts = FONT_FACE_CSS.replaceAll(`url(${FONT_URL_BASE}/`, `url(${fontUrlBase}/`);
  const keyline = `${px(rule.hairline)} solid var(--rule-soft)`;
  return [
    fonts,
    tokensCss(),
    'html,body{margin:0;background:var(--bg);color:var(--text)}',
    titleRule(),
    `.shot{display:block;box-sizing:content-box;border-top:${keyline};border-left:${keyline};border-right:${keyline}}`,
  ].join('\n');
}
