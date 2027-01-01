// The first screen of an office's page as the server writes it (E-WEB-15): what the office is and where,
// who holds it, the one date, what it does and Run, in the words and the places the app has them in,
// inside the app's frame. The app takes its place and does what was pressed meanwhile.
import { buildOfficeHeroModel } from '@citizenrun/cards';
import { renderIssueTile, renderOfficeArt } from '@citizenrun/cards/server';
import {
  candidatesExpected,
  color,
  formatNumber,
  holdersNotKnownText,
  isIssueId,
  issue,
  OFFICE_CONTROLS,
  radius,
  sentOrNull,
  size,
  space,
  START_PATH,
  unnamedSeatLines,
} from '@citizenrun/shared';
import type { OfficeDetail, PersonSummary } from '@citizenrun/shared';
import { officeDepthOf } from '@citizenrun/shared/pages/depth';
import { avatarInitials } from '@citizenrun/shared/pages/initials';
import { keepDates } from '@citizenrun/shared/pages/keep-dates';
import { presentAbout } from '@citizenrun/shared/pages/office-about';
import type { Fact } from '@citizenrun/shared/pages/office-about';
import { holderWords, incomingWords } from '@citizenrun/shared/pages/office-holder';
import type { HolderWords } from '@citizenrun/shared/pages/office-holder';
import { officePartHeads } from '@citizenrun/shared/pages/office-parts';
import { officeAt, runStateOf, unavailableLabel } from '@citizenrun/shared/pages/office-run';
import {
  candidateLine,
  candidatePartyOf,
  lastBallotWords,
  runnersAwaited,
} from '@citizenrun/shared/pages/office-running';
import {
  officePlaceLine,
  presentEndedNotice,
  presentHeldBy,
  presentNextDate,
  presentNotices,
  presentOpenSeat,
  presentWhereToVote,
  standsAlone,
} from '@citizenrun/shared/pages/office-top';
import { roleLinesOf } from '@citizenrun/shared/pages/over-time';
import type { PageCtx } from '@citizenrun/shared/pages/words';
import { EARLY_PRESS } from '../early-press.ts';
import { escapeHtml, isSafeHref } from '../escape.ts';
import type { PageContext } from './context.ts';
import { serverIcon } from './explore-icons.ts';
import type { ServerIcon } from './explore-icons.ts';
import { frameBar, frameRail } from './frame-view.ts';
import type { FrameViewer } from './frame-view.ts';
import { closedParts, control, dateTile } from './page-parts.ts';
import { titleClasses } from './title-classes.ts';

export type OfficeViewInput = {
  viewer: FrameViewer;
  office: OfficeDetail;
  now: Date;
};

const LOCALE = 'en';
/** The lines an office's title takes beside its drawing on a phone, as in the app. */
const TITLE_LINES = 5;
/** The holders a long list opens with, and the most it shows whole, as the app folds it. */
const FIRST_HOLDERS = 4;
const WHOLE_HOLDERS = 6;

type Holder = OfficeDetail['officeholders'][number];
type Drawn = {
  viewer: FrameViewer;
  office: OfficeDetail;
  holders: readonly { holder: Holder; words: HolderWords }[];
  words: PageCtx;
  ctx: PageContext;
};

/** A drawing keeps its light colors in both themes: its plate is white in both. */
const PLATE = {
  ink: color.light.artStart,
  paper: color.light.surface,
  tone: color.light.artTint,
  spot: color.light.accent,
  body: [color.light.artStart, color.light.artEnd],
} as const;

/** The pill of the office's topic, or of its level where it has none. */
function topicPill({ label, issueId }: { label: string; issueId: string | null }): string {
  const side = size.chipSmall - 2 * space.x1;
  const tile =
    issueId === null
      ? ''
      : isIssueId(issueId)
        ? renderIssueTile(
            issueId,
            { icon: issue[issueId].light, tint: issue[issueId].tintLight },
            { side, corner: radius.full, icon: size.icon.small },
          )
        : serverIcon('tag', side);
  return `<div class="os-page__topic"><p>${tile}<span>${escapeHtml(label)}</span></p></div>`;
}

