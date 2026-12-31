// What the first screen of an office's page has beyond a person's, as the server writes it in the places
// the app draws it in (DS-css): its topic, who holds it, its notices, its facts, and Run.
import { AWAITED_ROW } from '../pages/awaited-row.ts';
import { pageHeroRules } from './css-page.ts';
import { cssRole, LINK_UNDERLINE_OFFSET, linearGradientCss, px, under } from './css-values.ts';
import { breakpoints, color, gradient, radius, rule, size, space, wordsFrom } from './tokens.ts';
import type { ThemeName } from './tokens.ts';
import { typeRoles } from './type.ts';

/** The room Run has from which its button says the whole of it, as the app measures it. */
const RUN_WHOLE = 169;

/** The height of a bar that stands for a line of words, as a loading row of the app has it. */
const WAIT_BAR = 0.6 * typeRoles.body.lineHeight;

/** The rules of the first screen of an office's page, one per line. */
export function officeHeroRules(): string[] {
  const from = (width: number, rules: string): string =>
    `@media (min-width:${px(width)}){${rules}}`;
  const colors = (theme: ThemeName): string =>
    `--tint-coral:${color[theme].tintCoral};--on-tint-coral:${color[theme].onTintCoral};--avatar:${linearGradientCss(gradient[theme].avatar)}`;
  const clamp = (lines: number): string =>
    `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${String(lines)};overflow:hidden`;
  const raised = 'background:var(--surface);box-shadow:var(--elevation-raised)';
  const gap = px(space.x2 + space.pip);
  /** What stands first in the bar has a line of its own, and Follow takes the width of the next. */
  const over = (bar: string): string =>
    `${bar}{flex-wrap:wrap}${bar} .os-page__run{flex-basis:100%}${bar} .os-page__follow{flex:1}`;
  return [
    ...pageHeroRules({ fitted: 'enlarged' }),
    `:root{${colors('light')}}`,
    `@media (prefers-color-scheme:dark){:root{${colors('dark')}}}`,
    '.os-page__two{display:flex}.os-page__two i{width:' + px(size.target) + '}',
    // The topic, in a white pill over the title and its drawing.
    `.os-page__topic{padding:${px(space.x2)} var(--side) ${px(space.x3)}}`,
    `.os-page__topic p{display:flex;width:fit-content;max-width:100%;align-items:center;column-gap:${px(space.x2)};padding:${px(space.x1)} ${px(space.x3)};border-radius:${px(radius.full)};background:var(--on-hero);color:var(--hero-ink);text-transform:uppercase;${cssRole('eyebrow')}}`,
    `.os-page__topic p:has(svg){padding-left:${px(space.x1)}}`,
    '.os-page__topic span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
    '.os-page__topic+.os-page__title{padding-top:0}',
    '#os-hero .os-page__heading{-webkit-line-clamp:5}',
    '.os-page__plate svg{width:100%;height:100%}',
    // Who holds it: one person, the row of a board, or that the seat is open.
    'button.os-page__office{width:100%;text-align:left}',
    `.os-page__face{display:flex;flex:none;align-items:center;justify-content:center;width:${px(size.avatar.sm)};height:${px(size.avatar.sm)};margin-right:${px(space.x3)};border-radius:${px(radius.full)};overflow:hidden;background:var(--avatar);color:var(--on-brand);${cssRole('initialsSm')}}`,
    '.os-page__face img{display:block;width:100%;height:100%;object-fit:cover;background:var(--well)}',
    '.os-page__cut{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
    `.os-page__under{padding:0 ${px(space.rowPadding)};color:var(--text-secondary);${cssRole('caption')}}`,
    // The date, with the days that are left beside it.
    `.os-page__split{display:flex;align-items:center;gap:${px(space.x3)}}.os-page__split>div:first-child{flex:1;min-width:0}`,
    `.os-page__days{min-width:${px(size.input)};padding:${px(space.x2)} ${px(space.x3)};border-radius:${px(radius.tile)};background:var(--tint-coral);color:var(--on-tint-coral);text-align:center;${cssRole('caption')}}.os-page__days b{display:block;font-variant-numeric:tabular-nums;${cssRole('numeralHeading')}}`,
    `.os-page__where{display:flex;align-items:center;min-height:${px(size.target)};padding:0 ${px(space.rowPadding)}}`,
    `.os-page__where a,.os-page__notice a{text-decoration:underline;text-decoration-color:var(--brand-text);text-decoration-thickness:${px(rule.underline)};text-underline-offset:${LINK_UNDERLINE_OFFSET};${cssRole('label')}}`,
    // What happened to the office.
    `.os-page__notices{display:grid;gap:${px(space.x3)};padding:${px(space.x4)} var(--side) 0}`,
    `.os-page__notice{display:flex;align-items:flex-start;gap:${px(space.x3)};padding:${px(space.x3)};border-radius:${px(radius.control)};background:var(--well)}.os-page__notice svg{margin-top:${px(rule.hairline)}}.os-page__notice .os-page__text+.os-page__text{margin-top:${px(space.x1)}}.os-page__notice a{display:flex;align-items:center;min-height:${px(size.target)};padding-bottom:${px(2 * rule.hairline)}}`,
    // What it does, its facts two to a row, and who holds it.
    `.os-page__about{display:grid;gap:${px(space.x3)}}`,
    `.os-page__tiles{display:grid;grid-template-columns:1fr 1fr;gap:${gap}}.os-page__tiles>:only-child{grid-column:1/-1}`,
    `.os-page__qualifier{${cssRole('bodyStrong')}}.os-page__day--long{${cssRole('body')}}`,
    `.os-page__members{color:var(--text-secondary);${cssRole('caption')}}`,
    `.os-page__rows{display:grid;gap:${px(space.x2)}}:is(.os-page__rows,.os-page__all)+.os-page__rows{margin-top:${px(space.x2)}}`,
    `.os-page__short-of{margin-top:${px(space.x3)};color:var(--text-secondary);${cssRole('caption')}}`,
    // The way to the rest of a list: a small button with an edge, or words alone.
    `.os-page__all{display:flex;margin-top:${px(space.x2)}}.os-page__all button{min-height:${px(size.button)};padding:${px(space.x2)} ${px(space.x2 + rule.hairline)};border-radius:${px(radius.control)};color:var(--brand-text);${cssRole('bodyStrong')}}`,
    `.os-page__all--edged{margin-top:${px(space.x3)}}#os-hero .os-page__all--edged button{min-height:${px(size.buttonSmall)};padding:${px(space.x2)} ${px(space.x3)};border:${px(rule.hairline)} solid var(--rule-soft);border-radius:${px(radius.full)};color:var(--text);${cssRole('label')};${raised}}`,
    `#os-hero .os-page__all button:is(:active,[data-os-pressed]){background:var(--pressed-bg)}`,
    // Who is running: the people on file, then the place of those the app has yet to read.
    `.os-page__says{margin-top:${px(space.x4)};color:var(--text-secondary);${cssRole('caption')}}.os-page__says p{margin-bottom:${px(space.x2)}}`,
    `.os-page__wait{display:grid;grid-template-columns:auto 1fr;align-content:center;align-items:center;gap:${px(space.x2)} ${px(space.x3)};min-height:${px(AWAITED_ROW.compact)};padding:${px(space.x2)} 0}.os-page__wait+.os-page__wait{margin-top:${px(space.x2)}}.os-page__wait::before{content:'';grid-row:span 2;width:${px(size.avatar.sm)};height:${px(size.avatar.sm)};border-radius:${px(radius.full)};background:var(--well)}.os-page__wait b{height:${px(WAIT_BAR)};border-radius:${px(radius.small)};background:var(--well)}.os-page__wait b+b{width:60%}`,
    `.os-page__counted{display:flex;align-items:center;justify-content:space-between;gap:${px(space.x3)};padding-bottom:${px(space.x2)}}#os-hero .os-page__counted h2{padding-bottom:0}.os-page__counted span{color:var(--text-secondary);font-variant-numeric:tabular-nums;${cssRole('meta')}}`,
    '.os-page__unlisted{color:var(--text-secondary)}',
    `.os-page__lead{padding-bottom:${px(space.x3)}}`,
    // Run beside Follow and Discuss: a bar on the window's lower edge.
    `.os-page__bar3{display:flex;align-items:center;gap:${px(space.x2)}}`,
    `.os-page__run{flex:1;min-width:0;container-type:inline-size}`,
    `.os-page__run>*{display:flex;width:100%;min-height:${px(size.buttonLarge)};align-items:center;justify-content:center;padding:${px(space.x2 + rule.hairline)} ${px(space.x4)};border-radius:${px(radius.control)};text-align:center;${cssRole('bodyStrong')}}`,
    `#os-hero .os-page__run button{background:var(--accent);color:var(--on-accent);box-shadow:var(--shadow-run)}#os-hero .os-page__run button:is(:hover,:active,[data-os-pressed]){background:var(--accent-hover)}`,
    `.os-page__run :is(p,i){background:var(--well);color:var(--text-secondary)}`,
    `.os-page__whole{display:none}@container (min-width:${px(RUN_WHOLE)}){.os-page__whole{display:inline}.os-page__short{display:none}}`,
    // Follow is as wide as it will be once it says that somebody follows.
    `.os-page__bar3 .os-page__follow{flex-direction:column;min-height:${px(size.buttonLarge)}}.os-page__follow::after{content:attr(data-twin);height:0;overflow:hidden;visibility:hidden}`,
    `#os-hero .os-page__bar3 button.os-page__follow{border:${px(rule.hairline)} solid var(--rule-soft);color:var(--text);${raised}}`,
    `.os-page__bar3 .os-page__discuss{min-height:${px(size.buttonLarge)}}.os-page__discuss svg{display:none}`,
    '#os-hero .os-page__bar3 button.os-page__follow:is(:active,[data-os-pressed]){background:var(--pressed-bg)}',
    '@media (hover:hover){#os-hero .os-page__bar3 button.os-page__follow:hover{background:var(--hover-bg)}}',
    // On a small phone, and beside a Run that says why it cannot be pressed, Discuss is its sign.
    ...[
      ['(max-width:379.98px)', ''],
      [`(max-width:${px(breakpoints.medium - 0.02)})`, '.os-page__bar3--not '],
    ].map(
      ([window, bar]) =>
        `@media ${window ?? ''}{#os-hero ${bar ?? ''}.os-page__discuss{width:${px(size.target)};height:${px(size.target)};min-height:0;padding:0;border-radius:${px(radius.full)}}${bar ?? ''}.os-page__discuss svg{display:block}${bar ?? ''}.os-page__discuss span{display:none}}`,
    ),
    // With larger text the bar's own sides give way, and why nobody can run stands over the buttons.
    under(
      wordsFrom.wholeLabels,
      `.os-page__act:has(.os-page__bar3){padding-left:${px(space.x3)};padding-right:${px(space.x3)}}.os-page__bar3{column-gap:${px(space.x1)}}` +
        `${over('.os-page__bar3--line')}.os-page__bar3--line .os-page__run>*{min-height:${px(typeRoles.bodyStrong.lineHeight)};padding:0;background:none}`,
    ),
    under(wordsFrom.officeRun, over('.os-page__bar3:has(.os-page__follow)')),
    from(
      breakpoints.medium,
      `#os-hero .os-page__heading{${clamp(3)}}.os-page__wait{min-height:${px(AWAITED_ROW.wider)}}`,
    ),
    from(
      breakpoints.expanded,
      '.os-page__bar3{display:grid;grid-template-columns:1fr 1fr}.os-page__run,.os-page__run+.os-page__discuss{grid-column:1/-1}' +
        `.os-page__bar3 :is(.os-page__follow,.os-page__discuss){min-height:${px(size.button)}}`,
    ),
  ];
}
