// The frame round a page the server writes: a visitor's bar on a phone and the side navigation of a
// wider window, drawn in the places the app draws them in (DS-css).
import { cssFont, cssRole, px, under, UNSEEN } from './css-values.ts';
import { breakpoints, color, gutter, radius, rule, size, space, wordsFrom } from './tokens.ts';
import type { ThemeName } from './tokens.ts';

/** The one label button of a visitor's bar: small, round, and blue where it leads to an account. */
const primary = 'background:var(--brand);color:var(--on-brand);box-shadow:var(--shadow-brand)';

/** The rules of the frame, one per line. The page's own root is a column over a row with the side navigation. */
export function frameRules(): string[] {
  const from = (width: number, rules: string): string =>
    `@media (min-width:${px(width)}){${rules}}`;
  const gap = space.x2;
  const hairline = `${px(rule.hairline)} solid var(--rule-soft)`;
  const raised = `background:var(--surface);box-shadow:var(--elevation-raised)`;
  const small = `display:inline-flex;align-items:center;justify-content:center;min-height:${px(size.buttonSmall)};padding:0 ${px(space.x2 + rule.hairline)};border-radius:${px(radius.full)};font:${cssFont('label')}`;
  const wide = `display:flex;align-items:center;justify-content:center;min-height:${px(size.button)};border-radius:${px(radius.control)};font:${cssFont('bodyStrong')}`;
  return [
    // The bar of a visitor on a phone.
    `.os-frame__bar{display:flex;flex:none;align-items:center;justify-content:space-between;gap:${px(gap)};min-height:${px(size.visitorBar)};padding:0 ${px(space.x2)} 0 ${px(space.x4)};border-bottom:${hairline}}`,
    `.os-frame__lockup{display:flex;align-items:center;min-height:${px(size.chipSmall)};gap:${px(gap)};fill:var(--text)}`,
    '.os-frame__lockup stop{stop-color:var(--gradient-mark-start)}',
    '.os-frame__lockup stop+stop{stop-color:var(--gradient-mark-end)}',
    `.os-frame__name{height:${px(size.wordmarkCap.appBar)};width:auto}`,
    under(wordsFrom.visitorName, '.os-frame__bar .os-frame__name{display:none}'),
    `.os-frame__ways{display:flex;align-items:center;gap:${px(space.x1)}}`,
    `.os-frame__ways a{white-space:nowrap;${small}}`,
    '#os-hero .os-frame__sign-in{color:var(--brand-text)}',
    `#os-hero .os-frame__sign-up{${primary};padding:0 ${px(space.x3 + rule.hairline)}}`,
    // The rail of a wider window.
    `.os-frame__rail{display:none;position:relative;flex:none;flex-direction:column;align-items:center;padding:${px(space.x6)} 0 ${px(space.x4)};box-shadow:inset ${px(-rule.hairline)} 0 var(--rule-soft)}`,
    `.os-frame__rail .os-frame__lockup{margin-bottom:${px(space.x6)}}`,
    '.os-frame__rail .os-frame__name,.os-frame__word{display:none}',
    `.os-frame__places{display:flex;flex:1;flex-direction:column;gap:${px(space.x1)};width:100%;align-items:center}`,
    `.os-frame__place{display:flex;align-items:center;justify-content:center;width:${px(size.target)};min-height:${px(size.railItem)};border-radius:${px(radius.control)}}`,
    '#os-hero .os-frame__place--here{background:var(--tint-blue);color:var(--brand-text)}',
    `.os-frame__enter{display:flex;align-items:center;justify-content:center;width:${px(size.target)};height:${px(size.target)}}`,
    '.os-frame__card{display:none}',
    from(gutter.narrowBelow, `.os-frame__bar{padding-right:${px(space.x3)}}`),
    from(
      breakpoints.medium,
      `.os-frame__bar{display:none}.os-frame__rail{display:flex;width:${px(size.railIcon)}}`,
    ),
    from(
      breakpoints.expanded,
      `.os-frame__rail{width:${px(size.rail)};align-items:stretch;padding-left:${px(space.x3)};padding-right:${px(space.x3)}}` +
        `.os-frame__rail .os-frame__lockup{padding:0 ${px(space.x3)}}.os-frame__rail .os-frame__name{display:block;height:${px(size.wordmarkCap.rail)}}` +
        '.os-frame__places{align-items:stretch}.os-frame__word{display:inline}.os-frame__enter{display:none}' +
        `.os-frame__place{width:auto;justify-content:flex-start;gap:${px(space.x3)};padding:0 ${px(space.x3)}}.os-frame__place--here{font:${cssFont('bodyStrong')}}` +
        `.os-frame__card{display:grid;gap:${px(gap)};padding:${px(space.rowPadding)};border-radius:${px(radius.row)};${raised}}.os-frame__card a{${wide}}#os-hero .os-frame__card .os-frame__sign-up{border-radius:${px(radius.control)}}`,
    ),
  ];
}

