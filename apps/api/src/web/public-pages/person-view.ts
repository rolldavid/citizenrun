// The first screen of a person's page as the server writes it (E-WEB-16): the name, the office they
// hold or run for, the one date and the closed parts, in the words and the places the app has them in,
// inside the app's frame. The app takes its place and does what was pressed meanwhile.
import {
  FIRST_VIEW,
  PAGE_FIT_FROM,
  pageContent,
  pageFitClass,
  pagePlate,
  parseSafeUrl,
  PERSON_CONTROLS,
  size,
  SOURCE_URL_MAX,
  START_PATH,
} from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';
import { avatarInitials } from '@citizenrun/shared/pages/initials';
import { keepDates } from '@citizenrun/shared/pages/keep-dates';
import { photoCreditOf } from '@citizenrun/shared/pages/person-facts';
import { personPartHeads } from '@citizenrun/shared/pages/person-parts';
import { presentPersonDuty, presentPersonTop } from '@citizenrun/shared/pages/person-top';
import type { PersonDate, PersonFacts, PersonLine } from '@citizenrun/shared/pages/person-top';
import { fitTitle } from '@citizenrun/shared/pages/title-fit';
import { EARLY_PRESS } from '../early-press.ts';
import { escapeHtml, isSafeHref } from '../escape.ts';
import type { PageContext } from './context.ts';
import { serverIcon } from './explore-icons.ts';
import { frameBar, frameRail } from './frame-view.ts';
import type { FrameViewer } from './frame-view.ts';

/** The lines a name takes beside its plate before the plate gives way to it, as in the app. */
const NAME_LINES = 3;

export type PersonViewInput = {
  viewer: FrameViewer;
  facts: PersonFacts;
  /** What the place of their office is called; null where the page has no such place. */
  place: string | null;
  now: Date;
  /** The clock of the office they hold; null without one. */
  zone: string | null;
};

const LOCALE = 'en';

/** The classes that fit a name beside its plate, or under it, in each window. */
function fitClasses(name: string): string {
  const classes = PAGE_FIT_FROM.flatMap((from) => {
    const { sides, gap } = pagePlate(from);
    const fit = fitTitle(
      name,
      { content: pageContent(from), gap, sides, role: 'title' },
      { lines: NAME_LINES, scale: 1, stacked: false },
    );
    return fit.stacked
      ? [pageFitClass('up', from)]
      : fit.side === sides[0]
        ? []
        : [pageFitClass('small', from)];
  });
  // A word too wide for a phone steps the name down.
  const whole = fitTitle(
    name,
    { content: pageContent(360), gap: 0, sides: [], role: 'title' },
    { lines: NAME_LINES, scale: 1, stacked: true },
  );
  return [
    'os-page__title',
    ...(whole.role === 'title' ? [] : ['os-page__title--less']),
    ...classes,
  ].join(' ');
}

/** The attributes of a control the app has too. */
function control(id: string, group: string | null = null): string {
  return `${FIRST_VIEW.control}="${escapeHtml(id)}"${group === null ? '' : ` ${FIRST_VIEW.group}="${group}"`}`;
}

/** The hero: back and share, the name with what is said of the person, and the photo or the initials. */
function heroOf(person: PersonDetail, lines: readonly string[], ctx: PageContext): string {
  const { t } = ctx;
  const src = person.photo === null ? null : `/m/${person.photo.key}`;
  const picture =
    src !== null && isSafeHref(src)
      ? `<img src="${escapeHtml(src)}" alt="" decoding="async">`
      : // The photo of a claimed page may come with its owner, whom this page does not name.
        person.claimed
        ? ''
        : escapeHtml(avatarInitials(person.name, null));
  return (
    '<div class="os-page__hero"><div class="os-page__bar">' +
    `<a class="os-page__disc" href="${START_PATH}" aria-label="${escapeHtml(t('common:ui.nav.back'))}">${serverIcon('back', size.icon.standard)}</a>` +
    `<button type="button" class="os-page__disc" ${control(PERSON_CONTROLS.share, 'act')} aria-label="${escapeHtml(t('common:ui.actions.share'))}">${serverIcon('share', size.icon.standard)}</button></div>` +
    `<div class="${fitClasses(person.name)}"><div class="os-page__name"><h1>${escapeHtml(person.name)}</h1>` +
    lines.map((line) => `<p>${escapeHtml(line)}</p>`).join('') +
    `</div><div class="os-page__plate" aria-hidden="true">${picture}</div></div></div>`
  );
}

/** The row of an office: its place under it, then what the person does there. */
function officeRow(line: PersonLine, duty: string | null): string {
  const under = [line.place, ...(line.note === null ? [] : [line.note])];
  return (
    `<a class="os-page__office" href="${escapeHtml(line.officeHref)}"><i class="os-page__pin">${serverIcon('pin', size.icon.standard)}</i>` +
    `<div class="os-page__said"><b>${escapeHtml(line.title)}</b>` +
    under.map((text) => `<span>${escapeHtml(text)}</span>`).join('') +
    (duty === null ? '' : `<span class="os-page__duty">${escapeHtml(duty)}</span>`) +
    `</div>${serverIcon('chevronRight', size.icon.medium)}</a>`
  );
}

function dateTile({ label, value, line }: PersonDate): string {
  return (
    `<div class="os-page__date"><p class="os-page__label">${serverIcon('calendar', size.icon.small)}${escapeHtml(label)}</p>` +
    `<p class="os-page__day">${escapeHtml(value)}</p>` +
    (line === null ? '' : `<p class="os-page__line">${escapeHtml(keepDates(line))}</p>`) +
    '</div>'
  );
}

