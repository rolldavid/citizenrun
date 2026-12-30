// Explore's first view as the server writes it (E-WEB-05): the ways in, the row of controls, the
// heading, and the first offices and candidates of the list, so a visitor reads and opens them before
// the app has started. The app draws the same in the same places and removes this block. A person with
// a session gets the frame alone: the destinations and empty tiles, and nothing of theirs.
import {
  buildCandidateThumb,
  buildOfficeThumb,
  canvasColorsFrom,
  foldForCanvas,
  MARK_BESIDE_NAME,
  newFilingAltText,
  runAgainstAltText,
  WORDMARK,
} from '@citizenrun/cards';
import type { CanvasColors, CardContext } from '@citizenrun/cards';
import { issueShortLabel, renderIssueTile, renderTiles } from '@citizenrun/cards/server';
import type { GridTile } from '@citizenrun/cards/server';
import {
  color,
  cssColor,
  cssIssueColor,
  cssIssueTint,
  cssLevelColor,
  EXPLORE_CONTROLS,
  EXPLORE_TOPIC_CONTROLS,
  FIRST_VIEW,
  isIssueId,
  issue,
  LEVEL_IDS,
  openSeatCertainty,
  radius,
  signInPath,
  size,
  START_PATH,
} from '@citizenrun/shared';
import type { ColorToken, Issue, OfficeSummary, TFunction } from '@citizenrun/shared';
import { landingScene } from '@citizenrun/shared/landing';
import { brandMark } from '../brand-header.ts';
import { EARLY_PRESS } from '../early-press.ts';
import { escapeHtml } from '../escape.ts';
import type { PageContext } from './context.ts';
import type { ExploreFirstItem } from './explore-first.ts';
import { serverIcon } from './explore-icons.ts';

/** How many tiles are drawn: what the first window of the widest layout shows. */
export const EXPLORE_VIEW_TILES = 12;

function mapped<T>(keys: readonly string[], of: (key: string) => T): Record<string, T> {
  return Object.fromEntries(keys.map((key) => [key, of(key)]));
}

/** The tiles' colors as the custom properties of the view's stylesheet, which knows both themes. */
export function exploreTileColors(): CanvasColors {
  const core = mapped(Object.keys(color.light), (token) => cssColor(token as ColorToken));
  const issues = mapped(Object.keys(issue), (id) => {
    const named = cssIssueColor(id);
    return { light: named, dark: named, tintLight: named, tintDark: named };
  });
  return {
    ...canvasColorsFrom('light', core as Record<ColorToken, string>, issues),
    level: mapped(LEVEL_IDS, cssLevelColor) as CanvasColors['level'],
  };
}

type Tile = { model: GridTile; href: string; alt: string };

/** The line under a candidate's name: the title alone where it names the place itself, as in the app. */
function candidateLine(office: OfficeSummary, line: string): string {
  const { name } = office.jurisdiction;
  const title = foldForCanvas(office.title, 'title');
  return name !== '' && title !== '' && office.title.includes(name) ? title : line;
}

/** One cell of the list as the app's grid draws it. */
function tileOf(item: ExploreFirstItem, t: TFunction, ctx: CardContext): Tile {
  const { office } = item;
  if (item.kind === 'candidate') {
    const { candidacy } = item;
    const model = buildCandidateThumb({ office, candidacy }, t);
    return {
      model: { ...model, line: candidateLine(office, model.line) },
      href: `/c/${candidacy.person.slug}`,
      alt: newFilingAltText({ office, candidacy, filedCount: null }, t, ctx),
    };
  }
  // The tile's name says facts alone, no seat that is only likely to be open.
  const isGuess = office.openSeat !== null && openSeatCertainty(office.openSeat) !== 'certain';
  const data = {
    office: isGuess ? { ...office, openSeat: null } : office,
    featuredPerson: office.featuredOfficeholder,
    lastResult: null,
  };
  return {
    model: buildOfficeThumb(data, t, ctx),
    href: `/office/${office.slug}`,
    alt: runAgainstAltText(data, t, ctx),
  };
}

// The cells of a kept list, drawn once and written into every page until the list is read again.
const kept = new WeakMap<readonly ExploreFirstItem[], string>();

