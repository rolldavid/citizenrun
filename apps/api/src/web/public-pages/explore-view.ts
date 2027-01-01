// Explore's first view as the server writes it (E-WEB-05): the ways in, the row of controls, the
// heading, and the first offices and candidates of the list, so a visitor reads and opens them before
// the app has started. The app draws the same in the same places and removes this block. A person with
// a session gets the first of their own list, or the frame alone: the destinations and empty tiles.
import {
  buildCandidateThumb,
  buildOfficeThumb,
  canvasColorsFrom,
  foldForCanvas,
  illustrationFor,
  newFilingAltText,
  runAgainstAltText,
} from '@citizenrun/cards';
import type { CanvasColors, CardContext } from '@citizenrun/cards';
import {
  issueShortLabel,
  renderIssueTile,
  renderOfficeGlyph,
  renderTiles,
} from '@citizenrun/cards/server';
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
  OFFICE_FAMILY_TINT,
  OFFICE_ILLUSTRATION_FAMILY,
  openSeatCertainty,
  radius,
  size,
  START_PATH,
  STATE_CODES,
} from '@citizenrun/shared';
import type { ColorToken, ExplorePhase, Issue, OfficeSummary, TFunction } from '@citizenrun/shared';
import { landingScene } from '@citizenrun/shared/landing';
import { candidateCardLines } from '@citizenrun/shared/pages/candidacy-line';
import { avatarInitials } from '@citizenrun/shared/pages/initials';
import { keepTogether } from '@citizenrun/shared/pages/keep-dates';
import { officeCardLines } from '@citizenrun/shared/pages/office-row';
import { EARLY_PRESS } from '../early-press.ts';
import { escapeHtml, isSafeHref } from '../escape.ts';
import { SIGNED_OUT } from '../signed-out.ts';
import type { PageContext } from './context.ts';
import type { ExploreFirstItem, ExploreFirstPage } from './explore-first.ts';
import { serverIcon } from './explore-icons.ts';
import { frameBar, frameRail, frameTabs } from './frame-view.ts';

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

/**
 * A drawing with its link laid over it, as the app has it: a link that held the drawing would hold the
 * drawing's words too, which are not its name.
 */
function linked(drawing: string | undefined, href: string, alt: string): string {
  return `${drawing ?? ''}<a href="${escapeHtml(href)}" aria-label="${escapeHtml(alt)}"></a>`;
}

/** The lines a row keeps room for, as in the app's grid. */
const ROW_LINES = 2;

/** What a row begins with: the office's sign on its tint, or the person's picture or initials. */
function leadOf(item: ExploreFirstItem): string {
  const lead = (look: string, inside: string): string =>
    `<i class="os-explore__lead${look}" aria-hidden="true">${inside}</i>`;
  if (item.kind === 'candidate') {
    const { person } = item.candidacy;
    const src = person.photo === null ? null : `/m/${person.photo.key}`;
    return lead(
      ' os-explore__lead--person',
      // A picture nobody is shown is not fetched.
      src !== null && isSafeHref(src)
        ? `<img src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async">`
        : escapeHtml(avatarInitials(person.name, null)),
    );
  }
  const illustration = illustrationFor(item.office.officeTypeId);
  const family = OFFICE_ILLUSTRATION_FAMILY[illustration];
  const isViolet = family !== undefined && OFFICE_FAMILY_TINT[family] === 'tintViolet';
  return lead(
    isViolet ? ' os-explore__lead--violet' : '',
    renderOfficeGlyph({ id: illustration, size: size.officeGlyph.lg, fill: 'currentColor' }),
  );
}

/** The same cell as the row the app draws where a tile would be too narrow. The stylesheet shows one of the two. */
function rowOf(item: ExploreFirstItem, href: string, t: TFunction, ctx: CardContext): string {
  const isOffice = item.kind === 'office';
  const title = isOffice ? item.office.title : item.candidacy.person.name;
  const lines = isOffice
    ? officeCardLines(item.office, t, ctx)
    : candidateCardLines(item.candidacy, t, ctx);
  const shown = lines.map((line) => escapeHtml(isOffice ? keepTogether(line) : line));
  while (shown.length < ROW_LINES) shown.push('&nbsp;');
  return (
    `<a class="os-explore__row" href="${escapeHtml(href)}" aria-label="${escapeHtml([title, ...lines].join('. '))}">${leadOf(item)}` +
    `<div class="os-explore__said"><b>${escapeHtml(title)}</b>${shown.map((line) => `<span>${line}</span>`).join('')}</div>` +
    `${serverIcon('chevronRight', size.icon.medium)}</a>`
  );
}