/** The hero: back, Save and Share, the topic, the office and its place, and its drawing. */
function heroOf({ viewer, office, words, ctx }: Drawn): string {
  const { t } = ctx;
  const model = buildOfficeHeroModel(
    { office, featuredPerson: office.featuredOfficeholder, lastResult: null },
    t,
    words,
    { stickerAllowed: false, photoHrefFor: () => null },
  );
  const place = officePlaceLine(office, t);
  // Whether somebody saved the office already is theirs: its place stays until the app says it.
  const save =
    viewer === 'account'
      ? '<i></i>'
      : sentOrNull(office.endedOn) === null
        ? `<button type="button" class="os-page__disc" ${control(OFFICE_CONTROLS.bookmark, 'act')} aria-label="${escapeHtml(t('common:ui.actions.bookmark'))}">${serverIcon('campaigns', size.icon.standard)}</button>`
        : '';
  return (
    '<div class="os-page__hero"><div class="os-page__bar">' +
    `<a class="os-page__disc" href="${START_PATH}" aria-label="${escapeHtml(t('common:ui.nav.back'))}">${serverIcon('back', size.icon.standard)}</a>` +
    `<div class="os-page__two">${save}<button type="button" class="os-page__disc" ${control(OFFICE_CONTROLS.share, 'act')} aria-label="${escapeHtml(t('common:device.share.share'))}">${serverIcon('share', size.icon.standard)}</button></div></div>` +
    topicPill(model.kicker) +
    `<div class="${titleClasses(office.title, { lines: TITLE_LINES, drawn: true })}"><div class="os-page__name"><h1 class="os-page__heading">${escapeHtml(office.title)}</h1>` +
    (place === null ? '' : `<p class="os-page__byline">${escapeHtml(place)}</p>`) +
    `</div><div class="os-page__plate" aria-hidden="true">${renderOfficeArt({ id: model.illustrationId, size: size.heroPlate.base, roles: PLATE }, 'os-art')}</div></div></div>`
  );
}

/** The words of a row: a name, and the lines under it that are known. */
function rowWords(name: string, line: string | null, duty: string | null = null): string {
  return (
    `<div class="os-page__said"><b>${escapeHtml(name)}</b>` +
    (duty === null ? '' : `<span class="os-page__duty">${escapeHtml(duty)}</span>`) +
    (line === null ? '' : `<span>${escapeHtml(line)}</span>`) +
    '</div>'
  );
}

const faceOf = (inside: string): string =>
  `<i class="os-page__face" aria-hidden="true">${inside}</i>`;

/** The row of one person, which leads to their page where they have one. */
function personRow(
  person: PersonSummary,
  { line, duty = null }: { line: string | null; duty?: string | null },
): string {
  const src = person.photo === null ? null : `/m/${person.photo.key}`;
  const face =
    src !== null && isSafeHref(src)
      ? `<img src="${escapeHtml(src)}" alt="" decoding="async">`
      : escapeHtml(avatarInitials(person.name, null));
  const inside = faceOf(face) + rowWords(person.name, line, duty);
  // A person kept only on a roster has no page.
  return person.rosterOnly
    ? `<div class="os-page__office">${inside}</div>`
    : `<a class="os-page__office" href="/c/${escapeHtml(person.slug)}">${inside}${serverIcon('chevronRight', size.icon.medium)}</a>`;
}

/** The way to the rest of a list. */
const showAll = (id: string, label: string, look = ''): string =>
  `<p class="os-page__all${look}"><button type="button" ${control(id)}>${escapeHtml(label)}</button></p>`;

/** A part of the page in the open, under its heading. */
const section = (title: string, inside: string, count: string | null = null): string => {
  const head = `<h2>${escapeHtml(title)}</h2>`;
  return `<div class="os-page__more">${count === null ? head : `<div class="os-page__counted">${head}<span>${escapeHtml(count)}</span></div>`}${inside}</div>`;
};

const under = (line: string | null): string =>
  line === null ? '' : `<p class="os-page__under">${escapeHtml(line)}</p>`;

