// The first screen of a page with a hero as the server writes it, a person's, drawn in the places the
// app draws it in (DS-css). The page's summary follows it in the document, for a browser without scripts.
import { appBarRules, frameRules } from './css-frame.ts';
import { publicHeroRules, TAKE_OVER_RULES } from './css-summary.ts';
import {
  cssFont,
  cssRole,
  HERO_GROUND,
  kebabCase,
  LINK_UNDERLINE_OFFSET,
  px,
  WRAPS_AS_THE_APP,
} from './css-values.ts';
import { breakpoints, color, gutter, radius, rule, size, space, wordsFrom } from './tokens.ts';
import type { ThemeName } from './tokens.ts';
import { typeRoles } from './type.ts';

/**
 * The windows a title is fitted to beside its plate, by the least width of each: what large text leaves
 * of a phone's window (a browser enlarges the page and so narrows it), the phones people have, then the
 * two blocks of a wider window. The server fits it, for a stylesheet cannot.
 */
export const PAGE_FIT_FROM = [
  240, 260, 276, 288, 300, 312, 320, 340, 360, 375, 390, 412, 430, 480, 600, 768, 1024,
] as const;

/** The least window whose own words a title steps down for with one class for every phone. */
export const PHONES_FROM = 360;

/**
 * The class of a title whose plate is small, or stands above it, or whose own size steps down, in the
 * window that starts so wide.
 */
export const pageFitClass = (fit: 'small' | 'up' | 'less', from: number): string =>
  `os-page__title--${fit}-${String(from)}`;

/** The plate's side and its gap beside the title, as the app has them in the window. */
export function pagePlate(from: number): { sides: readonly [number, number]; gap: number } {
  const wide = from >= breakpoints.expanded;
  return {
    sides: [wide ? size.heroPlate.wide : size.heroPlate.base, size.heroPlate.small],
    gap: wide ? space.x6 : space.x4,
  };
}

/** The width of a hero's own content in the window that starts so wide. */
export function pageContent(from: number): number {
  const rail = from >= breakpoints.expanded ? size.rail : size.railIcon;
  const side = from < gutter.narrowBelow ? gutter.narrow : gutter.regular;
  return from < breakpoints.medium
    ? from - 2 * side
    : Math.min(from - rail - 2 * side, size.officeContent);
}

/** The height of the map card beside the page: the picture and one line of words under it. */
const MAP_ROOM =
  size.mapCardWide + Math.max(size.target, typeRoles.label.lineHeight + 2 * space.x3);

/**
 * The rules of the first screen of a page with a hero, one per line: the name on the hero, the office
 * and the date over its edge, the closed parts, and Follow and Discuss in a bar or on a card beside it.
 * With `fitted` 'enlarged' the plate keeps its side on every phone, as an office's does, and only a
 * window that large text narrows further has its title fitted.
 */