// The cells of a kept list, drawn once and written into every page until the list is read again.
const kept = new WeakMap<readonly ExploreFirstItem[], string>();

const STATE_NAMES: ReadonlySet<string> = new Set(STATE_CODES);

/** The heading over the part of a list that begins at a cell. */
function partHeading(text: string | null): string {
  return text === null ? '' : `<li class="os-explore__part"><h2>${escapeHtml(text)}</h2></li>`;
}

/**
 * What a person's own list says of itself, as the app does: the line it begins with, null where it is of the
 * whole country, whether it asks for the place of a person who gave none, and the heading over the first cell of
 * each later part. The count comes with the app.
 */
export function exploreParts(
  { items, state }: Pick<ExploreFirstPage, 'items' | 'state'>,
  { t }: PageContext,
): { line: string | null; asksPlace: boolean; headings: readonly (string | null)[] } {
  const code = state ?? items.find((item) => item.kind === 'office')?.office.state;
  const place =
    code !== undefined && STATE_NAMES.has(code) ? t(`common:state.${code.toLowerCase()}`) : null;
  const inState = (key: 'state' | 'moreState'): string =>
    place === null
      ? t('explore:filterOption.whereState')
      : t(`explore:results.${key}`, { state: place });
  const [first] = items;
  let part: ExplorePhase = first?.phase ?? 'nation';
  const headings = items.map(({ phase }) => {
    if (phase === undefined || phase === part) return null;
    part = phase;
    if (phase === 'nation') return null;
    return phase === 'mine' ? t('explore:results.mine') : inState('moreState');
  });
  const begins = first?.phase ?? 'nation';
  return {
    line:
      begins === 'nation' ? null : begins === 'mine' ? t('explore:results.mine') : inState('state'),
    // The list names the state of a person who has a place.
    asksPlace: (state ?? null) === null,
    headings,
  };
}

/** The list's first cells as links, each named by its tile's alt text; empty cells for no list. */
export function exploreCells(
  items: readonly ExploreFirstItem[] | null,
  { t }: PageContext,
  now: Date,
  headings: readonly (string | null)[] = [],
): string {
  if (items === null) {
    return '<li class="os-explore__cell"></li>'.repeat(EXPLORE_VIEW_TILES);
  }
  const before = kept.get(items);
  if (before !== undefined) {
    return before;
  }
  const ctx: CardContext = { locale: 'en', now };
  const tiles = items.slice(0, EXPLORE_VIEW_TILES).map((item) => {
    const tile = tileOf(item, t, ctx);
    return { ...tile, row: rowOf(item, tile.href, t, ctx) };
  });
  const drawn = renderTiles(
    tiles.map(({ model }) => model),
    exploreTileColors(),
    { width: size.canvasMinCell, prefix: 'os' },
  );
  const cells = tiles
    .map(
      ({ href, alt, row }, index) =>
        `${partHeading(headings[index] ?? null)}<li class="os-explore__cell">${linked(drawn[index], href, alt)}${row}</li>`,
    )
    .join('');
  kept.set(items, cells);
  return cells;
}

/** The first office of the list alone, with a link named by its tile's alt text; '' where there is none. */
export function landingCard(office: OfficeSummary | null, { t }: PageContext, now: Date): string {
  if (office === null) {
    return '';
  }
  const { model, href, alt } = tileOf({ kind: 'office', office }, t, { locale: 'en', now });
  const drawn = renderTiles([model], exploreTileColors(), {
    width: landingScene.tile.expanded,
    prefix: 'os-first',
  });
  return `<div class="os-landing__card">${linked(drawn[0], href, alt)}</div>`;
}

