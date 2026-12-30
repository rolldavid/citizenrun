// Plain CSS for the web shell, for the pages the server writes and for email (DS-css). Every color,
// gradient, shadow, size and family is read from the token modules, so these strings cannot drift
// from the app. Lint rule citizenrun/tokens-only is off in this file; it still states no color of its own.
import { EMAIL_MARK_STYLES } from './email-mark.ts';
import { issue } from './issues.ts';
import {
  landingFirst,
  landingLights,
  landingNight,
  landingScene,
  landingWide,
  landingWords,
} from './landing.ts';
import { level } from './levels.ts';
import { motion } from './motion.ts';
import {
  breakpoints,
  color,
  elevation,
  fixed,
  glow,
  gradient,
  gutter,
  radius,
  rule,
  shadow,
  size,
  space,
  windowFrom,
} from './tokens.ts';
import type {
  ColorToken,
  GlowToken,
  GradientName,
  LinearGradientToken,
  ShadowLayer,
  ShadowName,
  ThemeName,
} from './tokens.ts';
import {
  FONT_CSS,
  FONT_FALLBACK_METRICS,
  FONT_FILES,
  FONT_STACKS,
  FONT_URL_BASE,
  typeRoles,
} from './type.ts';
import type { FontFace, TypeRole } from './type.ts';

const FACES = ['regular', 'semibold', 'bold', 'extrabold'] as const satisfies readonly FontFace[];

/** The family of the metric-matched fallback: the second name in the sans stack. */
const FALLBACK_FAMILY = `${FONT_CSS.regular.family} Fallback`;

/** The local faces the metric overrides are measured against; the two heavy faces ask for the bold cut first. */
const FALLBACK_LOCALS: Readonly<Record<FontFace, readonly string[]>> = {
  regular: ['Arial'],
  semibold: ['Arial'],
  bold: ['Arial Bold', 'Arial'],
  extrabold: ['Arial Bold', 'Arial'],
};

/** What a per-file family falls to when its file fails to load, so text never drops to a serif. */
const FILE_LOCALS: Readonly<Record<FontFace, readonly string[]>> = {
  regular: ['Helvetica Neue', 'Arial'],
  semibold: ['Helvetica Neue Medium', 'Arial'],
  bold: ['Helvetica Neue Bold', 'Arial Bold', 'Arial'],
  extrabold: ['Helvetica Neue Bold', 'Arial Bold', 'Arial'],
};

function fileSource(face: FontFace): string {
  return `url(${FONT_URL_BASE}/${FONT_FILES[face]}.woff2) format("woff2")`;
}

function localSources(names: readonly string[]): string {
  return names.map((name) => `local("${name}")`).join(',');
}

/** A face under its family name and weight, swapped in behind the fallback: server CSS and SVG. */
function familyRule(face: FontFace): string {
  const { family, weight } = FONT_CSS[face];
  return `@font-face{font-family:"${family}";src:${fileSource(face)};font-weight:${String(weight)};font-style:normal;font-display:swap}`;
}

/** Local Arial with metric overrides, so the swap to the real face does not move the layout. */
function fallbackRule(face: FontFace): string {
  const { sizeAdjust, ascentOverride, descentOverride } = FONT_FALLBACK_METRICS[face];
  return `@font-face{font-family:"${FALLBACK_FAMILY}";src:${localSources(FALLBACK_LOCALS[face])};font-weight:${String(FONT_CSS[face].weight)};size-adjust:${String(sizeAdjust)}%;ascent-override:${String(ascentOverride)}%;descent-override:${String(descentOverride)}%}`;
}

/** A face under its file name, the one family string the app's own styles carry. */
function fileRule(face: FontFace): string {
  return `@font-face{font-family:"${FONT_FILES[face]}";src:${fileSource(face)},${localSources(FILE_LOCALS[face])};font-display:block}`;
}

/**
 * The twelve @font-face rules of the web, one per line: the four faces by family and weight, the
 * four metric-matched fallbacks, and the four faces by file name. Both sets of names point at the
 * same four files.
 */
export const FONT_FACE_CSS = [
  ...FACES.map(familyRule),
  ...FACES.map(fallbackRule),
  ...FACES.map(fileRule),
].join('\n');

/**
 * The page's ground before the app's first paint, one line per system color scheme: the theme the
 * person chose is known only once JavaScript runs, so the shell follows the system until then.
 */
const SHELL_GROUND_CSS = [
  `html,body{background-color:${color.light.bg}}`,
  `@media (prefers-color-scheme:dark){html,body{background-color:${color.dark.bg}}}`,
].join('\n');

/**
 * No scroller on a page shows a scrollbar, one rule per line: the standard property, then the
 * pseudo-element an older WebKit reads. Scrolling by wheel, touch, trackpad and keyboard stays, and
 * with no bar there is no gutter for a page to lose when something over it holds its scrolling.
 */
export const NO_SCROLLBAR_CSS = '*{scrollbar-width:none}\n*::-webkit-scrollbar{display:none}';

/**
 * The whole text of the web shell's style element: the font faces, the ground, the one rule that
 * hides the focus ring from a pointer and leaves it for the keyboard, the rule that keeps a field
 * the browser filled in as it is drawn, then the rules that leave no scroller in the app a
 * scrollbar.
 */
export const SHELL_CSS =
  FONT_FACE_CSS +
  '\n' +
  SHELL_GROUND_CSS +
  '\n' +
  ':focus:not(:focus-visible){outline:none!important}' +
  '\n' +
  // What the app marks the page with while a pointer moved the focus last (head.FocusSource).
  'html[data-focus=pointer] :focus{outline:none!important}' +
  '\n' +
  // A browser paints the text it filled in on a square ground of its own, inside the field's round
  // frame, and lets no style change that ground. One that takes a day to arrive is never seen. The
  // text's own color waits with it, so the words and the caret take the color the app names on the
  // page (head.ThemeColor). A field that sets either itself keeps it: the rule weighs nothing.
  ':where(:autofill){transition:background-color 86400s,color 86400s;' +
  '-webkit-text-fill-color:var(--field-text);caret-color:var(--field-text)}' +
  '\n' +
  NO_SCROLLBAR_CSS;

/** The color tokens a server page uses, in the order its custom properties are written. */
const CSS_COLOR_TOKENS = [
  'bg',
  'surface',
  'well',
  'track',
  'text',
  'textSecondary',
  'rule',
  'ruleSoft',
  'brand',
  'brandHover',
  'onBrand',
  'brandText',
  'accent',
  'accentHover',
  'onAccent',
  'highlight',
  'onHighlight',
  'success',
  'danger',
  'focusRing',
  'inverseBg',
  'inverseText',
  'inverseHover',
  'tintBlue',
  'onTintBlue',
  'onHero',
  'onHeroSecondary',
  'heroInk',
] as const satisfies readonly ColorToken[];

/** The gradients a server page uses, in the order their custom properties are written. */
const CSS_GRADIENTS = [
  'hero',
  'featured',
  'ring',
  'progressCard',
] as const satisfies readonly GradientName[];

/** The shadows a server page uses, in the order their custom properties are written. */
const CSS_SHADOWS = [
  'row',
  'card',
  'overlay',
  'brand',
  'run',
  'featured',
] as const satisfies readonly ShadowName[];

/** The two glows of a hero, in the order their custom properties are written. */
const CSS_GLOWS = ['coral', 'sky'] as const;

/** The radii a server page uses, in the order their custom properties are written. */
const CSS_RADII = [
  'small',
  'tile',
  'control',
  'row',
  'card',
  'hero',
  'full',
] as const satisfies readonly (keyof typeof radius)[];

