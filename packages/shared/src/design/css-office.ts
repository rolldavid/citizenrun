// What the first screen of an office's page has beyond a person's, as the server writes it in the places
// the app draws it in (DS-css): its topic, who holds it, its notices, its facts, and Run.
import { pageHeroRules } from './css-page.ts';
import { cssRole, LINK_UNDERLINE_OFFSET, linearGradientCss, px } from './css-values.ts';
import { breakpoints, color, gradient, radius, rule, size, space } from './tokens.ts';
import type { ThemeName } from './tokens.ts';

/** The room Run has from which its button says the whole of it, as the app measures it. */
const RUN_WHOLE = 169;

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
  return [
    ...pageHeroRules({ fitted: false }),
    `:root{${colors('light')}}`,
    `@media (prefers-color-scheme:dark){:root{${colors('dark')}}}`,
    '.os-page__two{display:flex}.os-page__two i{width:' + px(size.target) + '}',
    // The topic, in a white pill over the title and its drawing.
    `.os-page__topic{padding:${px(space.x2)} var(--side) ${px(space.x3)}}`,
    `.os-page__topic p{display:flex;width:fit-content;max-width:100%;align-items:center;column-gap:${px(space.x2)};padding:${px(space.x1)} ${px(space.x3)};border-radius:${px(radius.full)};background:var(--on-hero);color:var(--hero-ink);text-transform:uppercase;${cssRole('eyebrow')}}`,
    `.os-page__topic p:has(svg){padding-left:${px(space.x1)}}`,
    '.os-page__topic span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}',
    '.os-page__topic+.os-page__title{padding-top:0}',
    '#os-hero .os-page__name h1{-webkit-line-clamp:5}',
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
    `.os-page__notice{display:flex;align-items:flex-start;gap:${px(space.x3)};padding:${px(space.x3)};border-radius:${px(radius.control)};background:var(--well)}.os-page__notice svg{margin-top:${px(rule.hairline)}}.os-page__notice p+p{margin-top:${px(space.x1)}}.os-page__notice a{display:flex;align-items:center;min-height:${px(size.target)};padding-bottom:${px(2 * rule.hairline)}}`,
    // What it does, its facts two to a row, and who holds it.
    `.os-page__about{display:grid;gap:${px(space.x3)}}`,
    `.os-page__tiles{display:grid;grid-template-columns:1fr 1fr;gap:${gap}}.os-page__tiles>:only-child{grid-column:1/-1}`,
    `.os-page__qualifier{${cssRole('bodyStrong')}}.os-page__day--long{${cssRole('body')}}`,
    `.os-page__members{color:var(--text-secondary);${cssRole('caption')}}`,
    `.os-page__rows{display:grid;gap:${px(space.x2)}}`,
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
    from(breakpoints.medium, `#os-hero .os-page__name h1{${clamp(3)}}`),
    from(
      breakpoints.expanded,
      '.os-page__bar3{display:grid;grid-template-columns:1fr 1fr}.os-page__run,.os-page__run+.os-page__discuss{grid-column:1/-1}' +
        `.os-page__bar3 :is(.os-page__follow,.os-page__discuss){min-height:${px(size.button)}}`,
    ),
  ];
}