const SMALL = size.icon.small;
const MEDIUM = size.icon.medium;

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
  // The field for a ZIP code has no sign of a place: the button beside it has one.
  const icon = control === 'search' ? serverIcon('search', MEDIUM) : '';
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
  /**
   * The line over a person's own list, from `exploreParts`: null where that list has none, and undefined
   * where the page holds no list of theirs.
   */
  line?: string | null;
  /** Whether a person's own list asks for their place, from `exploreParts`. */
  asksPlace?: boolean;
  /** What `exploreTopics` drew; null for an account, whose likes come first, and where there are none. */
  topics: string | null;
};

/** The `#os-hero` block of `/explore`. */
export function exploreView(input: ExploreViewInput, ctx: PageContext): string {
  const { viewer, cells, topics, line, asksPlace = false } = input;
  const isOwn = line !== undefined;
  const { t } = ctx;
  const visitor = viewer === 'visitor';
  const words = (key: string): string => escapeHtml(t(key));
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
  // Shown on a phone alone, at the end of the topics' heading as in the app.
  const views =
    `<div class="os-explore__views" role="group" aria-label="${words('explore:mode.label')}">` +
    button(
      'view',
      'grid',
      'mode',
      words('explore:mode.grid'),
      `${serverIcon('grid', SMALL)}<span>${words('explore:mode.grid')}</span>`,
      ' aria-pressed="true"',
    ) +
    button(
      'view',
      'map',
      'mode',
      words('explore:mode.map'),
      `${serverIcon('map', SMALL)}<span>${words('explore:mode.map')}</span>`,
      ' aria-pressed="false"',
    ) +
    '</div>';
  // Which topics a person with an account likes the app alone knows.
  const issues =
    '<div class="os-explore__issues">' +
    `<p class="os-explore__issues-name">${words('explore:topics.label')}</p>` +
    (topics === null
      ? '<div class="os-explore__topics" aria-hidden="true"><i></i><i></i><i></i></div>'
      : `<div class="os-explore__topics" role="group" aria-label="${words('explore:topics.label')}">${topics}</div>`) +
    button('issues-all', 'topics', 'panel', null, words('explore:topics.open')) +
    views +
    '</div>';
  // A visitor's list is the whole country's and has no line over it: only a screen reader reads its heading.
  const title = `<h1 class="os-explore__title">${words('explore:results.nation')}</h1>`;
  const over =
    line === undefined
      ? '<div class="os-explore__line"></div>'
      : line === null
        ? title
        : `<h1 class="os-explore__line">${escapeHtml(line)}</h1>`;
  const place = asksPlace
    ? `<div class="os-explore__notice"><p>${serverIcon('info', MEDIUM)}<span>${words('explore:locationOff')}</span></p>` +
      `<a href="/settings/location">${words('feed:offices.setLocation')}</a></div>`
    : '';
  // The two ways to the offices near a visitor, on one line. On a phone an arrow stands for the words of
  // the field's button.
  const show = words('explore:filters.apply');
  const ask =
    '<div class="os-explore__ask"><div class="os-explore__zip">' +
    field(
      'code',
      'zip',
      words('common:ui.zip.label'),
      `<span>${words('common:ui.zip.label')}</span>`,
      `inputmode="numeric" autocomplete="postal-code" autocorrect="off" maxlength="10" enterkeyhint="go" ${FIRST_VIEW.group}="place"`,
    ) +
    button(
      'go',
      'zipGo',
      'place',
      show,
      `<span class="os-explore__short">${serverIcon('arrow', size.icon.standard)}</span><span class="os-explore__long">${show}</span>`,
    ) +
    '</div>' +
    button(
      'near',
      'near',
      'place',
      words('explore:visitor.nearMe'),
      `${serverIcon('near', MEDIUM)}${words('explore:map.nearMe')}`,
    ) +
    '</div>';
  return (
    `<div id="os-hero" class="os-explore">${EARLY_PRESS}${isOwn ? SIGNED_OUT : ''}${frameBar(viewer, START_PATH, ctx)}` +
    `<div class="os-explore__page">${frameRail(viewer, START_PATH, ctx)}` +
    `<div class="os-explore__main">${controls}${issues}<div class="os-explore__panes"><div class="os-explore__map"></div>` +
    `<div class="os-explore__results">${visitor ? title + ask : over + place}<ul class="os-explore__grid">${cells}</ul></div></div></div></div>` +
    `${visitor ? '' : frameTabs(START_PATH, ctx)}</div>`
  );
}
