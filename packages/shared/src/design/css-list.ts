// The first view of a page that is one list, Campaigns or Chats, as the server writes it: its head
// with the controls, and blocks where the app will draw the rows (DS-css). It names nobody and counts
// nothing. Every measure is the app's own, so the app takes its place unmoved.
import { appBarRules, frameRules, frameTabRules } from './css-frame.ts';
import { TAKE_OVER_RULES } from './css-summary.ts';
import { cssFont, cssRole, kebabCase, px, WRAPS_AS_THE_APP } from './css-values.ts';
import { breakpoints, color, gutter, radius, rule, size, space } from './tokens.ts';
import type { ThemeName } from './tokens.ts';
import { typeRoles } from './type.ts';

/** The least window in which the list of chats stands beside the open one, as the app works it out. */
export const LIST_PANES_FROM = size.railIcon + size.messagesListMedium + size.besideMin;

/** A line of text on its way is this share of its line high, as a loading block of the app is. */
const LINE_SHARE = 0.6;

/** The rules of the two views, one per line. */
export function listHeroRules(): string[] {
  const from = (width: number, rules: string): string =>
    `@media (min-width:${px(width)}){${rules}}`;
  const colors = (theme: ThemeName): string =>
    (['hoverBg', 'pressedBg', 'selectedBg', 'tabBarBg', 'skeleton'] as const)
      .map((token) => `--${kebabCase(token)}:${color[theme][token]}`)
      .join(';');
  const hairline = `${px(rule.hairline)} solid var(--rule-soft)`;
  const block = 'background:var(--skeleton)';
  const primary = 'background:var(--brand);color:var(--on-brand);box-shadow:var(--shadow-brand)';
  const raised = 'background:var(--surface);box-shadow:var(--elevation-raised)';
  const inset = space.x1 - rule.hairline;
  // The room a focused filter's ring takes round it, inside what scrolls.
  const ring = rule.focus + rule.focusGap;
  // Under a small button's label its icon takes the line's height and no more.
  const smallIcon = px(Math.min(0, (typeRoles.label.lineHeight - size.icon.medium) / 2));
  const words =
    typeRoles.eyebrow.lineHeight +
    typeRoles.bodyStrong.lineHeight +
    typeRoles.caption.lineHeight +
    2 * space.pip;
  const mark = `flex:none;width:${px(size.avatar.sm)};height:${px(size.avatar.sm)};border-radius:${px(radius.full)};${block}`;
  const box = `padding:${px(space.x2)} ${px(space.x4)};min-height:${px(size.button)};border-radius:${px(radius.control)};font:${cssFont('bodyStrong')}`;
  return [
    `:root{${colors('light')}}`,
    `@media (prefers-color-scheme:dark){:root{${colors('dark')}}}`,
    `#os-hero{box-sizing:border-box;margin:0;display:flex;flex-direction:column;height:100vh;overflow:hidden;padding-top:var(--bar);background:var(--bg);color:var(--text);font:${cssFont('body')};${WRAPS_AS_THE_APP};--bar:0px;--side:${px(gutter.narrow)}}`,
    `#os-hero[data-app-bar]{--bar:${px(size.getAppBar)}}`,
    ':where(#os-hero *){box-sizing:border-box;margin:0}',
    ':where(#os-hero a){color:inherit;text-decoration:none}',
    ':where(#os-hero :is(button,input)){appearance:none;min-width:0;padding:0;border:0;background:none;color:inherit;font:inherit;letter-spacing:inherit}',
    ':where(#os-hero button){cursor:pointer}',
    `#os-hero :is(a,button):focus-visible{outline:${px(rule.focus)} solid var(--focus-ring);outline-offset:${px(rule.focusGap)}}`,
    ':where(#os-hero svg){display:block;flex:none}',
    ...frameRules(),
    ...frameTabRules(),
    ...appBarRules(),
    '.os-list__page{display:flex;flex:1;min-width:0;min-height:0}',
    '.os-list__main{display:flex;flex:1;min-width:0;min-height:0;flex-direction:column;overflow:hidden}',
    // The bar of a phone: the title in the middle, and one action at its end.
    `.os-list__bar{display:flex;flex:none;align-items:center;width:100%;min-height:${px(size.appBar)};margin:0 auto;padding:0 ${px(space.x1)}}`,
    `.os-list__bar>i{flex:none;width:${px(size.target)}}`,
    `.os-list__bar h1{flex:1;min-width:0;overflow:hidden;text-align:center;text-overflow:ellipsis;white-space:pre;${cssRole('bodyStrong')}}`,
    `.os-list__act{display:flex;flex:none;align-items:center;justify-content:center;width:${px(size.target)};height:${px(size.target)};border-radius:${px(radius.full)}}`,
    '.os-list__act-word,.os-list__act-small{display:none}',
    '.os-list__column{width:100%;margin:0 auto;padding:0 var(--side)}',
    // Campaigns: the search, the kinds and the order.
    `.os-list__head{display:flex;flex-direction:column;gap:${px(space.x3)};padding:${px(space.x4)} 0 ${px(space.x3)}}`,
    `.os-list__field{display:flex;align-items:center;gap:${px(space.x2)};min-height:${px(size.input)};padding:${px(space.x1)} ${px(space.x4)};border:${px(rule.control)} solid var(--rule);border-radius:${px(radius.control)};background:var(--surface);cursor:text}`,
    `#os-hero .os-list__field:has(input:focus){outline:${px(rule.fieldState)} solid var(--brand-text);outline-offset:${px(-rule.fieldState)}}`,
    '.os-list__entry{display:grid;flex:1;min-width:0;align-items:center}',
    '.os-list__entry>*{grid-area:1/1;min-width:0;width:100%}',
    `.os-list__entry input{height:${px(size.input - 2 * (space.x1 + rule.control))};outline:0}`,
    '.os-list__empty{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--text-secondary);pointer-events:none}',
    '.os-list__entry input:not(:placeholder-shown)+.os-list__empty{visibility:hidden}',
    '#os-hero .os-list__field>svg{color:var(--text-secondary)}',
    `.os-list__controls{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;column-gap:${px(space.x1)}}`,
    `.os-list__kinds{display:flex;max-width:100%;gap:${px(space.pip)};padding:${px(inset)};border-radius:${px(radius.control)};background:var(--well)}`,
    `.os-list__kind{display:flex;flex:0 1 auto;align-items:center;justify-content:center;min-height:${px(size.segmented)};padding:0 ${px(space.x3)};border-radius:${px(radius.control - inset)};${cssRole('label')}}`,
    '#os-hero .os-list__kind[aria-pressed=true]{background:var(--selected-bg);color:var(--on-brand);box-shadow:var(--shadow-brand)}',
    `.os-list__order{display:flex;align-items:center;gap:${px(space.x1)};min-height:${px(size.target)};margin-left:auto;border-radius:${px(radius.small)};color:var(--brand-text);${cssRole('caption')}}`,
    // A campaign on its way: the card with the picture, the lines and the two buttons under them.
    `.os-list__card{display:flex;flex-direction:column;gap:${px(space.x3)};margin-bottom:${px(space.x2)};padding:${px(space.rowPadding)};border-radius:${px(radius.row)};${raised}}`,
    `.os-list__said{display:flex;align-items:flex-start;gap:${px(space.x3)}}`,
    `.os-list__said::before{content:"";${mark};margin:${px((size.avatar.md - size.avatar.sm) / 2)} ${px(size.avatar.md - size.avatar.sm)} ${px((size.avatar.md - size.avatar.sm) / 2)} 0}`,
    `.os-list__words{display:flex;flex:1;min-width:0;flex-direction:column;justify-content:center;gap:${px(space.x2)}}`,
    `.os-list__words i{height:${px(typeRoles.body.lineHeight * LINE_SHARE)};border-radius:${px(radius.small)};${block}}`,
    '.os-list__words i+i{width:60%}',
    `.os-list__card .os-list__words{min-height:${px(words)}}`,
    `.os-list__two{display:flex;flex-wrap:wrap;gap:${px(space.x2)};padding-left:${px(size.avatar.md + space.x3)}}`,
    `.os-list__two i{flex:1 1 ${px(2 * size.target)};height:${px(size.button)};border-radius:${px(radius.small)};${block}}`,
    // Chats: the filters in a line that is cut at the edge of its column, and the rows.
    `.os-list__filters{display:flex;gap:${px(space.x1)};margin:${px(space.x2 - ring)} ${px(-ring)} ${px(-ring)};padding:${px(ring)};overflow:hidden}`,
    `.os-list__filter{display:flex;flex:none;align-items:center;justify-content:center;min-height:${px(size.target)};padding:0 ${px(space.x3)};border-radius:${px(radius.full)};color:var(--text-secondary);${cssRole('label')}}`,
    '#os-hero .os-list__filter[aria-pressed=true]{background:var(--tint-blue);color:var(--on-tint-blue)}',
    `.os-list__rows{display:flex;flex-direction:column;gap:${px(space.x2)};padding-top:${px(space.x3)}}`,
    `.os-list__row{display:flex;align-items:center;gap:${px(space.x3)};min-height:${px(size.listRowMin)};padding:${px(space.x2)} 0}`,
    `.os-list__row::before{content:"";${mark}}`,
    // The other pane, which waits for a chat to be chosen.
    '.os-list__beside{display:none}',
    `.os-list__beside h2{padding:${px(space.x6)} 0;text-align:center;${cssRole('title')}}`,
    `.os-list__ways{display:flex;flex-wrap:wrap;justify-content:center;gap:${px(space.x3)};padding-bottom:${px(space.x6)}}`,
    `.os-list__way{display:flex;align-items:center;justify-content:center;max-width:100%;border:${hairline};text-align:center;${box};${raised}}`,
    `#os-hero .os-list__way--first{border-color:transparent;${primary};background-clip:border-box}`,
    // A press is seen at once, and until the app has carried it out.
    '#os-hero :is(.os-list__act,.os-list__kind[aria-pressed=false],.os-list__order,.os-list__filter[aria-pressed=false],.os-list__way):is(:active,[data-os-pressed]){background:var(--pressed-bg)}',
    '#os-hero .os-list__way--first:is(:active,[data-os-pressed]){background:var(--brand-hover)}',
    '@media (hover:hover){#os-hero :is(.os-list__act,.os-list__kind[aria-pressed=false],.os-list__order,.os-list__filter[aria-pressed=false],.os-list__way):hover:not(:active,[data-os-pressed]){background:var(--hover-bg)}#os-hero .os-list__way--first:hover{background:var(--brand-hover)}}',
    from(gutter.narrowBelow, `#os-hero{--side:${px(gutter.regular)}}`),
    from(
      breakpoints.medium,
      `.os-list--campaigns .os-list__column{max-width:${px(size.officeContent + 2 * gutter.regular)}}.os-list--chats :is(.os-list__bar,.os-list__column){max-width:${px(size.feedColumn)}}` +
        // Campaigns has its title over the search, and the way to the map as a small button beside it.
        `.os-list--campaigns .os-list__head{padding-top:0}.os-list--campaigns .os-list__bar{flex-wrap:wrap;justify-content:space-between;gap:${px(space.x3)};max-width:${px(size.officeContent + 2 * gutter.regular)};min-height:0;padding:${px(space.x6)} var(--side) ${px(space.x3)}}` +
        `.os-list--campaigns .os-list__bar>i,.os-list--campaigns .os-list__act-large{display:none}.os-list--campaigns .os-list__bar h1{flex:none;max-width:100%;text-align:left;white-space:pre-wrap;${cssRole('title')}}` +
        `.os-list--campaigns .os-list__act{gap:${px(space.x2)};width:auto;height:auto;min-height:${px(size.buttonSmall)};padding:${px(space.x2 + rule.hairline)};color:var(--brand-text)}` +
        `.os-list--campaigns .os-list__act-word{display:inline;${cssRole('label')}}.os-list--campaigns .os-list__act-small{display:block;margin:${smallIcon} 0}` +
        // A card holds its picture and its lines alone, on one line.
        '.os-list__said{align-items:center}.os-list__two{display:none}',
    ),
    from(
      LIST_PANES_FROM,
      `.os-list--chats .os-list__main{flex:none;width:${px(size.messagesListMedium)};border-right:${hairline}}` +
        `.os-list--chats .os-list__bar{justify-content:space-between;gap:${px(space.x3)};min-height:${px(size.target)};margin-top:${px(space.x6)};padding:0 ${px(space.x4)} 0 ${px(space.x6)}}` +
        `.os-list--chats .os-list__bar>i,.os-list--chats .os-list__act-large{display:none}.os-list--chats .os-list__bar h1{text-align:left;${cssRole('heading')}}` +
        `#os-hero.os-list--chats .os-list__act{align-self:flex-start;width:auto;height:auto;min-height:${px(size.buttonSmall)};padding:${px(space.x2 + rule.hairline)} ${px(space.x3 + rule.hairline)};${primary}}` +
        `#os-hero.os-list--chats .os-list__act:is(:active,:hover,[data-os-pressed]){background:var(--brand-hover)}.os-list--chats .os-list__act-word{display:inline;${cssRole('label')}}` +
        `.os-list--chats .os-list__column{padding:0 ${px(space.x4)}}` +
        '.os-list__beside{display:flex;flex:1;min-width:0;flex-direction:column;justify-content:center;padding:0 var(--side)}',
    ),
    from(breakpoints.expanded, `.os-list--chats .os-list__main{width:${px(size.messagesList)}}`),
    ...TAKE_OVER_RULES,
    '#os-hero~#root{visibility:hidden}',
    '@media (scripting:none){#os-hero{height:auto;overflow:visible}}',
  ];
}