/** Who holds it and the one date, over the hero's edge. */
function overEdge({ office, holders, words, ctx }: Drawn): string {
  const { t } = ctx;
  const held = { office, officeholders: holders };
  const seat = presentOpenSeat(office, holders, t, LOCALE);
  const [only] = standsAlone(held) ? holders : [];
  const board = presentHeldBy(held, t, LOCALE);
  const next = presentNextDate(office, t, words);
  if (seat === null && only === undefined && board === null && next === null) {
    return '';
  }
  const where = presentWhereToVote(office, t, words);
  const parts = [
    seat === null
      ? ''
      : `<div class="os-page__office"><div class="os-page__said"><b>${escapeHtml(seat.title)}</b>${seat.line === null ? '' : `<span>${escapeHtml(seat.line)}</span>`}</div></div>`,
    only === undefined ? '' : personRow(only.holder.person, only.words) + under(only.words.leaving),
    board === null
      ? ''
      : `<button type="button" class="os-page__office" ${control(OFFICE_CONTROLS.heldBy, 'act')}><span class="os-page__said"><b>${escapeHtml(board.title)}</b><span class="os-page__cut">${escapeHtml(board.line)}</span></span>${serverIcon('chevronRight', size.icon.medium)}</button>`,
    next === null ? '' : dateTile(next),
    where === null || !isSafeHref(where.href)
      ? ''
      : `<p class="os-page__where"><a href="${escapeHtml(where.href)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(where.label)}</a></p>`,
  ];
  return `<div class="os-page__over">${parts.join('')}</div>`;
}

function notice(kind: 'info' | 'warning', words: string): string {
  return `<div class="os-page__notice">${serverIcon(kind, size.icon.medium)}<div>${words}</div></div>`;
}

/** What happened to the office. */
function notices({ office, words, ctx }: Drawn): string {
  const { t } = ctx;
  const ended = presentEndedNotice(office, t, words);
  const said = presentNotices(office, t).map(({ kind, text }) =>
    notice(kind, `<p class="os-page__text">${escapeHtml(text)}</p>`),
  );
  if (ended !== null) {
    const { text, successor, link } = ended;
    said.unshift(
      notice(
        'warning',
        `<p class="os-page__text">${escapeHtml(text)}</p>` +
          (successor === null ? '' : `<p class="os-page__text">${escapeHtml(successor)}</p>`) +
          (link === null ? '' : `<a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a>`),
      ),
    );
  }
  return said.length === 0 ? '' : `<div class="os-page__notices">${said.join('')}</div>`;
}

const FACT_ICONS: Readonly<Record<string, ServerIcon>> = { termYears: 'calendar' };
/** The most characters of a value in the large type, as on the app's tile. */
const SHORT_VALUE = 32;

function factTile({ key, label, value, line = null, qualifier }: Fact, ctx: PageContext): string {
  const { t } = ctx;
  const icon = FACT_ICONS[key];
  const before =
    qualifier === 'upTo'
      ? t('common:qualifier.upTo')
      : qualifier === 'atLeast'
        ? t('common:qualifier.atLeast')
        : value.about
          ? t('common:about')
          : null;
  const text = value.text ?? '';
  const long = text.length > SHORT_VALUE ? ' os-page__day--long' : '';
  return (
    `<div class="os-page__date"><p class="os-page__label">${icon === undefined ? '' : serverIcon(icon, size.icon.small)}${escapeHtml(label)}</p>` +
    `<p class="os-page__day${long}">${before === null ? '' : `<span class="os-page__qualifier">${escapeHtml(before)}</span> `}${escapeHtml(text)}</p>` +
    (line === null ? '' : `<p class="os-page__line">${escapeHtml(keepDates(line))}</p>`) +
    '</div>'
  );
}

/** What the office does, its pay and its term. A fact without a value is the app's to say. */
function about({ office, words, ctx }: Drawn): { html: string; whole: boolean } {
  const { t } = ctx;
  const { description, filled, facts, members } = presentAbout(office, t, words);
  const whole = facts.every(({ value }) => value.text !== null);
  const parts = [
    ...[description, filled].map((text) =>
      text === null ? '' : `<p class="os-page__text">${escapeHtml(text)}</p>`,
    ),
    facts.length === 0 || !whole
      ? ''
      : `<div class="os-page__tiles">${facts.map((fact) => factTile(fact, ctx)).join('')}</div>`,
    members === null || !whole ? '' : `<p class="os-page__members">${escapeHtml(members)}</p>`,
  ].join('');
  return {
    html:
      parts === ''
        ? ''
        : section(t('office:section.about'), `<div class="os-page__about">${parts}</div>`),
    whole,
  };
}