export function pageHeroRules({
  fitted: fits = 'always',
}: { fitted?: 'always' | 'enlarged' } = {}): string[] {
  const from = (width: number, rules: string): string =>
    `@media (min-width:${px(width)}){${rules}}`;
  const colors = (theme: ThemeName): string =>
    (['hoverBg', 'pressedBg', 'heroGlass', 'tabBarBg'] as const)
      .map((token) => `--${kebabCase(token)}:${color[theme][token]}`)
      .join(';');
  const raised = 'background:var(--surface);box-shadow:var(--elevation-raised)';
  const button = `display:flex;align-items:center;justify-content:center;min-height:${px(size.button)};padding:0 ${px(space.x4)};border-radius:${px(radius.control)};font:${cssFont('bodyStrong')};text-align:center`;
  const quiet = `display:inline-flex;align-items:center;min-height:${px(size.button)};padding:0 ${px(space.x2 + rule.hairline)};border-radius:${px(radius.control)};color:var(--brand-text);font:${cssFont('bodyStrong')}`;
  const under = space.x8 + space.x3;
  const beside = size.actionCard + size.columnGap;
  const block = size.pageBlock + 2 * gutter.regular;
  const clamp = (lines: number): string =>
    `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${String(lines)};overflow:hidden`;
  const small = size.heroPlate.small;
  /** The window that starts at one of the widths a title is fitted to, and ends before the next. */
  const fitted = (index: number, rules: string): string => {
    const [at, next] = [PAGE_FIT_FROM[index] ?? 0, PAGE_FIT_FROM[index + 1]];
    const least = index === 0 ? '' : `(min-width:${px(at)})`;
    const most = next === undefined ? '' : `(max-width:${px(next - 0.02)})`;
    return `@media ${[least, most].filter((each) => each !== '').join(' and ')}{${rules}}`;
  };
  return [
    `:root{${colors('light')}}`,
    `@media (prefers-color-scheme:dark){:root{${colors('dark')}}}`,
    // The bar of actions stands on the window's lower edge, so the page is as high as the app's own box.
    `#os-hero{box-sizing:border-box;margin:0;height:100%;overflow:hidden;padding-top:var(--bar);background:var(--bg);color:var(--text);font:${cssFont('body')};${WRAPS_AS_THE_APP};--bar:0px;--side:${px(gutter.narrow)};--w:100vw}`,
    `#os-hero[data-app-bar]{--bar:${px(size.getAppBar)}}`,
    ':where(#os-hero *){box-sizing:border-box;margin:0}',
    ':where(.os-page a){color:inherit;text-decoration:none}',
    ':where(.os-page button){appearance:none;min-width:0;padding:0;border:0;background:none;color:inherit;font:inherit;letter-spacing:inherit;cursor:pointer}',
    `.os-page :is(a,button):focus-visible{outline:${px(rule.focus)} solid var(--focus-ring);outline-offset:${px(rule.focusGap)}}`,
    ':where(.os-page svg){display:block;flex:none}',
    '.os-page{display:flex;flex-direction:column;height:100%}.os-page~*{display:none}',
    ...frameRules(),
    ...appBarRules(),
    '.os-page__row{display:flex;flex:1;min-height:0}',
    '.os-page__main{position:relative;display:flex;flex:1;min-width:0;flex-direction:column}',
    '.os-page__scroll{flex:1;min-height:0;overflow:hidden}',
    // The hero, with its two lower corners round.
    `.os-page__hero{padding-bottom:${px(under)};border-radius:0 0 ${px(radius.hero)} ${px(radius.hero)};color:var(--on-hero);background:${HERO_GROUND}}`,
    `.os-page__bar{display:flex;justify-content:space-between;padding:${px(space.x2)} var(--side) ${px(size.appBar - size.target)}}`,
    `.os-page__disc{display:flex;align-items:center;justify-content:center;width:${px(size.target)};height:${px(size.target)};border-radius:${px(radius.full)};background:var(--hero-glass)}`,
    '#os-hero .os-page__disc:focus-visible{outline-color:var(--on-hero)}',
    `.os-page__title{display:flex;align-items:center;gap:${px(space.x4)};padding:${px(space.x2)} var(--side) 0}`,
    '.os-page__name{flex:1;min-width:0}',
    `.os-page__heading{${cssRole('title')};${clamp(3)};overflow-wrap:break-word}`,
    `.os-page__byline{color:var(--on-hero-secondary)}.os-page__heading+.os-page__byline{margin-top:${px(space.x2)}}`,
    `.os-page__plate{display:flex;flex:none;align-items:center;justify-content:center;width:${px(size.heroPlate.base)};height:${px(size.heroPlate.base)};border-radius:var(--radius-card);overflow:hidden;background:${color.light.surface};color:var(--hero-ink);box-shadow:var(--shadow-featured);${cssRole('initialsLg')}}`,
    '.os-page__plate img{display:block;width:100%;height:100%;object-fit:cover;background:var(--well)}',
    ...PAGE_FIT_FROM.filter((width) => fits === 'always' || width < wordsFrom.wholeLabels).map(
      (width, index) =>
        fitted(
          index,
          (fits === 'always'
            ? `.${pageFitClass('small', width)} .os-page__plate{width:${px(small)};height:${px(small)}}`
            : '') +
            `#os-hero .${pageFitClass('up', width)}{flex-direction:column-reverse;align-items:flex-start;gap:${px(space.x4)}}.${pageFitClass('up', width)} .os-page__name{flex:none;width:100%}.${pageFitClass('up', width)} h1{display:block}` +
            // A word that has no room even there steps the title down.
            (width < PHONES_FROM
              ? `.${pageFitClass('less', width)} h1{${cssRole('heading')}}`
              : ''),
        ),
    ),
    `@media (max-width:${px(breakpoints.medium - 0.02)}){.os-page__title--less .os-page__heading{${cssRole('heading')}}}`,
    // What rides over the hero's edge: the office, the race and the one date.
    `.os-page__over{display:grid;grid-template-columns:minmax(0,1fr);gap:${px(space.x2 + space.pip)};margin-top:${px(-size.heroOverlap)};padding:0 var(--side)}`,
    `.os-page__office{display:flex;align-items:center;min-height:${px(size.listRowMin)};padding:${px(space.x2)} ${px(space.rowPadding)};border-radius:${px(radius.row)};${raised}}`,
    `.os-page__pin{display:flex;flex:none;align-items:center;justify-content:center;width:${px(size.target)};height:${px(size.target)};margin-right:${px(space.x3)};border-radius:${px(radius.small)};background:var(--tint-blue);color:var(--brand-text)}`,
    `.os-page__office>svg{margin-left:${px(space.x3)};color:var(--text-secondary)}`,
    '.os-page__said{flex:1;min-width:0}',
    `.os-page__said b{${cssRole('label')};${clamp(2)}}`,
    `.os-page__said span{display:block;color:var(--text-secondary);${cssRole('caption')}}.os-page__said .os-page__duty{color:var(--text)}`,
    `.os-page__date{padding:${px(space.x3 + space.pip)};border-radius:${px(radius.row)};${raised}}`,
    `.os-page__label{display:flex;align-items:center;gap:${px(space.x1)};color:var(--text-secondary);text-transform:uppercase;${cssRole('eyebrow')}}`,
    `.os-page__day{margin-top:${px(space.x1)};${cssRole('heading')}}`,
    `.os-page__line{margin-top:${px(space.x1)};color:var(--text-secondary);${cssRole('caption')}}`,
    `.os-page__none{height:${px(space.x4)}}`,
    // The quiet words under it.
    `.os-page__quiet{display:grid;justify-items:start;gap:${px(space.x1)};padding:${px(space.x3)} calc(var(--side) + ${px(space.rowPadding)}) 0}`,
    `.os-page__site{display:flex;align-items:center;min-height:${px(size.target)}}`,
    `.os-page__site a{color:var(--text);text-decoration:underline;text-decoration-color:var(--brand-text);text-decoration-thickness:${px(rule.underline)};text-underline-offset:${LINK_UNDERLINE_OFFSET};${cssRole('label')}}`,
    `.os-page__credit{margin-top:${px(space.x1)};color:var(--text-secondary);${cssRole('meta')}}`,
    // The parts of the page, each closed.
    `.os-page__more{padding:${px(space.x6)} var(--side) 0}`,
    `.os-page__more h2{padding-bottom:${px(space.x2)};color:var(--brand-text);text-transform:uppercase;${cssRole('eyebrow')}}`,
    `.os-page__part{display:flex;width:100%;align-items:center;text-align:left;gap:${px(space.x3)};min-height:${px(size.listRowMin)};padding:${px(space.x2)} 0;color:var(--brand-text)}`,
    // The space between its two lines is there to be read, and is no line of its own.
    `.os-page__part .os-page__said{white-space:normal}.os-page__part .os-page__said>*{${WRAPS_AS_THE_APP}}`,
    `.os-page__part b{display:block;color:var(--text);${cssRole('bodyStrong')}}`,
    `.os-page__claim{padding:${px(space.x6)} var(--side) 0}.os-page__claim button{margin-left:${px(-space.x2)};${quiet}}`,
    '.os-page__aside{display:none}',
    // Follow and Discuss: a bar on the window's lower edge.
    `.os-page__act{display:grid;flex:none;gap:${px(space.x1)};padding:${px(space.x3)} var(--side);border-top:${px(rule.hairline)} solid var(--rule-soft);background:var(--tab-bar-bg)}`,
    `.os-page__pair{display:grid;grid-template-columns:1fr 1fr;gap:${px(space.x2)}}`,
    `.os-page__follow{${button}}#os-hero button.os-page__follow{background:var(--brand);color:var(--on-brand);box-shadow:var(--shadow-brand)}`,
    'i.os-page__follow{background:var(--well)}',
    `.os-page__discuss{${button}}#os-hero .os-page__discuss{border:${px(rule.hairline)} solid var(--rule-soft);${raised}}`,
    // A press is seen at once, and until the app has carried it out.
    '#os-hero button.os-page__follow:is(:active,[data-os-pressed]){background:var(--brand-hover)}',
    '#os-hero :is(.os-page__discuss,.os-page__claim button,.os-page__aside button,.os-page__part,.os-page__office):is(:active,[data-os-pressed]){background:var(--pressed-bg)}',
    '@media (hover:hover){#os-hero button.os-page__follow:hover{background:var(--brand-hover)}#os-hero :is(.os-page__discuss,.os-page__office):hover{background:var(--hover-bg)}}',
    from(gutter.narrowBelow, `#os-hero{--side:${px(gutter.regular)}}`),
    from(
      breakpoints.medium,
      // The hero is a block of the page, a gutter wider than what stands under it.
      `#os-hero{--w:min(100vw - ${px(size.railIcon)},${px(size.authPanel)})}.os-page__scroll{padding-top:${px(space.x6)}}.os-page__block{width:100%;max-width:${px(size.officeContent + 2 * gutter.regular)};margin:0 auto}.os-page__hero{border-radius:${px(radius.hero)}}` +
        `.os-page__act{padding-left:max(var(--side),(100% - ${px(size.officeContent)})/2);padding-right:max(var(--side),(100% - ${px(size.officeContent)})/2)}`,
    ),
    from(
      breakpoints.expanded,
      `.os-page__block{max-width:${px(block)};padding-right:${px(beside)}}.os-page__hero{padding-bottom:${px(under + space.x2)}}` +
        `.os-page__title{flex-direction:row-reverse;gap:${px(space.x6)}}.os-page__plate{width:${px(size.heroPlate.wide)};height:${px(size.heroPlate.wide)}}` +
        // Beside the page: the card with the two, the map's room, and the way to claim the page.
        `.os-page__side{position:absolute;top:${px(space.x6)};right:calc(max(0px,(100% - ${px(block)})/2) + var(--side));display:grid;gap:${px(space.x4)};width:${px(size.actionCard)}}` +
        `.os-page__act{gap:${px(space.x3)};padding:${px(space.cardPadding)};border:0;border-radius:var(--radius-card);background:var(--surface);box-shadow:var(--elevation-card)}` +
        `.os-page__aside{display:grid;justify-items:start;gap:${px(space.x3)}}.os-page__aside i{width:100%;height:${px(MAP_ROOM)};border-radius:${px(radius.small)};background:var(--well)}.os-page__aside button{margin-left:${px(-space.x2)};${quiet}}` +
        '.os-page__claim,.os-page__part--where,.os-page__more--where{display:none}',
    ),
    ...TAKE_OVER_RULES,
    '#os-hero~#root{visibility:hidden}',
    // Without a script nobody comes to take the place of the view: the page is its summary.
    `@media (scripting:none){#os-hero .os-page{display:none}.os-page~*{display:revert}${publicHeroRules()
      .filter((line) => !TAKE_OVER_RULES.includes(line))
      .join('')}#os-hero{height:auto;overflow:visible}}`,
  ];
}