/** The website and the credit of the photo; '' with neither. */
function quietWords(person: PersonDetail, { t }: PageContext): string {
  const website = person.website === null ? null : parseSafeUrl(person.website, SOURCE_URL_MAX);
  const credit =
    person.photo === null || person.photoSource === 'owner' ? null : photoCreditOf(person, t);
  const site =
    website === null || !isSafeHref(website.url)
      ? ''
      : `<p class="os-page__site"><a href="${escapeHtml(website.url)}" target="_blank" rel="noopener noreferrer nofollow" aria-label="${escapeHtml(t('profile:person.websiteName', { domain: website.domain }))}">${escapeHtml(t('profile:person.website'))}</a></p>`;
  const said = credit === null ? '' : `<p class="os-page__credit">${escapeHtml(credit)}</p>`;
  return site === '' && said === '' ? '' : `<div class="os-page__quiet">${site}${said}</div>`;
}

/** The parts of the page, each closed, under their heading. */
function closedParts({ facts, place, now, zone }: PersonViewInput, { t }: PageContext): string {
  const heads = personPartHeads(
    {
      data: facts,
      section: null,
      holdsRecord: false,
      where: place === null ? null : { name: place },
    },
    t,
    { locale: LOCALE, now, zone },
  );
  if (heads.length === 0) {
    return '';
  }
  const rows = heads.map(({ id, title, line }) => {
    const said = line === null ? title : `${title}. ${line}`;
    return (
      `<h3${id === 'where' ? ' class="os-page__part--where"' : ''}><button type="button" class="os-page__part" ${control(`${PERSON_CONTROLS.part}-${id}`)} aria-expanded="false" aria-label="${escapeHtml(said)}">` +
      `<span class="os-page__said"><b>${escapeHtml(title)}</b>${line === null ? '' : `<span>${escapeHtml(line)}</span>`}</span>${serverIcon('chevronDown', size.icon.medium)}</button></h3>`
    );
  });
  // Beside a wide page the place stands on its map, so it is no part of the page there.
  const alone = heads.every(({ id }) => id === 'where') ? ' os-page__more--where' : '';
  return `<div class="os-page__more${alone}"><h2>${escapeHtml(t('profile:person.more'))}</h2>${rows.join('')}</div>`;
}

/** Follow and Discuss, with the line that says what Discuss is. */
function actions(person: PersonDetail, viewer: FrameViewer, { t }: PageContext): string {
  const { name } = person;
  // Whether somebody follows the person already is theirs: their button keeps its place until the app says it.
  const follow =
    viewer === 'account'
      ? '<i class="os-page__follow"></i>'
      : `<button type="button" class="os-page__follow" ${control(PERSON_CONTROLS.follow, 'act')} aria-label="${escapeHtml(t('common:ui.actions.followSubject', { name }))}">${escapeHtml(t('common:ui.actions.follow'))}</button>`;
  const notes = (['profile:person.discussShort', 'profile:person.discussFull'] as const).map(
    (key) => `<p class="os-page__note">${escapeHtml(t(key))}</p>`,
  );
  return (
    `<div class="os-page__act"><div class="os-page__pair">${follow}` +
    `<button type="button" class="os-page__discuss" ${control(PERSON_CONTROLS.discuss, 'act')} aria-label="${escapeHtml(t('campaigns:discussName', { name }))}">${escapeHtml(t('campaigns:discuss'))}</button></div>${notes.join('')}</div>`
  );
}

/**
 * The first screen of `/c/:slug`. It stops where the app would draw something this page does not say:
 * under the date of a claimed page, whose owner it never names, and above a whole photo or a
 * campaign's own links. A page that is no longer listed offers nothing to press.
 */
export function personView(input: PersonViewInput, ctx: PageContext): string {
  const { viewer, facts, place, now, zone } = input;
  const { person } = facts;
  const { t } = ctx;
  const path = `/c/${person.slug}`;
  const words = { locale: LOCALE, now, zone };
  const top = presentPersonTop(facts, t, words);
  const rows = top.lines.map((line) => officeRow(line, presentPersonDuty(facts, line, t)));
  const over = [...rows, ...(top.date === null ? [] : [dateTile(top.date)])].join('');
  const listed = person.retiredAt === null;
  const whole =
    listed &&
    !person.claimed &&
    person.profilePhoto === null &&
    person.campaignLinks.length === 0 &&
    person.donateUrl === null &&
    person.volunteerUrl === null;
  const claim =
    whole && person.tools.claims
      ? `<button type="button" ${control(PERSON_CONTROLS.claim, 'act')}>${escapeHtml(t('profile:person.claim'))}</button>`
      : '';
  // The map's room, then the claim.
  const beside = (place === null ? '' : '<i></i>') + claim;
  return (
    `<div class="os-page">${frameBar(viewer, path, ctx)}<div class="os-page__row">${frameRail(viewer, path, ctx)}` +
    '<main class="os-page__main"><div class="os-page__scroll"><div class="os-page__block">' +
    heroOf(person, top.facts, ctx) +
    (over === ''
      ? '<div class="os-page__none"></div>'
      : `<div class="os-page__over">${over}</div>`) +
    (whole ? quietWords(person, ctx) + closedParts(input, ctx) : '') +
    (claim === '' ? '' : `<div class="os-page__claim">${claim}</div>`) +
    '</div></div>' +
    `<div class="os-page__side">${listed ? actions(person, viewer, ctx) : ''}${beside === '' ? '' : `<div class="os-page__aside">${beside}</div>`}</div>` +
    `</main></div>${EARLY_PRESS}</div>`
  );
}
