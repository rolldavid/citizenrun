// The landing as the server writes it (D-1184): the headline, the ways in, one office of today's list,
// and every step in words, so a visitor reads it and goes on before the app has started, and all of it
// without scripts. The app draws the same words in the same places and removes this block.
import { MARK_BESIDE_NAME, WORDMARK } from '@citizenrun/cards';
import {
  BRAND,
  EXPLORE_MAP_PATH,
  FIRST_VIEW,
  LANDING_CONTROLS,
  landingSteps,
  size,
  START_PATH,
} from '@citizenrun/shared';
import type { LandingOpen, LandingStepId, TFunction } from '@citizenrun/shared';
import { keepEnd } from '@citizenrun/shared/pages/keep-end';
import { brandMark } from '../brand-header.ts';
import { EARLY_PRESS } from '../early-press.ts';
import { escapeHtml } from '../escape.ts';
import type { PageContext } from './context.ts';
import { serverIcon } from './explore-icons.ts';

/** The one sentence of a step, which names no feature that is closed. */
function lineOf(step: LandingStepId, open: LandingOpen, t: TFunction): string {
  if (step !== 'chats') return t(`landing:steps.${step}.line`);
  if (!open.rooms) return t('landing:steps.chats.lineDmsOnly');
  return open.dms ? t('landing:steps.chats.line') : t('landing:steps.chats.lineRoomsOnly');
}

function lockup(appName: string): string {
  const mark = brandMark(
    Math.round(size.wordmarkCap.appBar * MARK_BESIDE_NAME.side),
    'os-mark-landing',
  );
  return (
    `<div class="os-landing__name" role="img" aria-label="${escapeHtml(appName)}">${mark}` +
    `<svg viewBox="0 0 ${String(WORDMARK.width)} ${String(WORDMARK.height)}" aria-hidden="true"><path d="${WORDMARK.d}"/></svg></div>`
  );
}

/** The field for a ZIP code with its button. What is typed stays there until the app takes it. */
function zipOf(t: TFunction): string {
  const label = escapeHtml(t('common:ui.zip.label'));
  const group = `${FIRST_VIEW.group}="place"`;
  return (
    `<div class="os-landing__zip"><label class="os-landing__code">${serverIcon('pin', size.icon.medium)}` +
    `<span class="os-landing__entry"><input type="text" placeholder=" " aria-label="${label}" inputmode="numeric" autocomplete="postal-code" autocorrect="off" maxlength="10" enterkeyhint="go" ${FIRST_VIEW.control}="${LANDING_CONTROLS.zip}" ${group}>` +
    `<span class="os-landing__empty" aria-hidden="true">${label}</span></span></label>` +
    `<button type="button" class="os-landing__show" ${FIRST_VIEW.control}="${LANDING_CONTROLS.zipGo}" ${group}>${escapeHtml(t('landing:hero.showOffices'))}</button></div>`
  );
}

/** The `#os-hero` block of `/`; `card` is the drawn office with its link, or nothing. */
export function landingView(input: { open: LandingOpen; card: string }, ctx: PageContext): string {
  const { t, appName } = ctx;
  const words = (key: string): string => escapeHtml(t(key));
  const explore = `<a class="os-landing__go" href="${EXPLORE_MAP_PATH}">${words('landing:hero.explore')}</a>`;
  const steps = landingSteps(input.open)
    .map(
      (step) =>
        `<section class="os-landing__step" data-part="${step}"><p class="os-landing__label">${words(`landing:steps.${step}.label`)}</p>` +
        `<h2>${words(`landing:steps.${step}.title`)}</h2>` +
        `<p class="os-landing__line">${escapeHtml(lineOf(step, input.open, t))}</p></section>`,
    )
    .join('');
  return (
    `<div id="os-hero" class="os-landing">${EARLY_PRESS}<div class="os-landing__sky os-landing__first">` +
    `<div class="os-landing__bar">${lockup(appName)}<nav class="os-landing__nav" aria-label="${words('common:ui.nav.main')}">` +
    `<a href="/sign-in">${words('landing:nav.signIn')}</a><a class="os-landing__up" href="/welcome">${words('landing:nav.signUp')}</a>` +
    `<a class="os-landing__in" href="${START_PATH}">${words('landing:nav.explore')}</a></nav></div>` +
    `<div class="os-landing__words"><h1>${words('landing:hero.title')}</h1>` +
    `<p class="os-landing__claim">${escapeHtml(keepEnd(t('landing:hero.line', { appName: BRAND.displayName })))}</p>${explore}` +
    `<p class="os-landing__or">${words('landing:hero.zip')}</p>${zipOf(t)}</div>` +
    `${input.card}</div>${steps}` +
    `<section class="os-landing__sky os-landing__end"><h2>${words('landing:close.title')}</h2>${explore}</section></div>`
  );
}