/** Who holds a board: the first of them, the seats without a name, and who was elected and waits. */
function boardOf({ office, holders, words, ctx }: Drawn): string {
  const { t } = ctx;
  if (standsAlone({ office, officeholders: holders })) {
    return '';
  }
  const unnamed = office.seats > 1 ? unnamedSeatLines(office, t, LOCALE) : [];
  const incoming = incomingWords(office, t, words);
  if (holders.length + unnamed.length + incoming.length === 0) {
    return '';
  }
  const ended = sentOrNull(office.endedOn) !== null;
  const folded = holders.length > WHOLE_HOLDERS;
  const rows = holders
    .slice(0, folded ? FIRST_HOLDERS : holders.length)
    .map(
      ({ holder, words: said }) =>
        personRow(holder.person, said) + under(said.retention) + under(said.leaving),
    );
  const rest = [
    ...unnamed.map(
      ({ seats, reason }) =>
        `<div class="os-page__office"><div class="os-page__said"><b>${escapeHtml(reason)}</b><span class="os-page__cut">${escapeHtml(seats)}</span></div></div>`,
    ),
    ...incoming.map(
      ({ name, line }) =>
        `<div class="os-page__office">${faceOf(escapeHtml(avatarInitials(name, null)))}${rowWords(name, line)}</div>`,
    ),
  ];
  const short =
    holders.length === 0 || ended
      ? null
      : holdersNotKnownText(sentOrNull(office.holdersNotKnown) ?? 0, t);
  return section(
    ended ? t('office:section.holdersLast') : t('office:section.holders'),
    (rows.length === 0 ? '' : `<div class="os-page__rows">${rows.join('')}</div>`) +
      (folded
        ? showAll(
            OFFICE_CONTROLS.allHolders,
            t('office:running.showAll', { count: formatNumber(holders.length, LOCALE) }),
            ' os-page__all--edged',
          )
        : '') +
      (rest.length === 0 ? '' : `<div class="os-page__rows">${rest.join('')}</div>`) +
      (short === null ? '' : `<p class="os-page__short-of">${escapeHtml(short)}</p>`),
  );
}

/** The row that stands for a person who says that they run until the app has read them. */
const WAITING = '<i class="os-page__wait"><b></b><b></b></i>';

/** Who is running, as the app draws it until the office answers. */
function running({ office, words, ctx }: Drawn): string {
  const { t } = ctx;
  const { candidates, candidatesCount } = office;
  const awaited = runnersAwaited(office);
  if (candidatesCount + awaited === 0) {
    return candidatesExpected(office, words.now)
      ? section(
          t('office:section.running'),
          `<p class="os-page__unlisted">${escapeHtml(t('office:running.notListed'))}</p>`,
        )
      : '';
  }
  const partyOf = candidatePartyOf(office, officeDepthOf(office));
  const count = formatNumber(candidatesCount, LOCALE);
  const rows = candidates.map((each) =>
    personRow(each.person, { line: candidateLine(each, partyOf(each), t, words) }),
  );
  return section(
    t('office:section.running'),
    (rows.length === 0 ? '' : `<div class="os-page__rows">${rows.join('')}</div>`) +
      (candidatesCount > candidates.length
        ? showAll(OFFICE_CONTROLS.allRunning, t('office:running.showAll', { count }))
        : '') +
      (awaited === 0
        ? ''
        : `<div class="os-page__says"><p>${escapeHtml(t('office:running.says'))}</p>${WAITING.repeat(awaited)}</div>`),
    // The count takes in those who say that they run, so it waits for them.
    awaited === 0 ? count : null,
  );
}

/** The people of the last ballot, while its result is not known. */
function lastBallot({ office, words, ctx }: Drawn): string {
  const said = lastBallotWords(office, ctx.t, words, false);
  if (said === null) {
    return '';
  }
  const { title, line, people, showAll: all, more } = said;
  return section(
    title,
    `<p class="os-page__lead">${escapeHtml(line)}</p>` +
      `<div class="os-page__rows">${people.map(({ person, party }) => personRow(person, { line: party })).join('')}</div>` +
      (all === null ? '' : showAll(OFFICE_CONTROLS.allOfBallot, all)) +
      (more === null ? '' : `<p class="os-page__all os-page__members">${escapeHtml(more)}</p>`),
  );
}

