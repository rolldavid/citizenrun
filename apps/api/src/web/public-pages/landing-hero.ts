// The landing page's first view as the server writes it (E-WEB-05): the lockup, the ways in, the
// headline and the sentence about the featured office, so a visitor reads the page before the app
// has started. The app draws the same words in the same places and removes this block.
import {
  buildLandingCardModel,
  landingCardSteps,
  MARK_BESIDE_NAME,
  markFor,
  WORDMARK,
} from '@citizenrun/cards';
import { isIssueId, landingPromise, size } from '@citizenrun/shared';
import type { IssueNamer, OfficeSummary } from '@citizenrun/shared';
import { escapeHtml } from '../escape.ts';
import type { PageContext } from './context.ts';

const MARK = markFor(Math.round(size.wordmarkCap.rail * MARK_BESIDE_NAME.side));

function drawing(className: string, width: number, height: number, d: string, rule = ''): string {
  return (
    `<svg class="${className}" viewBox="0 0 ${String(width)} ${String(height)}" aria-hidden="true" focusable="false">` +
    `<path${rule} d="${d}"/></svg>`
  );
}

const LOCKUP =
  drawing('os-landing__mark', MARK.size, MARK.size, MARK.d, ' fill-rule="evenodd"') +
  drawing('os-landing__name', WORDMARK.width, WORDMARK.height, WORDMARK.d);

/** The short name of an issue, whose key is its id in camel case. */
const issueName: IssueNamer = (id, t) =>
  isIssueId(id)
    ? t(
        `common:issueShort.${id.replace(/-(\w)/g, (_dash, letter: string) => letter.toUpperCase())}`,
      )
    : null;

/**
 * The `#os-hero` block of `/`, about the featured office, or about no office when there is none.
 * `signIn` is where both ways in lead: the sign-in page, with where the visitor was going.
 * The office's card is an empty box of the height the app gives it, so nothing moves when it is drawn.
 */
export function landingHero(
  featured: OfficeSummary | null,
  signIn: `/${string}`,
  ctx: PageContext,
  now = new Date(),
): string {
  const { t, appName } = ctx;
  const promise = landingPromise(featured, t, 'en', issueName);
  const sentence = promise.sentence
    .map(({ text, tag }) =>
      tag === null ? escapeHtml(text) : `<strong>${escapeHtml(text)}</strong>`,
    )
    .join('');
  const way = (name: string, href: string, label: string): string =>
    `<a class="os-landing__${name}" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
  const steps = landingCardSteps(
    featured === null ? null : buildLandingCardModel(featured, t, { locale: 'en', now }),
  );
  const { source, sourcesPath } = promise;
  const said = (source ?? [])
    .map(({ text, tag }) =>
      tag === null || sourcesPath === null
        ? escapeHtml(text)
        : `<a href="${escapeHtml(sourcesPath)}">${escapeHtml(text)}</a>`,
    )
    .join('');
  return (
    `<div id="os-hero" class="${featured === null ? 'os-landing os-landing--alone' : 'os-landing'}">` +
    '<div class="os-landing__hero"><div class="os-landing__header">' +
    `<div class="os-landing__lockup" role="img" aria-label="${escapeHtml(appName)}">${LOCKUP}</div>` +
    `<nav class="os-landing__ways" aria-label="${escapeHtml(t('common:ui.nav.main'))}">` +
    way('log-in', signIn, t('common:ui.visitor.logIn')) +
    way('sign-up', signIn, t('common:ui.visitor.signUp')) +
    way('explore', '/explore', t('common:ui.nav.explore')) +
    '</nav></div><div class="os-landing__row"><div class="os-landing__words">' +
    `<h1 class="os-landing__title">${escapeHtml(t('feed:landing.title'))}</h1>` +
    `<p class="os-landing__lead">${sentence}</p>` +
    (source === null ? '' : `<p class="os-landing__source">${said}</p>`) +
    '<div class="os-landing__room"></div></div>' +
    `<div class="os-landing__card os-landing__card--${String(steps)}"></div></div></div></div>`
  );
}