/** The rules of what a person with an account has at the foot of a phone, one per line. The sheet says what `--tab-bar-bg` is. */
export function frameTabRules(): string[] {
  const hairline = `${px(rule.hairline)} solid var(--rule-soft)`;
  return [
    // Over the tiles of a list that is longer than the window, which are placed too.
    `.os-frame__tabs{position:relative;display:flex;flex:none;padding:${px(space.x1)} ${px(space.x2)} 0;border-top:${hairline};min-height:${px(size.tabBar)};background:var(--tab-bar-bg);color:var(--text-secondary)}`,
    '.os-frame__tabs a{display:flex;flex:1 1 auto;min-width:0;flex-direction:column;align-items:center;justify-content:center}',
    `.os-frame__tabs i{padding:${px(space.pip)} ${px(space.x4)};border-radius:${px(radius.full)}}`,
    `.os-frame__tabs span{max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font:${cssFont('caption')}}`,
    '#os-hero .os-frame__tab--here{color:var(--brand-text)}',
    '.os-frame__tab--here i{background:var(--tint-blue)}',
    `.os-frame__tabs .os-frame__tab--here span{font:${cssFont('captionStrong')}}`,
    // A window too narrow for the words at their size: the smaller step, and only the icon's own room.
    under(
      wordsFrom.tabWords,
      `.os-frame__tabs{padding-left:0;padding-right:0}.os-frame__tabs i{margin:0 ${px(-space.x1)};padding-left:${px(space.x2)};padding-right:${px(space.x2)}}.os-frame__tabs span,.os-frame__tabs .os-frame__tab--here span{font:${cssFont('meta')}}`,
    ),
    // Five equal places from the window that leaves each as wide as the longest word.
    `@media (min-width:${px(5 * (size.target + space.x6 + space.x1) + 2 * space.x2)}){.os-frame__tabs a{flex:1 1 0}}`,
    `@media (min-width:${px(breakpoints.medium)}){.os-frame__tabs{display:none}}`,
  ];
}

/**
 * The rules of the announcement bar over a first view, one per line, as the app draws its own: the line
 * and its button in the middle, the close button at the end, in the height `data-app-bar` keeps. A bar
 * that is closed leaves that height empty. `states`: the sheet has no colors yet for a control under a
 * pointer or a press.
 */
export function appBarRules({ states = false }: { states?: boolean } = {}): string[] {
  const colors = (theme: ThemeName): string =>
    `:root{--hover-bg:${color[theme].hoverBg};--pressed-bg:${color[theme].pressedBg}}`;
  return [
    ...(states ? [colors('light'), `@media (prefers-color-scheme:dark){${colors('dark')}}`] : []),
    `.os-app-bar{position:fixed;top:0;left:0;right:0;box-sizing:border-box;display:flex;align-items:center;gap:${px(space.x2)};height:${px(size.getAppBar)};padding:${px(space.x1)} ${px(gutter.narrow)};background:var(--well);color:var(--text)}`,
    '.os-app-bar[hidden]{display:none}@media (scripting:none){.os-app-bar{display:none}}',
    '#os-hero>.os-app-bar{max-width:none}',
    // The page under the bar is the app's already.
    `#os-hero[data-os-bar-left]{position:fixed;top:0;left:0;right:0;height:${px(size.getAppBar)};min-height:0;max-width:none;padding:0;background:none}#os-hero[data-os-bar-left]~#root{visibility:visible}`,
    // As wide as the close button at the other end, so the line and its button stand in the middle.
    `.os-app-bar::before{content:"";flex:none;width:${px(size.buttonSmall)}}`,
    `.os-app-bar__middle{display:flex;flex:1;min-width:0;align-items:center;justify-content:center;gap:${px(space.x3)}}`,
    `.os-app-bar__line{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;${cssRole('caption')}}`,
    '.os-app-bar__line--long{display:none}',
    // A line that would be cut says less than none: the button and the close button stand alone.
    under(wordsFrom.appBarLine, `.os-app-bar__line{${UNSEEN}}`),
    `.os-app-bar button{appearance:none;box-sizing:border-box;display:flex;flex:none;align-items:center;justify-content:center;margin:0;min-height:${px(size.buttonSmall)};border-radius:${px(radius.full)};color:inherit;cursor:pointer}`,
    `.os-app-bar .os-app-bar__get{padding:0 ${px(space.x3)};border:${px(rule.hairline)} solid var(--rule-soft);background:var(--surface);box-shadow:var(--elevation-raised);white-space:nowrap;${cssRole('label')}}`,
    `.os-app-bar .os-app-bar__close{width:${px(size.buttonSmall)};padding:0;border:0;background:none}`,
    '.os-app-bar svg{display:block;flex:none}',
    '.os-app-bar button:is(:active,[data-os-pressed]){background:var(--pressed-bg)}',
    '@media (hover:hover){.os-app-bar button:hover:not(:active,[data-os-pressed]){background:var(--hover-bg)}}',
    `.os-app-bar button:focus-visible{outline:${px(rule.focus)} solid var(--focus-ring);outline-offset:${px(rule.focusGap)}}`,
    `@media (min-width:${px(gutter.narrowBelow)}){.os-app-bar{padding-left:${px(gutter.regular)};padding-right:${px(gutter.regular)}}}`,
    `@media (min-width:${px(breakpoints.medium)}){.os-app-bar__line{display:none}.os-app-bar__line--long{display:block}}`,
  ];
}
