// The summary the server writes into a public page, and how the app takes its place (DS-css).
import { cssFont, LINK_UNDERLINE_OFFSET, px } from './css-values.ts';
import { breakpoints, gutter, rule, size, space } from './tokens.ts';
import { FONT_CSS, typeRoles } from './type.ts';

// The take-over. The hero stays in the page's flow, so a visitor whose app never starts reads
// it as a plain page, and it is drawn over the app's root, which is set in the one box it keeps
// once the hero is removed: the viewport's, from its top left corner. Removing the hero then
// moves nothing of the app's. The body's margin is the one react-native-web clears when the
// app starts; cleared here, the hero does not move when that happens. The shell stops the
// page from scrolling, since the app scrolls inside itself; with scripting off the page
// scrolls, so the whole hero can be read.
export const TAKE_OVER_RULES: readonly string[] = [
  'body{margin:0}',
  '@media (scripting:none){body{overflow:auto}}',
  '#os-hero{position:relative;z-index:1}',
  '#os-hero~#root{position:absolute;top:0;left:0;width:100%;height:100%;z-index:0}',
];

/**
 * The rules of the hero the server writes into a public page, one per line. The block mirrors the
 * app's public page at each breakpoint: the band at its top is where the app bar will stand, under the
 * announcement bar where the hero has `data-app-bar`, and its column is where the app's content
 * column stands. The app renders beneath it, in its own box, until the hero is removed.
 */
export function publicHeroRules(): string[] {
  const title = `font:${cssFont('title')};letter-spacing:${String(typeRoles.title.tracking)}em`;
  const meta = cssFont('meta');
  const label = cssFont('label');
  const hairline = `${px(rule.hairline)} solid var(--rule-soft)`;
  const narrow = px(gutter.narrow);
  const regular = px(gutter.regular);
  // The app bar's height and the space under it; the announcement bar's comes over it where the
  // server says that the page offers the app.
  const band = size.appBar + space.x4;
  const fromRegular = `@media (min-width:${px(gutter.narrowBelow)})`;
  const fromMedium = `@media (min-width:${px(breakpoints.medium)})`;
  const fromExpanded = `@media (min-width:${px(breakpoints.expanded)})`;
  // At medium: the icon rail, then the feed column centred in what is left.
  const railIcon = px(size.railIcon);
  const mediumSide = `(100vw - ${railIcon} - ${px(size.feedColumn)})/2`;
  // At expanded: the labeled rail at the window's edge, then the page's block centered in what is left.
  const rail = px(size.rail);
  const expandedSide = `max(${regular},(100vw - ${rail} - ${px(size.pageBlock)})/2)`;
  return [
    `#os-hero{box-sizing:border-box;margin:0;padding:${px(band)} ${narrow} ${px(space.x6)};background:var(--bg);color:var(--text);font:${cssFont('body')};display:flex;flex-direction:column;gap:${px(space.x2)};min-height:100vh}`,
    `#os-hero[data-app-bar]{padding-top:${px(size.getAppBar + band)}}`,
    '#os-hero *{box-sizing:border-box;margin:0}',
    `${fromRegular}{#os-hero{padding-left:${regular};padding-right:${regular}}}`,
    `${fromMedium}{#os-hero{padding-left:calc(${railIcon} + ${mediumSide});padding-right:calc(${mediumSide})}}`,
    `${fromExpanded}{#os-hero{padding-left:calc(${rail} + ${expandedSide});padding-right:${expandedSide};max-width:none}#os-hero>*{max-width:${px(size.officeContent)}}}`,
    `.os-hero__media{order:-1;margin:0 ${px(-gutter.narrow)} ${px(space.x2)};background:var(--surface)}`,
    `${fromRegular}{.os-hero__media{margin-left:${px(-gutter.regular)};margin-right:${px(-gutter.regular)}}}`,
    `${fromMedium}{.os-hero__media{margin-left:0;margin-right:0;border-radius:var(--radius-card);overflow:hidden;box-shadow:var(--shadow-card)}}`,
    '.os-hero__media img{display:block;width:100%;height:auto}',
    '.os-hero__media--card{aspect-ratio:4/5}',
    '.os-hero__media--photo{background:none;max-width:320px;box-shadow:none}',
    `.os-hero__media--photo img{border:${hairline}}`,
    `.os-hero__credit{font:${meta};color:var(--text-secondary);padding-top:${px(space.x1)}}`,
    `.os-hero__photo{max-width:${px(size.personPhoto)};padding-top:${px(space.x2)}}`,
    '.os-hero__photo img{display:block;width:100%;height:auto}',
    `.os-hero__avatar{order:-1;width:${px(size.avatar.xl)};height:${px(size.avatar.xl)};border-radius:50%;background:var(--well);object-fit:cover}`,
    `.os-hero__title{${title}}`,
    `.os-hero__subtitle,.os-hero__author{font:${cssFont('caption')};color:var(--text-secondary)}`,
    `.os-hero__caption{padding-top:${px(space.x2)}}`,
    `.os-hero__timeline{list-style:none;padding:${px(space.x2)} 0 0;font:${label}}`,
    `.os-hero__timeline li{padding:${px(space.x2)} 0}`,
    `.os-hero__link a,.os-hero__out{color:var(--brand-text);text-decoration:underline;text-decoration-thickness:${px(rule.underline)};text-underline-offset:${LINK_UNDERLINE_OFFSET}}`,
    `.os-hero__facts{margin-top:${px(space.x4)}}`,
    `.os-hero__facts dl{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:0 ${px(space.x4)}}`,
    `.os-hero__facts dt,.os-hero__facts dd{padding:${px(space.x3)} 0}`,
    '.os-hero__facts dt{color:var(--text-secondary)}',
    `.os-hero__facts dd{font-weight:${String(FONT_CSS.semibold.weight)};text-align:right}`,
    `.os-hero__out{display:block;font:${meta};color:var(--text-secondary);text-align:right}`,
    `.os-hero__group{display:block;font:${meta};color:var(--text-secondary)}`,
    '.os-hero__names{list-style:none;padding:0}',
    `.os-hero__names li{padding-top:${px(space.x1)}}`,
    `.os-hero__names+.os-hero__group,.os-hero__more>.os-hero__group{padding-top:${px(space.x2)}}`,
    `.os-hero__more summary{display:flex;align-items:center;justify-content:flex-end;min-height:${px(size.target)};color:var(--brand-text);cursor:pointer}`,
    '.os-hero__more summary::before{content:"+";padding-right:.35em}.os-hero__more[open] summary::before{content:"\\2212"}',
    `.os-hero__more summary:focus-visible{outline:${px(rule.focus)} solid var(--focus-ring);outline-offset:${px(rule.focusGap)}}`,
    `.os-hero__note{padding-top:${px(space.x3)};font:${label}}`,
    ...TAKE_OVER_RULES,
  ];
}