/** The list's first cells as links, each named by its tile's alt text; empty cells for no list. */
export function exploreCells(
  items: readonly ExploreFirstItem[] | null,
  { t }: PageContext,
  now: Date,
): string {
  if (items === null) {
    return '<li class="os-explore__cell"></li>'.repeat(EXPLORE_VIEW_TILES);
  }
  const before = kept.get(items);
  if (before !== undefined) {
    return before;
  }
  const tiles = items
    .slice(0, EXPLORE_VIEW_TILES)
    .map((item) => tileOf(item, t, { locale: 'en', now }));
  const drawn = renderTiles(
    tiles.map(({ model }) => model),
    exploreTileColors(),
    { width: size.canvasMinCell, prefix: 'os' },
  );
  const cells = tiles
    .map(
      ({ href, alt }, index) =>
        `<li class="os-explore__cell"><a href="${escapeHtml(href)}" aria-label="${escapeHtml(alt)}">${drawn[index] ?? ''}</a></li>`,
    )
    .join('');
  kept.set(items, cells);
  return cells;
}

/** The first office of the list alone, as a link named by its tile's alt text; '' where there is none. */
export function landingCard(office: OfficeSummary | null, { t }: PageContext, now: Date): string {
  if (office === null) {
    return '';
  }
  const { model, href, alt } = tileOf({ kind: 'office', office }, t, { locale: 'en', now });
  const drawn = renderTiles([model], exploreTileColors(), {
    width: landingScene.tile.expanded,
    prefix: 'os-first',
  });
  return `<a class="os-landing__card" href="${escapeHtml(href)}" aria-label="${escapeHtml(alt)}">${drawn[0] ?? ''}</a>`;
}

const SMALL = size.icon.small;
const MEDIUM = size.icon.medium;
const STANDARD = size.icon.standard;

/** The mark and the name as the app's lockup draws them in its bar and in its rail. */
function lockup(appName: string, where: 'bar' | 'rail'): string {
  const capHeight = where === 'bar' ? size.wordmarkCap.appBar : size.wordmarkCap.rail;
  const mark = brandMark(Math.round(capHeight * MARK_BESIDE_NAME.side), `os-mark-${where}`);
  const [width, height] = [String(WORDMARK.width), String(WORDMARK.height)];
  return (
    `<div class="os-explore__lockup" role="img" aria-label="${escapeHtml(appName)}">${mark}` +
    `<svg class="os-explore__name" viewBox="0 0 ${width} ${height}" aria-hidden="true"><path d="${WORDMARK.d}"/></svg></div>`
  );
}

/** Where both ways in lead: the sign-in page, and back here after it. */
const SIGN_IN = signInPath(START_PATH);

function ways(t: TFunction, order: readonly ('sign-in' | 'sign-up')[]): string {
  const label = {
    'sign-in': t('common:ui.visitor.logIn'),
    'sign-up': t('common:ui.visitor.signUp'),
  };
  return order
    .map(
      (way) =>
        `<a class="os-explore__${way}" href="${escapeHtml(SIGN_IN)}">${escapeHtml(label[way])}</a>`,
    )
    .join('');
}

const PLACES = [
  { icon: 'exploreFilled', path: '/explore', label: 'common:ui.nav.explore' },
  { icon: 'campaigns', path: '/campaigns', label: 'common:ui.nav.campaigns' },
  { icon: 'chats', path: '/chats', label: 'common:ui.nav.chats' },
  { icon: 'activity', path: '/activity', label: 'common:ui.nav.activity' },
  { icon: 'profile', path: '/profile', label: 'common:ui.nav.profile' },
] as const;
/** What the rail of a visitor holds: the page that works without an account. */
const VISITOR_PLACES = [PLACES[0]] as const;

function place(
  { icon, path, label }: (typeof PLACES)[number],
  block: 'place' | 'tab',
  t: TFunction,
): string {
  const here = path === START_PATH;
  return (
    `<a class="os-explore__${block}${here ? ` os-explore__${block}--here` : ''}" href="${path}"${here ? ' aria-current="page"' : ''}>` +
    `<i>${serverIcon(icon, STANDARD)}</i><span class="os-explore__word">${escapeHtml(t(label))}</span></a>`
  );
}

/** A button of the app's page that answers before the app does. `label` names one drawn as an icon. */
function button(
  block: string,
  control: keyof typeof EXPLORE_CONTROLS,
  group: 'panel' | 'mode' | 'place',
  label: string | null,
  inner: string,
  state = '',
): string {
  return (
    `<button type="button" class="os-explore__${block}" ${FIRST_VIEW.control}="${EXPLORE_CONTROLS[control]}" ${FIRST_VIEW.group}="${group}"` +
    `${label === null ? '' : ` aria-label="${label}"`}${state}>${inner}</button>`
  );
}