/** What stands under who holds the office, down to the page's end. */
function rest(drawn: Drawn): string {
  const { office, words, ctx } = drawn;
  const { t } = ctx;
  return (
    running(drawn) +
    lastBallot(drawn) +
    closedParts(
      t('office:section.more'),
      officePartHeads(office, officeDepthOf(office), t, words),
      OFFICE_CONTROLS.part,
    )
  );
}

/** Run, Follow and Discuss. */
function actions({ viewer, office, ctx }: Drawn): string {
  const { t } = ctx;
  const { runUnavailable } = runStateOf(office);
  const name = t('common:ui.actions.runLong');
  // Whether somebody runs already, or follows, is theirs: the places stay until the app says it.
  const mine = viewer === 'account';
  const reason = runUnavailable === null ? null : unavailableLabel(runUnavailable, t);
  const run = mine
    ? '<i></i>'
    : reason === null
      ? `<button type="button" ${control(OFFICE_CONTROLS.run, 'act')} aria-label="${escapeHtml(name)}"><span class="os-page__whole">${escapeHtml(name)}</span><span class="os-page__short">${escapeHtml(t('common:ui.actions.run'))}</span></button>`
      : `<p class="os-page__text">${escapeHtml(reason)}</p>`;
  const twin = `data-twin="${escapeHtml(t('common:ui.actions.following'))}"`;
  const follow = mine
    ? `<i class="os-page__follow" ${twin}></i>`
    : sentOrNull(office.endedOn) === null
      ? `<button type="button" class="os-page__follow" ${control(OFFICE_CONTROLS.follow, 'act')} ${twin}>${escapeHtml(t('common:ui.actions.follow'))}</button>`
      : '';
  const discuss = `<button type="button" class="os-page__discuss" ${control(OFFICE_CONTROLS.discuss, 'act')} aria-label="${escapeHtml(t('campaigns:discussName', { name: office.title }))}">${serverIcon('chats', size.icon.standard)}<span>${escapeHtml(t('campaigns:discuss'))}</span></button>`;
  // Beside a reason Discuss is its sign, and with larger text the reason stands over the buttons.
  const forms = [
    ...(reason === null || mine ? [] : [' os-page__bar3--not']),
    ...(reason === null || follow === '' ? [] : [' os-page__bar3--line']),
  ].join('');
  return `<div class="os-page__act"><div class="os-page__bar3${forms}"><div class="os-page__run">${run}</div>${follow}${discuss}</div></div>`;
}

/**
 * The page of `/office/:slug` as the app draws it before the office answers, with each part closed.
 */
export function officeView(input: OfficeViewInput, ctx: PageContext): string {
  const { viewer, now } = input;
  const office = officeAt(input.office, now);
  const path = `/office/${office.slug}`;
  const words: PageCtx = { locale: LOCALE, now, zone: office.jurisdiction.timezone };
  const officeholders = office.officeholders.map((holder) => ({ holder }));
  const roles = Object.fromEntries(
    office.officeholders.map(({ person, roles: held }) => [person.id, roleLinesOf(held)]),
  );
  const said = holderWords(office, officeholders, officeDepthOf(office), roles, ctx.t, words);
  const holders = officeholders.flatMap(({ holder }, index) => {
    const each = said[index];
    return each === undefined ? [] : [{ holder, words: each }];
  });
  const drawn: Drawn = { viewer, office, holders, words, ctx };
  const { html, whole } = about(drawn);
  const over = overEdge(drawn);
  return (
    `<div class="os-page">${frameBar(viewer, path, ctx)}<div class="os-page__row">${frameRail(viewer, path, ctx)}` +
    '<main class="os-page__main"><div class="os-page__scroll"><div class="os-page__block">' +
    heroOf(drawn) +
    over +
    notices(drawn) +
    html +
    (whole ? boardOf(drawn) + rest(drawn) : '') +
    '</div></div>' +
    `<div class="os-page__side">${actions(drawn)}<div class="os-page__aside"><i></i></div></div>` +
    `</main></div>${EARLY_PRESS}</div>`
  );
}
