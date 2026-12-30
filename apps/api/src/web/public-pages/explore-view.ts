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
import { renderTiles } from '@citizenrun/cards/server';
import type { GridTile } from '@citizenrun/cards/server';
import {
  color,
  cssColor,
  cssIssueColor,
  cssLevelColor,
  issue,
  LEVEL_IDS,
  openSeatCertainty,
  signInPath,
  size,
  START_PATH,
} from '@citizenrun/shared';
import type { ColorToken, OfficeSummary, TFunction } from '@citizenrun/shared';
import { landingScene } from '@citizenrun/shared/landing';
import { brandMark } from '../brand-header.ts';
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

export type ExploreViewInput = {
  /** 'account' gets the frame, whoever they are. */
  viewer: 'visitor' | 'account';
  /** What `exploreCells` drew. */
  cells: string;
};

/** The `#os-hero` block of `/explore`. */
export function exploreView(input: ExploreViewInput, ctx: PageContext): string {
  const { viewer, cells } = input;
  const { t, appName } = ctx;
  const main = escapeHtml(t('common:ui.nav.main'));
  const visitor = viewer === 'visitor';
  const words = (key: string): string => escapeHtml(t(key));
  const places = visitor ? VISITOR_PLACES : PLACES;
  // What only the app can answer is drawn as not ready and not said: a screen reader meets no control
  // that is dead, and nobody types where nothing listens.
  const controls =
    '<div class="os-explore__controls" aria-hidden="true">' +
    `<div class="os-explore__field">${serverIcon('search', MEDIUM)}<span class="os-explore__short">${words('explore:search.shortPlaceholder')}</span>` +
    `<span class="os-explore__long">${words(visitor ? 'explore:search.visitorPlaceholder' : 'explore:search.placeholder')}</span></div>` +
    `<div class="os-explore__button">${serverIcon('sort', MEDIUM)}<span class="os-explore__word">${escapeHtml(
      t('explore:sort.button', { order: t('explore:sort.opportunity') }),
    )}</span><b class="os-explore__word">${serverIcon('chevronDown', SMALL)}</b></div>` +
    `<div class="os-explore__button">${serverIcon('filter', MEDIUM)}<span class="os-explore__word">${words('explore:filters.button')}</span></div></div>`;
  // Which topics somebody likes the app alone knows, and with it whether they still need the hint.
  const issues =
    '<div class="os-explore__issues" aria-hidden="true">' +
    `<p class="os-explore__issues-name">${words('explore:topics.label')}</p>` +
    '<div class="os-explore__topics"><i></i><i></i><i></i></div>' +
    `<span class="os-explore__issues-all">${words('explore:topics.open')}</span>` +
    (visitor ? `<p class="os-explore__hint">${words('explore:topics.hint')}</p>` : '') +
    '</div>';
  const line =
    `<div class="os-explore__line"><h1 class="os-explore__title">${words('explore:results.nation')}</h1>` +
    `<div class="os-explore__views" aria-hidden="true"><span class="os-explore__view--on">${serverIcon('grid', SMALL)}${words('explore:mode.grid')}</span>` +
    `<span>${serverIcon('map', SMALL)}${words('explore:mode.map')}</span></div></div>`;
  const ask =
    '<div class="os-explore__ask" aria-hidden="true">' +
    `<div class="os-explore__where"><p class="os-explore__prompt">${words('common:ui.zip.prompt')}</p>` +
    `<span class="os-explore__near">${serverIcon('near', MEDIUM)}${words('explore:map.nearMe')}</span></div>` +
    `<div class="os-explore__zip">${serverIcon('pin', MEDIUM)}<span>${words('common:ui.zip.label')}</span><b>${words('explore:filters.apply')}</b></div></div>`;
  return (
    '<div id="os-hero" class="os-explore">' +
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