/** A field that keeps what is typed until the app has it. `empty` is what it reads while it is empty. */
function field(
  block: string,
  control: 'search' | 'zip',
  label: string,
  empty: string,
  kind: string,
): string {
  const icon = serverIcon(control === 'search' ? 'search' : 'pin', MEDIUM);
  return (
    `<label class="os-explore__${block}">${icon}<span class="os-explore__entry">` +
    `<input type="text" placeholder=" " aria-label="${label}" ${kind} ${FIRST_VIEW.control}="${EXPLORE_CONTROLS[control]}">` +
    `<span class="os-explore__empty" aria-hidden="true">${empty}</span></span></label>`
  );
}

/** How many topics are drawn: what the row of a very wide window holds. */
export const EXPLORE_VIEW_TOPICS = 14;

/** One control of a topic. The row is one stop of the Tab key, as in the app: its first control. */
function topicControl(
  part: 'chip' | 'heart',
  id: string,
  label: string | null,
  inner: string,
): string {
  const { filter, heart, all } = EXPLORE_TOPIC_CONTROLS;
  const control = `${part === 'chip' ? filter : heart}-${id}`;
  const isAll = id === all;
  return (
    `<button type="button" class="os-explore__${part}" ${FIRST_VIEW.control}="${escapeHtml(control)}"` +
    // Only the last topic that was chosen counts, and each heart for itself.
    (part === 'chip'
      ? ` ${FIRST_VIEW.group}="topic" role="checkbox" aria-checked="${String(isAll)}"`
      : '') +
    `${isAll ? '' : ' tabindex="-1"'}${label === null ? '' : ` aria-label="${escapeHtml(label)}"`}>${inner}</button>`
  );
}

/** The topics of a visitor, who likes none yet: every one at once, then the first of the catalog. */
export function exploreTopics(issues: readonly Issue[], { t }: PageContext): string {
  const tile = { side: size.chipSmall, corner: radius.small, icon: MEDIUM };
  const all = topicControl(
    'chip',
    EXPLORE_TOPIC_CONTROLS.all,
    null,
    `${serverIcon('check', MEDIUM)}${escapeHtml(t('explore:topics.all'))}`,
  );
  const known = issues.flatMap(({ id }) => (isIssueId(id) ? [id] : []));
  // The heart is drawn once, and each other one refers to it.
  const heart = serverIcon('heart', MEDIUM).replace('<path ', '<path id="os-heart" ');
  const again = heart.replace(/<path .*?\/>/, '<use href="#os-heart"/>');
  const topics = known.slice(0, EXPLORE_VIEW_TOPICS).map((id, index) => {
    const name = issueShortLabel(id, t);
    const drawn = renderIssueTile(id, { icon: cssIssueColor(id), tint: cssIssueTint(id) }, tile);
    return (
      topicControl(
        'chip',
        id,
        t('explore:topics.filterBy', { issue: name }),
        drawn + escapeHtml(name),
      ) +
      topicControl(
        'heart',
        id,
        t('explore:topics.like', { issue: name }),
        index === 0 ? heart : again,
      )
    );
  });
  return [all, ...topics].map((one) => `<div class="os-explore__topic">${one}</div>`).join('');
}

export type ExploreViewInput = {
  /** 'account' gets the frame, whoever they are. */
  viewer: 'visitor' | 'account';
  /** What `exploreCells` drew. */
  cells: string;
  /** What `exploreTopics` drew; null for an account, whose likes come first, and where there are none. */
  topics: string | null;
};

