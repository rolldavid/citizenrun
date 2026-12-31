// Campaigns and Chats as the server writes them for a person with a session (E-WEB-05): the frame, the
// head of the page with its controls, and blocks where the app will draw the rows. It is the same for
// everybody: it names nobody, counts nothing and says nothing of what the list holds.
import {
  CAMPAIGNS_CONTROLS,
  CHATS_CONTROLS,
  FIRST_VIEW,
  LIST_HERO_CSS,
  size,
} from '@citizenrun/shared';
import { EARLY_PRESS } from '../early-press.ts';
import { escapeHtml } from '../escape.ts';
import type { PageContext } from './context.ts';
import { serverIcon } from './explore-icons.ts';
import { frameRail, frameTabs } from './frame-view.ts';

const SMALL = size.icon.small;
const MEDIUM = size.icon.medium;

/** Explore on its map, where the app's own button leads. */
const EXPLORE_MAP = '/explore?view=map';

/** How many rows on their way stand on each page, as in the app. */
const CAMPAIGN_ROWS = 4;
const CHAT_ROWS = 6;

const LINES = '<div class="os-list__words"><i></i><i></i></div>';

/** What a page shows before its list has come, out of a screen reader's way: the page says itself that it waits. */
function waiting(rows: string): string {
  return `<div aria-hidden="true">${rows}</div>`;
}

/** The action at the end of the title: an icon on a phone, and a small button with its word beside a list. */
function action(name: 'map' | 'edit', word: string): string {
  return (
    `<span class="os-list__act-large">${serverIcon(name, size.icon.standard)}</span>` +
    `<span class="os-list__act-small">${serverIcon(name, MEDIUM)}</span>` +
    `<span class="os-list__act-word" aria-hidden="true">${word}</span>`
  );
}

/** One of several choices of which only the last press counts. The first one is in force as the page opens. */
function choices(
  block: 'kind' | 'filter',
  each: readonly (readonly [control: string, word: string])[],
): string {
  return each
    .map(
      ([control, word], index) =>
        `<button type="button" class="os-list__${block}" ${FIRST_VIEW.control}="${control}" ${FIRST_VIEW.group}="${block}" aria-pressed="${String(index === 0)}">${word}</button>`,
    )
    .join('');
}

/** The pages this file writes, by their address. */
const VIEWS: ReadonlyMap<string, (ctx: PageContext) => string> = new Map([
  ['/campaigns', campaignsView],
  ['/chats', chatsView],
]);

/** The first view of an address that is one of the two lists; null for every other. */
export function listViewAt(path: string, ctx: PageContext): string | null {
  return VIEWS.get(path)?.(ctx) ?? null;
}

/** The head of either page: the app's name, as every page of the app has it until it has drawn, and the look. */
export function listHead(appName: string): string {
  return `<title>${escapeHtml(appName)}</title><style>${LIST_HERO_CSS}</style>`;
}

function page(kind: 'campaigns' | 'chats', main: string, beside: string, ctx: PageContext): string {
  const path = `/${kind}`;
  return (
    `<div id="os-hero" class="os-list--${kind}">${EARLY_PRESS}` +
    `<div class="os-list__page">${frameRail('account', path, ctx)}<div class="os-list__main">${main}</div>${beside}</div>` +
    `${frameTabs(path, ctx)}</div>`
  );
}

/** The `#os-hero` block of `/campaigns`. */
export function campaignsView(ctx: PageContext): string {
  const words = (key: string): string => escapeHtml(ctx.t(key));
  const map = words('campaigns:exploreMap');
  const search = words('campaigns:search');
  const order = ctx.t('campaigns:order.recent');
  const { control } = FIRST_VIEW;
  const kinds = choices('kind', [
    [CAMPAIGNS_CONTROLS.all, words('campaigns:filter.all')],
    [CAMPAIGNS_CONTROLS.offices, words('campaigns:filter.offices')],
    [CAMPAIGNS_CONTROLS.people, words('campaigns:filter.people')],
  ]);
  const card = `<div class="os-list__card"><div class="os-list__said">${LINES}</div><div class="os-list__two"><i></i><i></i></div></div>`;
  return page(
    'campaigns',
    `<div class="os-list__bar"><i></i><h1>${words('campaigns:title')}</h1><a class="os-list__act" href="${EXPLORE_MAP}" aria-label="${map}">${action('map', map)}</a></div>` +
      '<div class="os-list__column"><div class="os-list__head">' +
      `<label class="os-list__field">${serverIcon('search', MEDIUM)}<span class="os-list__entry">` +
      `<input type="text" placeholder=" " aria-label="${search}" autocomplete="off" enterkeyhint="search" maxlength="100" ${control}="${CAMPAIGNS_CONTROLS.search}">` +
      `<span class="os-list__empty" aria-hidden="true">${search}</span></span></label>` +
      `<div class="os-list__controls"><div class="os-list__kinds" role="group" aria-label="${words('campaigns:filter.label')}">${kinds}</div>` +
      `<button type="button" class="os-list__order" ${control}="${CAMPAIGNS_CONTROLS.order}" aria-label="${escapeHtml(ctx.t('campaigns:order.button', { order }))}">${escapeHtml(order)}${serverIcon('chevronDown', SMALL)}</button>` +
      `</div></div>${waiting(card.repeat(CAMPAIGN_ROWS))}</div>`,
    '',
    ctx,
  );
}

/** The `#os-hero` block of `/chats`: on a wide window the pane that waits for a choice stands beside the list. */
export function chatsView(ctx: PageContext): string {
  const words = (key: string): string => escapeHtml(ctx.t(key));
  const fresh = words('messages:new');
  const { control, group } = FIRST_VIEW;
  const filters = choices('filter', [
    [CHATS_CONTROLS.all, words('messages:filters.all')],
    [CHATS_CONTROLS.dm, words('messages:filters.dm')],
    [CHATS_CONTROLS.group, words('messages:filters.group')],
    [CHATS_CONTROLS.discussion, words('messages:filters.discussion')],
  ]);
  return page(
    'chats',
    `<div class="os-list__bar"><i></i><h1>${words('messages:title')}</h1>` +
      `<button type="button" class="os-list__act" ${control}="${CHATS_CONTROLS.start}" ${group}="new" aria-label="${fresh}">${action('edit', fresh)}</button></div>` +
      `<div class="os-list__column"><div class="os-list__filters" role="group" aria-label="${words('messages:filters.label')}">${filters}</div>` +
      `${waiting(`<div class="os-list__rows">${`<div class="os-list__row">${LINES}</div>`.repeat(CHAT_ROWS)}</div>`)}</div>`,
    `<div class="os-list__beside"><h2>${words('messages:pane.empty')}</h2><div class="os-list__ways">` +
      `<button type="button" class="os-list__way os-list__way--first" ${control}="${CHATS_CONTROLS.startBeside}" ${group}="new">${fresh}</button>` +
      `<a class="os-list__way" href="/campaigns">${words('messages:pane.campaigns')}</a></div></div>`,
    ctx,
  );
}