/** A camelCase token name as a kebab-case custom property name, without the two dashes. */
function kebabCase(name: string): string {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

const px = (n: number): string => `${String(n)}px`;

/** A length in a shadow: a zero is written `0`. */
const length = (n: number): string => (n === 0 ? '0' : px(n));

/** A share from 0 to 1 as a percentage. */
const percent = (share: number): string => `${String(Math.round(share * 1000) / 10)}%`;

function linearGradientCss(token: LinearGradientToken): string {
  const stops = token.stops.map(([stop, offset]) => `${stop} ${percent(offset)}`);
  return `linear-gradient(${String(token.angle)}deg,${stops.join(',')})`;
}

function shadowCss(layers: readonly ShadowLayer[]): string {
  if (layers.length === 0) return 'none';
  return layers
    .map(([x, y, blurRadius, spread, layerColor]) =>
      [length(x), length(y), length(blurRadius), length(spread), layerColor].join(' '),
    )
    .join(',');
}

/** A #RRGGBB color at an alpha, as `rgba(r,g,b,a)`. */
function rgba(hex: string, alpha: number): string {
  const channels = [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
  return `rgba(${channels.join(',')},${String(alpha)})`;
}

function glowCss(token: GlowToken): string {
  return `radial-gradient(circle,${rgba(token.color, token.peak)} 0%,${rgba(token.color, 0)} ${percent(token.fadeAt)})`;
}

/** The two colors of the logo's mark, each by itself: a drawing's stops take a color, not a gradient. */
function markColors(theme: ThemeName): string[] {
  const { stops } = gradient[theme].mark;
  return [
    `--gradient-mark-start:${stops[0]?.[0] ?? ''}`,
    `--gradient-mark-end:${stops[1]?.[0] ?? ''}`,
  ];
}

/** The properties that change with the theme: colors, gradients and shadows. */
function themeProperties(theme: ThemeName): string[] {
  return [
    ...CSS_COLOR_TOKENS.map((token) => `--${kebabCase(token)}:${color[theme][token]}`),
    ...CSS_GRADIENTS.map(
      (name) => `--gradient-${kebabCase(name)}:${linearGradientCss(gradient[theme][name])}`,
    ),
    ...markColors(theme),
    ...CSS_SHADOWS.map((name) => `--shadow-${name}:${shadowCss(shadow[theme][name])}`),
  ];
}

/** A font stack with no space after its commas. */
function compactStack(stack: string): string {
  return stack.split(', ').join(',');
}

/**
 * The custom properties of a page the server writes, as two lines: the light values with the
 * elevation steps, the two glows, the font stack and the radii, which do not change with the
 * theme, then the dark values for a system in its dark theme. Such a page follows the system theme
 * and carries no map or issue value.
 */
export function tokensCss(): string {
  const light = [
    'color-scheme:light',
    ...themeProperties('light'),
    ...Object.entries(elevation).map(([step, name]) =>
      name === 'none' ? `--elevation-${step}:none` : `--elevation-${step}:var(--shadow-${name})`,
    ),
    ...CSS_GLOWS.map((name) => `--glow-${name}:${glowCss(glow[name])}`),
    `--font-sans:${compactStack(FONT_STACKS.sans)}`,
    ...CSS_RADII.map((name) => `--radius-${name}:${px(radius[name])}`),
  ].join(';');
  const dark = ['color-scheme:dark', ...themeProperties('dark')].join(';');
  return [`:root{${light}}`, `@media (prefers-color-scheme:dark){:root{${dark}}}`].join('\n');
}

/** `font` shorthand for a type role: weight, size/line height, and the sans stack's custom property. */
function cssFont(role: TypeRole): string {
  const r = typeRoles[role];
  return `${String(FONT_CSS[r.face].weight)} ${px(r.size)}/${px(r.lineHeight)} var(--font-sans)`;
}

/** How far a link's underline sits under the baseline: the one size here that no token holds. */
const LINK_UNDERLINE_OFFSET = '0.18em';

/** The tick of a checked checkbox, as shares of its box. */
const CHECK_SHAPE = 'polygon(14% 44%,0 60%,38% 94%,100% 24%,84% 10%,37% 64%)';

/**
 * The rules of a document page, one per line: a single column on the page's ground, its header
 * and footer, long-form text, and the fields and the one button of a public form.
 */
function documentPageRules(): string[] {
  const body = cssFont('body');
  const strong = cssFont('bodyStrong');
  const caption = cssFont('caption');
  const hairline = px(rule.hairline);
  const checkbox = px(size.checkbox);
  const marker = px(size.listMarker);
  return [
    '*,*::before,*::after{box-sizing:border-box}',
    ...NO_SCROLLBAR_CSS.split('\n'),
    'html{-webkit-text-size-adjust:100%}',
    `body{margin:0;background:var(--bg);color:var(--text);font:${body};overflow-wrap:anywhere}`,
    `header,main,footer{max-width:${px(size.longForm + 2 * gutter.regular)};margin:0 auto;padding:0 ${px(gutter.narrow)}}`,
    `@media (min-width:${px(gutter.narrowBelow)}){header,main,footer{padding:0 ${px(gutter.regular)}}}`,
    `header{display:flex;align-items:center;min-height:${px(size.appBar)};border-bottom:${hairline} solid var(--rule-soft)}`,
    `header a{font:${strong};color:var(--text);text-decoration:none;min-height:${px(size.target)};display:inline-flex;align-items:center;gap:${px(space.x2)}}`,
    'header svg{flex:none}',
    // The logo's mark: its gradient in the theme, and the name's color where the palette is forced.
    'header stop{stop-color:var(--gradient-mark-start)}',
    'header stop+stop{stop-color:var(--gradient-mark-end)}',
    '@media (forced-colors:active){header path{fill:currentColor}}',
    'header a:hover,header a:focus-visible{text-decoration-line:underline}',
    `main{padding-top:${px(space.x8)};padding-bottom:${px(space.x12)}}`,
    // What stands under a document: a form keeps this room itself, the answer to it has none.
    `main>div{margin-top:${px(space.x6)}}`,
    `:target{scroll-margin-top:${px(space.x6)}}`,
    `h1{font:${cssFont('title')};letter-spacing:${String(typeRoles.title.tracking)}em;margin:0 0 ${px(space.x6)}}`,
    `h2{font:${cssFont('heading')};letter-spacing:${String(typeRoles.heading.tracking)}em;margin:${px(space.x8)} 0 ${px(space.x3)}}`,
    `h3{font:${strong};margin:${px(space.x6)} 0 ${px(space.x2)}}`,
    `p{margin:0 0 ${px(space.x3)}}`,
    `ul,ol{margin:0 0 ${px(space.x3)};padding-left:${px(space.x6)}}`,
    'ul{list-style:none}',
    'ul>li{position:relative}',
    `ul>li::before{content:"";position:absolute;left:${px(-space.x4)};top:${px((typeRoles.body.lineHeight - size.listMarker) / 2)};width:${marker};height:${marker};border-radius:50%;background:var(--brand)}`,
    `li{margin:0 0 ${px(space.x1)}}`,
    `strong{font-weight:${String(FONT_CSS.bold.weight)}}`,
    `a{color:var(--brand-text);text-decoration:underline;text-decoration-thickness:${px(rule.underline)};text-underline-offset:${LINK_UNDERLINE_OFFSET}}`,
    `a:hover,a:focus-visible{text-decoration-thickness:${px(rule.underlineHover)}}`,
    `:focus-visible{outline:${px(rule.focus)} solid var(--focus-ring);outline-offset:${px(rule.focusGap)}}`,
    `footer{padding-top:${px(space.x4)};padding-bottom:${px(space.x8)};border-top:${hairline} solid var(--rule-soft);display:flex;flex-wrap:wrap;gap:${px(space.x2)} ${px(space.x6)};font:${caption};color:var(--text-secondary)}`,
    `footer a{color:var(--text-secondary);min-height:${px(size.target)};display:inline-flex;align-items:center}`,
    `form{display:grid;gap:${px(space.x4)};margin:${px(space.x6)} 0}`,
    `label{display:grid;gap:${px(space.x2)};font:${cssFont('label')}}`,
    // A label beside its field, not around it, stands as near to it as the label's own gap.
    `label[for]{margin-bottom:${px(-space.x2)}}`,
    `[role=radiogroup]>p{margin:0 0 ${px(space.x1)};font:${cssFont('label')}}`,
    `input,textarea,select{width:100%;min-height:${px(size.input)};padding:${px(space.x3)} ${px(space.x4)};border:${px(rule.control)} solid var(--rule);border-radius:var(--radius-control);background:var(--surface);color:var(--text);font:${body}}`,
    `textarea{min-height:${px(space.x12 * 3)};resize:vertical}`,
    // The checkbox and the radio as the app draws them. The browser's own have its margin and, in the
    // dark theme, its gray; a forced palette drops the fills, so there the browser draws them.
    `input[type=checkbox],input[type=radio]{appearance:none;display:grid;place-content:center;width:${checkbox};min-height:${checkbox};height:${checkbox};margin:0;padding:0;accent-color:var(--brand)}`,
    'input[type=checkbox]{border-radius:var(--radius-small)}',
    'input[type=radio]{border-radius:50%}',
    'input[type=checkbox]:checked{border-color:var(--brand);background:var(--brand)}',
    'input[type=radio]:checked{border-color:var(--brand)}',
    `input[type=checkbox]:checked::before{content:"";width:${px(space.x3)};height:${px(space.x3)};background:var(--on-brand);clip-path:${CHECK_SHAPE}}`,
    `input[type=radio]:checked::before{content:"";width:${px(size.radioDot)};height:${px(size.radioDot)};border-radius:50%;background:var(--brand)}`,
    '@media (forced-colors:active){input[type=checkbox],input[type=radio]{appearance:auto}input:checked::before{content:none}}',
    `label:has(input[type=checkbox]),label:has(input[type=radio]){grid-template-columns:${checkbox} 1fr;gap:${px(space.x3)};align-items:center;min-height:${px(size.target)};padding:${px(space.x2)} 0;font:${body}}`,
    `button{min-height:${px(size.button)};padding:${px(space.x2)} ${px(space.x4)};border:0;border-radius:var(--radius-control);background:var(--brand);color:var(--on-brand);box-shadow:var(--shadow-brand);font:${strong};cursor:pointer;justify-self:start}`,
    'button:hover{background:var(--brand-hover)}',
    `button:active{transform:scale(${String(motion.scale.press)})}`,
    `input[aria-invalid=true],textarea[aria-invalid=true]{border:${px(rule.fieldState)} solid var(--danger)}`,
    // A group of radios is no field with an edge: its radios carry the mark.
    '[role=radiogroup][aria-invalid=true] input{border-color:var(--danger)}',
    `[role=alert]{margin:${px(-space.x2)} 0 0;color:var(--danger);font:${caption}}`,
    `[role=status]{background:var(--well);border-radius:var(--radius-control);padding:${px(space.x3)}}`,
    'input[name=website],label:has(input[name=website]){display:none}',
    '[hidden]{display:none}',
  ];
}

/** The stylesheet of the legal and public information pages the API writes (DS-css). */
export const DOCUMENT_PAGE_CSS: string =
  FONT_FACE_CSS + '\n' + tokensCss() + '\n' + documentPageRules().join('\n');

// The take-over. The hero stays in the page's flow, so a visitor whose app never starts reads
// it as a plain page, and it is drawn over the app's root, which is set in the one box it keeps
// once the hero is removed: the viewport's, from its top left corner. Removing the hero then
// moves nothing of the app's. The body's margin is the one react-native-web clears when the
// app starts; cleared here, the hero does not move when that happens. The shell stops the
// page from scrolling, since the app scrolls inside itself; with scripting off the page
// scrolls, so the whole hero can be read.
const TAKE_OVER_RULES: readonly string[] = [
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
function publicHeroRules(): string[] {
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

/** The stylesheet of the server-written #os-hero on the four public pages (DS-css). */
export const PUBLIC_HERO_CSS: string = tokensCss() + '\n' + publicHeroRules().join('\n');

/** `font` and `letter-spacing` of a type role. */
function cssRole(role: TypeRole): string {
  return `font:${cssFont(role)};letter-spacing:${String(typeRoles[role].tracking)}em`;
}

/** What a tile of Explore is drawn in beside the colors every server page has. */
const TILE_COLOR_TOKENS = [
  'tabBarBg',
  'hoverBg',
  'pressedBg',
  'selectedBg',
  'tintViolet',
  'artStart',
  'artEnd',
  'artTint',
  'placeTint',
] as const satisfies readonly ColorToken[];

/** A token's color as the value of a property or of an SVG attribute on a page the server writes. */
export function cssColor(token: ColorToken): string {
  return `var(--${kebabCase(token)})`;
}

/** An issue's color on such a page. */
export function cssIssueColor(id: string): string {
  return `var(--issue-${id})`;
}

/** The tint an issue's icon stands on, on a page that has `issueTints`. */
export function cssIssueTint(id: string): string {
  return `var(--issue-${id}-tint)`;
}

/** A level's color on such a page, and the tint its mark stands on. */
export function cssLevelColor(id: string): { color: string; tint: string } {
  return { color: `var(--level-${id})`, tint: `var(--level-${id}-tint)` };
}

/** The tints of the issues for a theme. */
function issueTints(theme: ThemeName): string {
  const shade = theme === 'light' ? 'tintLight' : 'tintDark';
  return Object.entries(issue)
    .map(([id, value]) => `--issue-${id}-tint:${value[shade]}`)
    .join(';');
}

/** The colors of Explore's tiles for a theme: the drawings', the issues' and the levels'. */
function tileProperties(theme: ThemeName): string {
  const shade = theme === 'light' ? 'tintLight' : 'tintDark';
  return [
    ...TILE_COLOR_TOKENS.map((token) => `--${kebabCase(token)}:${color[theme][token]}`),
    ...Object.entries(issue).map(([id, value]) => `--issue-${id}:${value[theme]}`),
    ...Object.entries(level).flatMap(([id, value]) => [
      `--level-${id}:${value[theme]}`,
      `--level-${id}-tint:${value[shade]}`,
    ]),
    `--gradient-avatar:${linearGradientCss(gradient[theme].avatar)}`,
  ].join(';');
}

/**
 * The rules of Explore's first view as the server writes it, one per line: the bar or the rail, the
 * row of controls, the topics' room, the line over the list and its first tiles, with the map's
 * ground beside or above them. Every measure is the app's own, so the app takes its place unmoved.
 */
function exploreHeroRules(): string[] {
  const from = (width: number, rules: string): string =>
    `@media (min-width:${px(width)}){${rules}}`;
  const gap = space.x2;
  const hairline = `${px(rule.hairline)} solid var(--rule-soft)`;
  const raised = `background:var(--surface);box-shadow:var(--elevation-raised)`;
  const edged = `border:${hairline};${raised}`;
  const small = `display:inline-flex;align-items:center;justify-content:center;min-height:${px(size.buttonSmall)};padding:0 ${px(space.x2 + rule.hairline)};border-radius:${px(radius.full)};font:${cssFont('label')}`;
  const primary = 'background:var(--brand);color:var(--on-brand);box-shadow:var(--shadow-brand)';
  const wide = `display:flex;align-items:center;justify-content:center;min-height:${px(size.button)};border-radius:${px(radius.control)};font:${cssFont('bodyStrong')}`;
  const inset = space.x1 - rule.hairline;
  // Two tiles stand in the gutters from the window that leaves each as wide as a canvas needs.
  const roomyFrom = 2 * size.canvasMinCell + gap + 2 * gutter.regular;
  const rail = `.os-explore__rail{display:flex;width:${px(size.railIcon)}}`;
  const { two, three, four } = size.exploreResults;
  return [
    `:root{${tileProperties('light')};${issueTints('light')}}`,
    `@media (prefers-color-scheme:dark){:root{${tileProperties('dark')};${issueTints('dark')}}}`,
    `#os-hero{box-sizing:border-box;margin:0;display:flex;flex-direction:column;height:100vh;overflow:hidden;padding-top:var(--bar);background:var(--bg);color:var(--text);font:${cssFont('body')};--bar:0px;--side:${px(gutter.narrow)}}`,
    `#os-hero[data-app-bar]{--bar:${px(size.getAppBar)}}`,
    // The ground every rule below may change: `:where` weighs nothing.
    ':where(#os-hero *){box-sizing:border-box;margin:0}',
    ':where(#os-hero a){color:inherit;text-decoration:none}',
    ':where(#os-hero :is(button,input)){appearance:none;min-width:0;padding:0;border:0;background:none;color:inherit;font:inherit;letter-spacing:inherit}',
    ':where(#os-hero button){cursor:pointer}',
    `#os-hero :is(a,button):focus-visible{outline:${px(rule.focus)} solid var(--focus-ring);outline-offset:${px(rule.focusGap)}}`,
    ':where(#os-hero svg){display:block;flex:none}',
    // The bar of a visitor on a phone.
    `.os-explore__bar{display:flex;flex:none;align-items:center;justify-content:space-between;gap:${px(gap)};min-height:${px(size.visitorBar)};padding:0 ${px(space.x2)} 0 ${px(space.x4)};border-bottom:${hairline}}`,
    `.os-explore__lockup{display:flex;align-items:center;min-height:${px(size.chipSmall)};gap:${px(gap)};fill:var(--text)}`,
    '.os-explore__lockup stop{stop-color:var(--gradient-mark-start)}',
    '.os-explore__lockup stop+stop{stop-color:var(--gradient-mark-end)}',
    `.os-explore__name{height:${px(size.wordmarkCap.appBar)};width:auto}`,
    `.os-explore__ways{display:flex;align-items:center;gap:${px(space.x1)}}`,
    `.os-explore__ways a{${small}}`,
    '#os-hero .os-explore__sign-in{color:var(--brand-text)}',
    `#os-hero .os-explore__sign-up{${primary};padding:0 ${px(space.x3 + rule.hairline)}}`,
    // The rail of a wider window.
    `.os-explore__rail{display:none;position:relative;flex:none;flex-direction:column;align-items:center;padding:${px(space.x6)} 0 ${px(space.x4)};box-shadow:inset ${px(-rule.hairline)} 0 var(--rule-soft)}`,
    `.os-explore__rail .os-explore__lockup{margin-bottom:${px(space.x6)}}`,
    '.os-explore__rail .os-explore__name,.os-explore__word{display:none}',
    `.os-explore__places{display:flex;flex:1;flex-direction:column;gap:${px(space.x1)};width:100%;align-items:center}`,
    `.os-explore__place{display:flex;align-items:center;justify-content:center;width:${px(size.target)};min-height:${px(size.railItem)};border-radius:${px(radius.control)}}`,
    '#os-hero .os-explore__place--here{background:var(--tint-blue);color:var(--brand-text)}',
    `.os-explore__enter{display:flex;align-items:center;justify-content:center;width:${px(size.target)};height:${px(size.target)}}`,
    // The page.
    '.os-explore__page{display:flex;flex:1;min-width:0;min-height:0;flex-direction:row}',
    '.os-explore__main{display:flex;flex:1;min-width:0;min-height:0;flex-direction:column}',
    `.os-explore__controls{display:flex;flex:none;align-items:center;gap:${px(gap)};padding:${px(space.x2)} var(--side)}`,
    `.os-explore__field{display:flex;flex:1;min-width:0;align-items:center;gap:${px(gap)};height:${px(size.input)};padding:0 ${px(space.x4)};border:${px(rule.control)} solid var(--rule);border-radius:${px(radius.control)};background:var(--surface);cursor:text}`,
    `#os-hero :is(.os-explore__field,.os-explore__zip):has(input:focus){outline:${px(rule.fieldState)} solid var(--brand-text);outline-offset:${px(-rule.fieldState)}}`,
    // What a field reads while it is empty lies in the place of its text.
    '.os-explore__entry{display:grid;flex:1;min-width:0;align-items:center}',
    '.os-explore__entry>*{grid-area:1/1;min-width:0;width:100%}',
    '.os-explore__entry input{outline:0}',
    '.os-explore__empty{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--text-secondary);pointer-events:none}',
    '.os-explore__entry input:not(:placeholder-shown)+.os-explore__empty{visibility:hidden}',
    '#os-hero :is(.os-explore__field,.os-explore__code)>svg{color:var(--text-secondary)}',
    '.os-explore__long{display:none}',
    `.os-explore__button{display:flex;flex:none;align-items:center;justify-content:center;gap:${px(gap)};min-width:${px(size.button)};height:${px(size.button)};${edged};border-radius:${px(radius.control)};font:${cssFont('bodyStrong')}}`,
    // The topics under their heading, in a line that runs out at the edge of a phone.
    `.os-explore__issues{display:grid;flex:none;grid-template-columns:minmax(0,1fr) auto;align-items:center;column-gap:${px(space.x3)};padding:0 var(--side)}`,
    `.os-explore__issues-name{${cssRole('label')}}`,
    `.os-explore__issues-all{display:flex;grid-area:1/2;align-items:center;min-height:${px(size.target)};color:var(--brand-text);font:${cssFont('bodyStrong')}}`,
    // Its chips' shadow and focus ring have their room inside what is cut.
    `.os-explore__topics{display:flex;grid-column:1/-1;gap:${px(gap)};height:${px(size.chip + space.x2 + space.x4)};margin:${px(-space.x2)} calc(-1*var(--side)) ${px(-space.x4)};padding:${px(space.x2)} 0 ${px(space.x4)} var(--side);overflow:hidden}`,
    `.os-explore__topic{display:flex;flex:none;height:${px(size.chip)};border-radius:${px(radius.control)};${raised}}`,
    `.os-explore__chip{display:flex;align-items:center;gap:${px(gap)};padding:0 ${px(space.x1)} 0 ${px((size.chip - size.chipSmall) / 2)};border-radius:${px(radius.control)};white-space:nowrap;${cssRole('label')}}`,
    `#os-hero .os-explore__chip[aria-checked=true]{padding:0 ${px(space.x3)};background:var(--tint-blue);color:var(--brand-text);box-shadow:inset 0 0 0 ${px(rule.tab)} var(--brand-text)}`,
    `.os-explore__heart{display:flex;align-items:center;justify-content:center;width:${px(size.target)};border-radius:${px(radius.control)};color:var(--text-secondary)}`,
    `.os-explore__hint{grid-column:1/-1;padding-top:${px(space.x2)};color:var(--text-secondary);${cssRole('caption')}}`,
    `.os-explore__topics i{flex:none;width:${px(2 * size.target)};height:${px(size.chip)};border-radius:${px(radius.small)};background:var(--well)}`,
    '.os-explore__card{display:none}',
    '.os-explore__panes{display:flex;flex:1;min-width:0;min-height:0;flex-direction:column}',
    '.os-explore__map{display:none;flex:none;background:var(--well)}',
    '.os-explore__results{flex:1;min-height:0}',
    `.os-explore__line{display:flex;align-items:center;gap:${px(space.x3)};min-height:${px(size.target)};padding:${px(space.x3)} var(--side) ${px(space.x2)}}`,
    `.os-explore__title{flex:1;min-width:0;${cssRole('label')}}`,
    `.os-explore__views{display:flex;gap:${px(space.pip)};padding:${px(inset)};border-radius:${px(radius.control)};background:var(--well)}`,
    `.os-explore__view{display:flex;align-items:center;gap:${px(gap)};min-height:${px(size.segmented)};padding:0 ${px(space.x3)};border-radius:${px(radius.control - inset)};font:${cssFont('label')}}`,
    '#os-hero .os-explore__view[aria-pressed=true]{background:var(--selected-bg);color:var(--on-brand);box-shadow:var(--shadow-brand)}',
    // The field for a ZIP code, which only the app reads.
    // It is part of the list, which on a narrow phone reaches half a tile's gap over each edge.
    `.os-explore__ask{display:grid;gap:${px(gap)};padding:0 calc(var(--side) - ${px(space.pip / 2)}) ${px(space.x3)}}`,
    `.os-explore__where{display:flex;align-items:center;gap:${px(space.x3)}}`,
    `.os-explore__prompt{flex:1;min-width:0;${cssRole('label')}}`,
    `.os-explore__near{${small};gap:${px(gap)};padding:0 ${px(space.x3)};${edged}}`,
    `.os-explore__near svg{margin:${px((typeRoles.label.lineHeight - size.icon.medium) / 2)} 0}`,
    `.os-explore__zip{display:flex;align-items:center;gap:${px(gap)};min-height:${px(size.landing.fieldHeight)};padding:0 ${px(gap)} 0 ${px(space.x4)};border-radius:${px(radius.row)};${raised}}`,
    `.os-explore__code{display:flex;flex:1;min-width:0;align-self:stretch;align-items:center;gap:${px(gap)};cursor:text}`,
    `.os-explore__go{${wide};padding:0 ${px(space.x4 + rule.hairline)};${primary}}`,
    // A press is seen at once, and until the app has carried it out.
    '#os-hero :is(.os-explore__button,.os-explore__near,.os-explore__view[aria-pressed=false],.os-explore__issues-all,.os-explore__chip[aria-checked=false],.os-explore__heart):is(:active,[data-os-pressed]){background:var(--pressed-bg)}',
    '#os-hero .os-explore__go:is(:active,[data-os-pressed]){background:var(--brand-hover)}',
    `@media (hover:hover){#os-hero :is(.os-explore__button,.os-explore__near,.os-explore__chip[aria-checked=false],.os-explore__heart):hover:not(:active,[data-os-pressed]){background:var(--hover-bg)}}`,
    // The tiles, edge to edge on a narrow phone.
    `.os-explore__grid{display:grid;grid-template-columns:1fr 1fr;gap:${px(space.pip)};padding:0;list-style:none}`,
    '.os-explore__cell{aspect-ratio:4/5;overflow:hidden;background:var(--well)}',
    '.os-explore__cell a{display:block}',
    '.os-explore__cell svg{width:100%;height:auto}',
    '.os-explore__cell text{font-family:var(--font-sans)}',
    // What a person with an account has at the foot of a phone.
    `.os-explore__tabs{display:flex;flex:none;padding:${px(space.x1)} ${px(space.x2)} 0;border-top:${hairline};min-height:${px(size.tabBar)};background:var(--tab-bar-bg);color:var(--text-secondary)}`,
    '.os-explore__tabs a{display:flex;flex:1 1 auto;flex-direction:column;align-items:center;justify-content:center}',
    `.os-explore__tabs i{padding:${px(space.pip)} ${px(space.x4)};border-radius:${px(radius.full)}}`,
    `.os-explore__tabs .os-explore__word{display:block;font:${cssFont('caption')}}`,
    '#os-hero .os-explore__tab--here{color:var(--brand-text)}',
    '.os-explore__tab--here i{background:var(--tint-blue)}',
    `.os-explore__tabs .os-explore__tab--here .os-explore__word{font:${cssFont('captionStrong')}}`,
    // Five equal places from the window that leaves each as wide as the longest word.
    from(5 * (size.target + space.x6 + space.x1) + 2 * space.x2, '.os-explore__tabs a{flex:1 1 0}'),
    from(
      gutter.narrowBelow,
      `#os-hero{--side:${px(gutter.regular)}}.os-explore__bar{padding-right:${px(space.x3)}}`,
    ),
    from(
      roomyFrom,
      `.os-explore__grid{gap:${px(gap)};padding:0 var(--side)}.os-explore__cell{border-radius:var(--radius-row)}.os-explore__ask{padding-left:var(--side);padding-right:var(--side)}`,
    ),
    from(
      breakpoints.medium,
      '.os-explore__bar,.os-explore__tabs,.os-explore__short,.os-explore__views{display:none}.os-explore__long{display:inline}' +
        rail +
        // The topics that fit whole: the line after the first begins under what is cut.
        `.os-explore__issues-name{display:none}.os-explore__topics{grid-area:1/1;flex-wrap:wrap;align-content:flex-start;gap:${px(size.chip)} ${px(gap)};margin:${px(-space.x2)} ${px(-space.x2)} ${px(-space.x4)};padding:${px(space.x2)} ${px(space.x2)} ${px(space.x4)}}.os-explore__issues{padding-bottom:${px(space.x3)}}` +
        `.os-explore__map{display:block;height:min(${px(size.explore.mapHeight)},(100vh - var(--bar))*.4);margin:0 var(--side);border-radius:var(--radius-card)}` +
        `.os-explore__results{padding-top:${px(space.x2)}}.os-explore__line{padding-top:0;padding-bottom:0}` +
        `.os-explore__ask{display:flex;flex-wrap:wrap;align-items:center;gap:${px(gap)} ${px(space.x6)}}.os-explore__where{flex:1 1 auto}.os-explore__zip{flex:1 1 ${px(size.landing.people)};max-width:${px(size.landing.field)}}` +
        `.os-explore__grid{grid-template-columns:repeat(auto-fill,minmax(${px(size.canvasMinCell)},1fr))}`,
    ),
    from(
      breakpoints.expanded,
      `.os-explore__rail{width:${px(size.rail)};align-items:stretch;padding-left:${px(space.x3)};padding-right:${px(space.x3)}}` +
        `.os-explore__rail .os-explore__lockup{padding:0 ${px(space.x3)}}.os-explore__rail .os-explore__name{display:block;height:${px(size.wordmarkCap.rail)}}` +
        '.os-explore__places{align-items:stretch}.os-explore__word{display:inline}.os-explore__enter{display:none}' +
        `.os-explore__issues{padding-bottom:${px(space.x4)}}` +
        `.os-explore__place{width:auto;justify-content:flex-start;gap:${px(space.x3)};padding:0 ${px(space.x3)}}.os-explore__place--here{font:${cssFont('bodyStrong')}}` +
        `.os-explore__card{display:grid;gap:${px(gap)};padding:${px(space.rowPadding)};border-radius:${px(radius.row)};font:${cssFont('label')};${raised}}.os-explore__card a{${wide}}#os-hero .os-explore__card .os-explore__sign-up{border-radius:${px(radius.control)}}` +
        `.os-explore__controls{gap:${px(space.x3)};padding-top:${px(space.x3)};padding-bottom:${px(space.x3)}}.os-explore__field{min-width:${px(size.explore.fieldMin)}}.os-explore__button{padding:0 ${px(space.x4)}}` +
        `.os-explore__panes{flex-direction:row}.os-explore__results{order:0;flex:none;width:${px(two)};padding:0 ${px(space.x4)} 0 var(--side)}.os-explore__line,.os-explore__ask,.os-explore__grid{padding-left:0;padding-right:0}` +
        `.os-explore__map{order:1;flex:1;height:auto;margin:0;border-radius:${px(radius.card)} 0 0 0}.os-explore__grid{grid-template-columns:1fr 1fr}`,
    ),
    from(
      windowFrom.three,
      `.os-explore__results{width:${px(three)}}.os-explore__grid{grid-template-columns:repeat(3,1fr)}`,
    ),
    from(
      windowFrom.four,
      `.os-explore__results{width:${px(four)}}.os-explore__grid{grid-template-columns:repeat(4,1fr)}`,
    ),
    ...TAKE_OVER_RULES,
    // The view covers the window, so the app beneath it is drawn when the view goes: nothing of it can be
    // reached, read out or seen to move before.
    '#os-hero~#root{visibility:hidden}',
    // With scripting off the whole list can be read.
    '@media (scripting:none){#os-hero{height:auto;overflow:visible}}',
  ];
}

/**
 * The rules of the landing's first view as the server writes it, one per line: the top bar, the
 * headline with the ways in, one office, then the steps and the end in words. It scrolls in its own
 * box, as the app's page does, until the app takes its place.
 */
function landingHeroRules(): string[] {
  const from = (width: number, rules: string): string =>
    `@media (min-width:${px(width)}){${rules}}`;
  const { side, field, fieldHeight } = size.landing;
  const percent = (share: number): string => `${String(Math.round(1e4 * share) / 100)}%`;
  const vw = (share: number): string => `${String(Math.round(1e4 * share) / 100)}vw`;
  const alphaHex = (alpha: number): string =>
    Math.round(alpha * 255)
      .toString(16)
      .padStart(2, '0');
  /** One of its two lights, a round fade beside an edge; in the dark theme it is weaker. */
  const light = (form: 'wide' | 'tall', which: 'coral' | 'sky', share: number): string => {
    const { x, y, reach } = landingLights[form][which];
    const stops = landingLights[which].map(
      ([at, strength]) => `${glow[which].color}${alphaHex(strength * share)} ${percent(at)}`,
    );
    const middle = vw(y);
    return `radial-gradient(circle ${vw(reach)} at ${vw(x)} ${which === 'coral' ? middle : `calc(100% - ${middle})`},${stops.join(',')})`;
  };
  const { x, y, rx, ry, stops: nightStops } = landingNight;
  const night = `radial-gradient(${rx} ${ry} at ${x} ${y},${nightStops.map(([ink, at]) => `${ink} ${String(100 * at)}%`).join(',')})`;
  const { inDark } = landingLights;
  const darkSky = (form: 'wide' | 'tall'): string =>
    `@media (prefers-color-scheme:dark){.os-landing__sky{background:${light(form, 'coral', inDark.coral)},${light(form, 'sky', inDark.sky)},${night}}}`;
  /** One of the hero's own two lights, as the app draws them on a narrow window in the light theme. */
  const own = (which: 'coral' | 'sky'): string => {
    const { color: ink, peak, fadeAt, centre, radius: far } = glow[which];
    const [across, down] = centre;
    const [left, top] =
      which === 'coral'
        ? [percent(1 - across), vw(down)]
        : [percent(across), `calc(100% - ${vw(down)})`];
    return `radial-gradient(circle ${vw(far)} at ${left} ${top},${ink}${alphaHex(peak)} 0%,${ink}00 ${percent(fadeAt)})`;
  };
  const sky = `background:${own('coral')},${own('sky')},var(--gradient-hero);background-color:var(--brand)`;
  // A wide window's stage: one of its points as a length, so all that stands on it grows with the window.
  const wide = landingWide;
  const on = (points: number): string => `calc(${String(points)}*var(--u))`;
  const sized = ([points, least]: readonly [number, number]): string =>
    `max(${px(least)},${on(points)})`;
  const lined = (role: 'posterWide' | 'title' | 'posterEnd'): string => {
    const { size: at, lineHeight, tracking } = typeRoles[role];
    return `line-height:${String(Math.round((1000 * lineHeight) / at) / 1000)};letter-spacing:${String(tracking)}em`;
  };
  const white = 'background:var(--on-hero);color:var(--hero-ink)';
  /** A way in: small and white in a narrow window, its target higher than what is drawn. */
  const pill = `position:relative;display:inline-flex;align-items:center;min-height:${px(size.buttonSmall)};padding:0 ${px(space.x3)};border:${px(rule.control)} solid transparent;border-radius:${px(radius.control)};${white};font:${cssFont('label')}`;
  const reach = (size.buttonSmall - size.target) / 2;
  /** The office under the words, as wide as the room the app leaves under them. */
  const cardUnder = (ends: number, most: number): string =>
    `width:min(${px(most)},calc((100vh - ${px(ends + landingFirst.room)})/${String(landingFirst.aspect)}))`;
  const { compact: endCompact, medium: endMedium } = landingFirst.ends;
  const go = `display:flex;align-items:center;justify-content:center;min-height:${px(size.buttonLarge)};padding:0 ${px(space.x6)};border-radius:${px(radius.control)};background:var(--on-hero);color:var(--hero-ink);font:${cssFont('bodyStrong')}`;
  return [
    `:root{${tileProperties('light')}}`,
    `@media (prefers-color-scheme:dark){:root{${tileProperties('dark')}}}`,
    `#os-hero{box-sizing:border-box;margin:0;height:100vh;overflow-x:hidden;overflow-y:auto;background:var(--bg);color:var(--text);font:${cssFont('body')};--side:${px(side.compact)}}`,
    ':where(#os-hero *){box-sizing:border-box;margin:0}',
    ':where(#os-hero a){color:inherit;text-decoration:none}',
    `#os-hero a:focus-visible{outline:${px(rule.focus)} solid var(--on-hero);outline-offset:${px(rule.focusGap)}}`,
    ':where(#os-hero :is(button,input)){appearance:none;min-width:0;padding:0;border:0;background:none;color:inherit;font:inherit;letter-spacing:inherit}',
    ':where(#os-hero button){cursor:pointer}',
    `#os-hero button:focus-visible{outline:${px(rule.focus)} solid var(--focus-ring);outline-offset:${px(rule.focusGap)}}`,
    ':where(#os-hero svg){display:block;flex:none}',
    '#os-hero :is(h1,h2),.os-landing__claim,.os-landing__line{text-wrap:balance}',
    `.os-landing__sky{${sky};color:var(--on-hero)}`,
    darkSky('tall'),
    `.os-landing__first{display:flex;flex-direction:column;min-height:100vh;padding-top:${px(space.x3)}}`,
    `.os-landing__bar{display:flex;align-items:center;justify-content:space-between;min-height:${px(size.buttonSmall)};padding:0 var(--side)}`,
    `.os-landing__name{display:flex;align-items:center;gap:${px(space.x2)};fill:currentColor}`,
    '.os-landing__name path{fill:currentColor}',
    `.os-landing__name svg+svg{height:${px(size.wordmarkCap.appBar)};width:auto}`,
    `.os-landing__nav{display:flex;align-items:center;gap:${px(space.x2)}}.os-landing__nav a{${pill}}.os-landing__nav a::after{content:"";position:absolute;inset:${px(reach)} 0}.os-landing__nav .os-landing__up{display:none}`,
    `.os-landing__words{width:100%;max-width:${px(landingWords.compact + 2 * side.compact)};padding:${px(space.x6)} var(--side) 0}`,
    `.os-landing__words h1{${cssRole('displayHeroMedium')}}`,
    `.os-landing__claim{margin-top:${px(space.x3)};${cssRole('leadStrong')}}`,
    `.os-landing__go{${go}}.os-landing__words .os-landing__go{margin-top:${px(space.x6)};max-width:${px(field)}}`,
    `.os-landing__or{margin:${px(space.x3)} 0;font:${cssFont('label')}}`,
    // The field for a ZIP code, which only the app reads.
    `.os-landing__zip{display:flex;align-items:center;gap:${px(space.x2)};max-width:${px(field)};min-height:${px(fieldHeight)};padding:0 ${px(space.x2)} 0 ${px(space.x4)};border-radius:${px(radius.row)};background:var(--surface);color:var(--text);box-shadow:var(--shadow-featured)}`,
    `#os-hero .os-landing__zip:has(input:focus){outline:${px(rule.fieldState)} solid var(--brand-text);outline-offset:${px(-rule.fieldState)}}`,
    `.os-landing__code{display:flex;flex:1;min-width:0;align-self:stretch;align-items:center;gap:${px(space.x2)};cursor:text}.os-landing__code svg{color:var(--text-secondary)}`,
    // What the field reads while it is empty lies in the place of its text.
    '.os-landing__entry{display:grid;flex:1;min-width:0;align-items:center}.os-landing__entry>*{grid-area:1/1;min-width:0;width:100%}.os-landing__entry input{outline:0}',
    '.os-landing__empty{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--text-secondary);pointer-events:none}.os-landing__entry input:not(:placeholder-shown)+.os-landing__empty{visibility:hidden}',
    `.os-landing__show{display:flex;align-items:center;justify-content:center;min-height:${px(size.button)};padding:0 ${px(space.x4 + rule.hairline)};border-radius:${px(radius.control)};background:var(--brand);color:var(--on-brand);box-shadow:var(--shadow-brand);font:${cssFont('bodyStrong')}}`,
    '#os-hero .os-landing__show:is(:active,[data-os-pressed]){background:var(--brand-hover)}',
    '@media (scripting:none){.os-landing__or,.os-landing__zip{display:none}}',
    `.os-landing__card{display:block;${cardUnder(endCompact, landingScene.tile.compact)};margin:auto;border-radius:${px(radius.row)};overflow:hidden;box-shadow:var(--shadow-overlay);background:var(--surface)}.os-landing__card svg{width:100%;height:auto}.os-landing__card text{font-family:var(--font-sans)}`,
    `@media (scripting:enabled) and (max-height:${px(endCompact + landingFirst.room + landingFirst.least)}){.os-landing__card{display:none}}`,
    `.os-landing__step{max-width:${px(size.landingMax.base)};margin:0 auto;padding:${px(2 * space.x12)} var(--side) 0}`,
    `.os-landing__step h2{margin:${px(space.x3)} 0;${cssRole('display')}}`,
    `.os-landing__label{color:var(--brand-text);text-transform:uppercase;${cssRole('eyebrow')}}`,
    `.os-landing__line{color:var(--text-secondary);${cssRole('leadCompact')}}`,
    `.os-landing__end{display:grid;justify-items:center;gap:${px(space.x6)};margin-top:${px(2 * space.x12)};padding:${px(3 * space.x12)} var(--side);border-radius:${px(radius.hero)} ${px(radius.hero)} 0 0;text-align:center}`,
    `.os-landing__end h2{${cssRole('displayHero')}}`,
    from(
      breakpoints.medium,
      `#os-hero{--side:${px(side.medium)}}.os-landing__nav .os-landing__up{display:inline-flex}.os-landing__words{max-width:${px(landingWords.medium + 2 * side.medium)};padding-top:${px(space.x8)}}.os-landing__words h1,.os-landing__step h2{${cssRole('posterMedium')}}.os-landing__claim{${cssRole('title')}}.os-landing__words .os-landing__go{margin-top:${px(space.x8)}}.os-landing__card{${cardUnder(endMedium, landingScene.tile.medium)}}`,
    ),
    from(
      breakpoints.expanded,
      `#os-hero{--side:${px(side.expanded)}}.os-landing__words{max-width:${px(landingWords.expanded + 2 * side.expanded)}}.os-landing__words h1{${cssRole('posterWide')}}.os-landing__claim{margin-top:${px(space.x6)}}` +
        `.os-landing__end h2{${cssRole('posterEnd')}}`,
    ),
    `@media (min-width:${px(wide.least.width)}) and (min-height:${px(wide.least.height)}){` +
      `#os-hero{--u:min(100vw/${String(wide.width)},100vh/${String(wide.height)});--at:calc((100vw - ${String(wide.width)}*var(--u))/2);--from:calc((100vh - ${String(wide.height)}*var(--u))/2)}` +
      `.os-landing__first{display:block;position:relative;height:100vh;padding:0}.os-landing__first .os-landing__bar{min-height:${px(wide.header)};padding:0 calc(var(--at) + ${on(wide.left)})}` +
      `.os-landing__name svg{width:${px(wide.markSide)};height:${px(wide.markSide)}}.os-landing__name svg+svg{height:${px(wide.mark)}}.os-landing__nav{gap:${px(space.x2)}}.os-landing__nav a{min-height:${px(size.target)};padding:0 ${px(space.x4)};font:${cssFont('bodyStrong')}}.os-landing__nav a:not(.os-landing__in){background:none;color:inherit}.os-landing__nav a:first-child{border:0}.os-landing__nav .os-landing__up{border-color:currentColor}` +
      `.os-landing__first .os-landing__words{position:absolute;max-width:none;left:calc(var(--at) + ${on(wide.left)});top:calc(var(--from) + ${on(wide.top)});width:${on(wide.hero.room)};padding:0}` +
      `.os-landing__first h1{max-width:none;font-size:${sized(wide.hero.title)};${lined('posterWide')}}` +
      `.os-landing__first .os-landing__claim{margin-top:${on(wide.hero.lineGap)};max-width:${on(wide.hero.lineRoom)};font-size:${sized(wide.hero.line)};${lined('title')}}` +
      `.os-landing__words .os-landing__go{margin-top:${on(wide.hero.waysGap)}}.os-landing__words .os-landing__go,.os-landing__zip{max-width:${px(wide.field)}}` +
      `.os-landing__card{display:block;position:absolute;margin:0;left:calc(var(--at) + ${on(wide.office.x)});right:auto;top:calc(var(--from) + ${on(wide.office.y)});width:${on(wide.office.width)};border-radius:${px(radius.card)}}` +
      `.os-landing__end h2{font-size:${sized(wide.end.title)};${lined('posterEnd')}}` +
      `.os-landing__sky{background:${light('wide', 'coral', 1)},${light('wide', 'sky', 1)},var(--gradient-hero)}${darkSky('wide')}}`,
    ...TAKE_OVER_RULES,
    '#os-hero~#root{visibility:hidden}',
    '@media (scripting:none){#os-hero{height:auto;overflow:visible}}',
  ];
}

/**
 * The measures of sign-in on a wide window, which the app works out from the same tokens: what the
 * window's height is centered on, the least room over the headline, and the room round and in the panel.
 */
export const signInMeasures = {
  centered:
    2 * typeRoles.displayHero.lineHeight +
    space.x3 +
    2 * typeRoles.body.lineHeight +
    space.x8 +
    ((size.feedColumn - 2 * space.x3) / 3) * (5 / 4),
  leastTop: 2 * space.x12,
  edge: space.x4,
  side: space.x8 + space.x2,
  foot: space.x8,
} as const;

/**
 * The rules of sign-in's first view as the server writes it, one per line: the gradient band over the
 * form, or its panel beside it on a wide window, and the form. Every measure is the app's own.
 */
function signInHeroRules(): string[] {
  const from = (width: number, rules: string): string =>
    `@media (min-width:${px(width)}){${rules}}`;
  const { centered, leastTop, edge, side, foot } = signInMeasures;
  const colors = (theme: ThemeName): string =>
    (['hoverBg', 'pressedBg'] as const)
      .map((token) => `--${kebabCase(token)}:${color[theme][token]}`)
      .join(';');
  /** A share of the panel's own width, `--w`. */
  const share = (part: number): string => `${String(part)}*var(--w)`;
  const light = (which: 'coral' | 'sky'): string => {
    const { color: ink, peak, fadeAt, centre, radius: far } = glow[which];
    const [across, down] = centre;
    const at =
      which === 'coral'
        ? `calc(100% - ${share(across)}) calc(${share(down)})`
        : `calc(${share(across)}) calc(100% - ${share(down)})`;
    return `radial-gradient(circle calc(${share(far)}) at ${at},${rgba(ink, peak)} 0%,${rgba(ink, 0)} ${percent(fadeAt)})`;
  };
  const painted = `${String(100 * gradient.light.hero.size)}%`;
  /** Where a heading starts under the top of a wide window, less what stands over it. */
  const top = (over: number): string => {
    const middle = `(100vh - var(--bar) - ${px(centered)})/2`;
    const less = px(over);
    return (
      `padding-top:calc(max(${px(leastTop)},${middle}) - ${less});` +
      `padding-top:calc(max(${px(leastTop)},round(${middle},1px)) - ${less})`
    );
  };
  const headUnder = space.x2;
  // The panel's half of a wide window has its edge beside what both halves share.
  const half = `(50vw - ${px(edge / 2)})`;
  return [
    `:root{${colors('light')}}`,
    `@media (prefers-color-scheme:dark){:root{${colors('dark')}}}`,
    `#os-hero{box-sizing:border-box;margin:0;display:flex;flex-direction:column;height:100vh;overflow-x:hidden;overflow-y:auto;padding-top:var(--bar);background:var(--bg);color:var(--text);font:${cssFont('body')};--bar:0px;--side:${px(gutter.narrow)};--w:(100vw - ${px(2 * space.x3)})}`,
    `#os-hero[data-app-bar]{--bar:${px(size.getAppBar)}}`,
    ':where(#os-hero *){box-sizing:border-box;margin:0}',
    ':where(#os-hero a){color:inherit;text-decoration:none}',
    ':where(#os-hero :is(button,input)){appearance:none;min-width:0;padding:0;border:0;background:none;color:inherit;font:inherit;letter-spacing:inherit}',
    ':where(#os-hero button){cursor:pointer}',
    `#os-hero :is(a,button):focus-visible{outline:${px(rule.focus)} solid var(--focus-ring);outline-offset:${px(rule.focusGap)}}`,
    ':where(#os-hero svg){display:block;flex:none}',
    `.os-sign-in__hero{display:flex;flex:1 0 auto;margin:${px(space.x3)} ${px(space.x3)} ${px(space.x6)};padding:${px(space.x4)} ${px(space.x6)} ${px(space.x6)};border-radius:${px(radius.hero)};color:var(--on-hero);background:${light('coral')},${light('sky')},var(--gradient-hero) 0 50%/${painted} ${painted}}`,
    '.os-sign-in__column{display:flex;flex:1;min-width:0;flex-direction:column}',
    `.os-sign-in__name{display:flex;align-items:center;gap:${px(space.x2)}}`,
    `.os-sign-in__name svg{height:${px(Math.round(size.wordmarkCap.appBar * 1.5))};width:auto}.os-sign-in__name svg+svg{height:${px(size.wordmarkCap.appBar)}}`,
    `.os-sign-in__spare{flex:1 0 ${px(space.x6)}}`,
    `.os-sign-in__words{display:grid;gap:${px(space.x2)}}`,
    `.os-sign-in__claim{${cssRole('display')}}`,
    `.os-sign-in__line{max-width:${px(size.feedColumn)};color:var(--on-hero-secondary)}`,
    '.os-sign-in__side{flex:none;padding:0 var(--side)}',
    `.os-sign-in__form{width:100%;max-width:${px(size.authButtonMax)};margin:0 auto;padding-bottom:${px(space.x4)}}`,
    `.os-sign-in__head{display:none;align-items:center;min-height:${px(size.target)};margin-bottom:${px(headUnder)}}`,
    `.os-sign-in__back{display:flex;align-items:center;gap:${px(space.x2)};min-height:${px(size.button)};margin-left:${px(-space.x2 - rule.hairline)};padding:0 ${px(space.x2 + rule.hairline)};border-radius:${px(radius.control)};color:var(--brand-text);font:${cssFont('bodyStrong')}}`,
    '@media (hover:hover){#os-hero .os-sign-in__back:hover{background:var(--hover-bg)}}',
    '#os-hero .os-sign-in__back:active{background:var(--pressed-bg)}',
    // One who was sent here from a page of the app starts at the form on a phone.
    `.os-sign-in--asked .os-sign-in__hero{display:none}.os-sign-in--asked .os-sign-in__form{padding:${px(space.x3)} 0 ${px(space.x8)}}.os-sign-in--asked .os-sign-in__head{display:flex}`,
    `.os-sign-in__form h1{${cssRole('title')}}`,
    `.os-sign-in__body{margin-top:${px(space.x2)};color:var(--text-secondary)}`,
    `.os-sign-in__label{margin:${px(space.x4)} 0 ${px(space.x2)};${cssRole('label')}}`,
    `.os-sign-in__field{display:flex;min-height:${px(size.input)};padding:${px(space.x1)} ${px(space.x4)};border:${px(rule.control)} solid var(--rule);border-radius:${px(radius.control)};background:var(--surface);cursor:text}`,
    '.os-sign-in__field input{flex:1;outline:0}',
    `.os-sign-in__field:has(input:focus){outline:${px(rule.fieldState)} solid var(--brand-text);outline-offset:${px(-rule.fieldState)}}`,
    `.os-sign-in__go{display:flex;align-items:center;justify-content:center;width:100%;min-height:${px(size.buttonLarge)};margin-top:${px(space.x4)};padding:${px(space.x2 + rule.hairline)} ${px(space.x4 + rule.hairline)};border-radius:${px(radius.control)};background:var(--brand);color:var(--on-brand);box-shadow:var(--shadow-brand);font:${cssFont('bodyStrong')}}`,
    '#os-hero .os-sign-in__go:is(:active,[data-os-pressed]){background:var(--brand-hover)}',
    '@media (hover:hover){#os-hero .os-sign-in__go:hover{background:var(--brand-hover)}}',
    // The place the app keeps for the buttons of Apple and Google, whose own code draws them.
    `.os-sign-in__room{height:${px(2 * space.x3 + typeRoles.caption.lineHeight + size.target)}}.os-sign-in__room+.os-sign-in__room{height:${px(space.x3 + size.target)}}`,
    `.os-sign-in__legal{margin-top:${px(space.x4)};color:var(--text-secondary);text-align:center;${cssRole('caption')}}`,
    `.os-sign-in__legal a{color:var(--text);text-decoration:underline;text-decoration-color:var(--brand-text);text-decoration-thickness:${px(rule.underline)};text-underline-offset:${LINK_UNDERLINE_OFFSET}}`,
    from(gutter.narrowBelow, `#os-hero{--side:${px(gutter.regular)}}`),
    from(
      breakpoints.medium,
      `#os-hero .os-sign-in__hero{display:flex;flex-grow:2}.os-sign-in__claim{${cssRole('displayHeroMedium')}}` +
        '.os-sign-in__side{display:flex;flex:1 0 auto;flex-direction:column;justify-content:center}' +
        `#os-hero .os-sign-in__form{padding:0 0 ${px(space.x4)}}`,
    ),
    from(
      breakpoints.expanded,
      `#os-hero{flex-direction:row;--w:${half}}` +
        `#os-hero .os-sign-in__hero{display:block;flex:none;align-self:flex-start;width:calc${half};min-height:calc(100vh - var(--bar) - ${px(2 * edge)});margin:${px(edge)} 0 ${px(edge)} ${px(edge)};padding:0 ${px(side)} ${px(foot)}}` +
        `.os-sign-in__column{display:block;position:relative;width:min(${px(size.feedColumn)},50vw - ${px(edge + 2 * side)});margin:0 auto;${top(edge)}}` +
        `.os-sign-in__name{position:absolute;top:${px(foot)};left:0}.os-sign-in__name svg{height:${px(size.wordmarkCap.rail * 1.5)}}.os-sign-in__name svg+svg{height:${px(size.wordmarkCap.rail)}}` +
        `.os-sign-in__spare{display:none}.os-sign-in__words{gap:${px(space.x3)}}` +
        '.os-sign-in__side{display:block;flex:1 1 0;min-width:0}.os-sign-in__head{display:flex}' +
        `#os-hero .os-sign-in__form{width:min(${px(size.authButtonMax)},50vw - ${px(2 * gutter.regular)});padding-bottom:${px(space.x8)};${top(size.target + headUnder)}}`,
    ),
    from(
      // The panel's column has the room for the headline at its full size.
      2 * (size.landing.text + 2 * side + edge),
      `.os-sign-in__claim{${cssRole('displayHero')}}`,
    ),
    ...TAKE_OVER_RULES,
    '#os-hero~#root{visibility:hidden}',
    // Without a script nothing sends a code, so there is nothing to type or to press.
    '@media (scripting:none){.os-sign-in__label,.os-sign-in__field,.os-sign-in__go{display:none}}',
  ];
}

/** The stylesheet of the server-written #os-hero on sign-in (DS-css). */
export const SIGN_IN_HERO_CSS: string = tokensCss() + '\n' + signInHeroRules().join('\n');

/** The stylesheet of the server-written #os-hero on the landing (DS-css). */
export const LANDING_HERO_CSS: string = tokensCss() + '\n' + landingHeroRules().join('\n');

/** The stylesheet of the server-written #os-hero on Explore (DS-css). */
export const EXPLORE_HERO_CSS: string = tokensCss() + '\n' + exploreHeroRules().join('\n');

const EMAIL_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/**
 * The inline style values of the one email layout. Email clients load no web font and no
 * stylesheet, so each value is a complete declaration list: ink on white with one cobalt button,
 * no image, no gradient and no Run red. The lockup at its top is email-mark.ts's.
 */
export const EMAIL_STYLES = {
  ...EMAIL_MARK_STYLES,
  body: `margin:0;padding:0;background:${fixed.emailBg};color:${fixed.ink};font-family:${EMAIL_SANS};font-size:16px;line-height:24px`,
  container: 'max-width:480px;margin:0 auto;padding:32px 16px',
  heading: 'margin:0 0 16px;font-size:20px;line-height:28px;font-weight:700',
  paragraph: 'margin:0 0 16px',
  code: `margin:0 0 16px;font-family:${EMAIL_SANS};font-size:28px;line-height:36px;font-weight:800;letter-spacing:2px;font-variant-numeric:tabular-nums`,
  button: `display:inline-block;padding:12px 20px;background:${color.light.brand};color:${color.light.onBrand};text-decoration:none;font-weight:700;border-radius:${String(radius.control)}px`,
  link: `color:${fixed.ink};text-decoration:underline`,
  rule: `border:0;border-top:1px solid ${color.light.ruleSoft};margin:24px 0`,
  footer: `margin:0;font-size:13px;line-height:20px;color:${color.light.textSecondary}`,
} as const;