/** The `#os-hero` block of `/explore`. */
export function exploreView(input: ExploreViewInput, ctx: PageContext): string {
  const { viewer, cells, topics } = input;
  const { t, appName } = ctx;
  const main = escapeHtml(t('common:ui.nav.main'));
  const visitor = viewer === 'visitor';
  const words = (key: string): string => escapeHtml(t(key));
  const places = visitor ? VISITOR_PLACES : PLACES;
  // A control that only the app can answer notes its press, and the app carries it out (early-press.ts).
  const order = escapeHtml(t('explore:sort.button', { order: t('explore:sort.opportunity') }));
  const filters = words('explore:filters.button');
  const sort = `${serverIcon('sort', MEDIUM)}<span class="os-explore__word">${order}</span><b class="os-explore__word">${serverIcon('chevronDown', SMALL)}</b>`;
  const filter = `${serverIcon('filter', MEDIUM)}<span class="os-explore__word">${filters}</span>`;
  const controls =
    '<div class="os-explore__controls">' +
    field(
      'field',
      'search',
      words('explore:search.label'),
      `<span class="os-explore__short">${words('explore:search.shortPlaceholder')}</span>` +
        `<span class="os-explore__long">${words(visitor ? 'explore:search.visitorPlaceholder' : 'explore:search.placeholder')}</span>`,
      'autocomplete="off" enterkeyhint="search"',
    ) +
    button('button', 'sort', 'panel', order, sort) +
    button('button', 'filters', 'panel', filters, filter) +
    '</div>';
  // Which topics a person with an account likes the app alone knows, and with it whether they still
  // need the hint.
  const issues =
    '<div class="os-explore__issues">' +
    `<p class="os-explore__issues-name">${words('explore:topics.label')}</p>` +
    (topics === null
      ? '<div class="os-explore__topics" aria-hidden="true"><i></i><i></i><i></i></div>'
      : `<div class="os-explore__topics" role="group" aria-label="${words('explore:topics.label')}">${topics}</div>`) +
    button('issues-all', 'topics', 'panel', null, words('explore:topics.open')) +
    (visitor ? `<p class="os-explore__hint">${words('explore:topics.hint')}</p>` : '') +
    '</div>';
  const line =
    `<div class="os-explore__line"><h1 class="os-explore__title">${words('explore:results.nation')}</h1>` +
    `<div class="os-explore__views" role="group" aria-label="${words('explore:mode.label')}">` +
    button(
      'view',
      'grid',
      'mode',
      null,
      `${serverIcon('grid', SMALL)}${words('explore:mode.grid')}`,
      ' aria-pressed="true"',
    ) +
    button(
      'view',
      'map',
      'mode',
      null,
      `${serverIcon('map', SMALL)}${words('explore:mode.map')}`,
      ' aria-pressed="false"',
    ) +
    '</div></div>';
  const ask =
    '<div class="os-explore__ask">' +
    `<div class="os-explore__where"><p class="os-explore__prompt">${words('common:ui.zip.prompt')}</p>` +
    button(
      'near',
      'near',
      'place',
      null,
      `${serverIcon('near', MEDIUM)}${words('explore:map.nearMe')}`,
    ) +
    '</div><div class="os-explore__zip">' +
    field(
      'code',
      'zip',
      words('common:ui.zip.label'),
      `<span>${words('common:ui.zip.label')}</span>`,
      `inputmode="numeric" autocomplete="postal-code" autocorrect="off" maxlength="10" enterkeyhint="go" ${FIRST_VIEW.group}="place"`,
    ) +
    button('go', 'zipGo', 'place', null, words('explore:filters.apply')) +
    '</div></div>';
  return (
    `<div id="os-hero" class="os-explore">${EARLY_PRESS}` +
    (visitor
      ? `<nav class="os-explore__bar" aria-label="${main}">${lockup(appName, 'bar')}<div class="os-explore__ways">${ways(t, ['sign-in', 'sign-up'])}</div></nav>`
      : '') +
    `<div class="os-explore__page"><nav class="os-explore__rail" aria-label="${main}">${lockup(appName, 'rail')}` +
    `<div class="os-explore__places">${places.map((one) => place(one, 'place', t)).join('')}</div>` +
    (visitor
      ? `<a class="os-explore__enter" href="${escapeHtml(SIGN_IN)}" aria-label="${words('common:ui.visitor.signUp')}">${serverIcon('profile', STANDARD)}</a>` +
        `<div class="os-explore__card"><p>${words('common:ui.visitor.prompt')}</p>${ways(t, ['sign-up', 'sign-in'])}</div>`
      : '') +
    `</nav><div class="os-explore__main">${controls}${issues}<div class="os-explore__panes"><div class="os-explore__map"></div>` +
    `<div class="os-explore__results">${visitor ? line + ask : '<div class="os-explore__line"></div>'}<ul class="os-explore__grid">${cells}</ul></div></div></div></div>` +
    (visitor
      ? ''
      : `<nav class="os-explore__tabs" aria-label="${main}">${PLACES.map((one) => place(one, 'tab', t)).join('')}</nav>`) +
    '</div>'
  );
}
