// Sign-in as the server writes it (E-WEB-05): the form of its first stage, with the words the app
// draws in the same places, so a visitor types an address and presses on before the app has started.
// Nothing here sends it: the app takes what was typed and pressed as it takes this block's place.
import { MARK_BESIDE_NAME, WORDMARK, markFor } from '@citizenrun/cards';
import {
  breakpoints,
  FIRST_VIEW,
  SIGN_IN_CONTROLS,
  SIGN_IN_HERO_CSS,
  size,
  START_PATH,
} from '@citizenrun/shared';
import type { SignInPlace } from '@citizenrun/shared';
import { EARLY_PRESS } from '../early-press.ts';
import { escapeHtml, isSafeHref } from '../escape.ts';
import { KEPT_PRESS } from '../kept-press.ts';
import type { PageContext } from './context.ts';
import { serverIcon } from './explore-icons.ts';

/** The other ways in the web build offers beside email: the app keeps a place for each. */
export type OtherWaysIn = 0 | 1 | 2;

function lockup(appName: string): string {
  const mark = markFor(Math.round(size.wordmarkCap.appBar * MARK_BESIDE_NAME.side));
  const drawn = (box: string, d: string): string =>
    `<svg viewBox="0 0 ${box}" aria-hidden="true" focusable="false"><path fill="currentColor" fill-rule="evenodd" d="${d}"/></svg>`;
  return (
    `<div class="os-sign-in__name" role="img" aria-label="${escapeHtml(appName)}">` +
    drawn(`${String(mark.size)} ${String(mark.size)}`, mark.d) +
    drawn(`${String(WORDMARK.width)} ${String(WORDMARK.height)}`, WORDMARK.d) +
    '</div>'
  );
}

/** The line that names the terms and the privacy policy, each a link where the site's address is safe. */
function legalLine({ t, origin }: PageContext): string {
  const links: Readonly<Record<string, string>> = { terms: '/terms', privacy: '/privacy' };
  return escapeHtml(t('auth:methods.legal')).replace(
    /&lt;(\w+)&gt;(.*?)&lt;\/\1&gt;/g,
    (_whole, tag: string, words: string) => {
      const href = `${origin}${links[tag] ?? ''}`;
      return links[tag] !== undefined && isSafeHref(href)
        ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer nofollow">${words}</a>`
        : words;
    },
  );
}

/** In which windows the field has the focus as the page opens, as in the app. */
function fieldFocus(asked: boolean, otherWays: OtherWaysIn): string {
  return asked && otherWays === 0 ? 'all' : `(min-width:${String(breakpoints.medium)}px)`;
}

/**
 * The `#os-hero` block of `/sign-in` and `/welcome`: `place` is the private page the visitor asked for,
 * which the app names in its line and leads back from.
 */
export function signInView(
  { place, otherWays }: { place: SignInPlace | null; otherWays: OtherWaysIn },
  ctx: PageContext,
): string {
  const words = (key: string): string => escapeHtml(ctx.t(key));
  const title = place === 'discussion' ? 'auth:methods.chatTitle' : 'auth:methods.title';
  // Whether a discussion can be joined is the app's to say, which asks for it.
  const reason = place === 'discussion' ? 'seeDiscussion' : place;
  // Without a reason there is nothing to say: only a press on Discuss that this tab keeps fills the line.
  const line =
    reason === null
      ? '<p class="os-sign-in__body" hidden></p>'
      : `<p class="os-sign-in__body">${words(`auth:methods.reason.${reason}`)}</p>`;
  // Hidden where nobody was sent here: a press on Discuss that this tab keeps shows it.
  const back = `<a class="os-sign-in__back"${place === null ? ' hidden' : ''} href="${START_PATH}">${serverIcon('back', size.icon.medium)}${words('common:ui.nav.back')}</a>`;
  const kept =
    `<div class="os-sign-in__kept" data-title="${words('auth:methods.chatTitle')}" data-line="${words('auth:methods.reason.discuss')}"` +
    ` data-focus="${fieldFocus(true, otherWays)}" hidden></div>`;
  const group = `${FIRST_VIEW.group}="go"`;
  return (
    `<div id="os-hero" class="os-sign-in${place === null ? '' : ' os-sign-in--asked'}">` +
    `<div class="os-sign-in__hero"><div class="os-sign-in__column">${lockup(ctx.appName)}<div class="os-sign-in__spare"></div>` +
    `<p class="os-sign-in__claim">${words('auth:hero.start.title')}</p></div></div>` +
    `<div class="os-sign-in__side"><div class="os-sign-in__form"><div class="os-sign-in__head">${back}</div>${kept}` +
    `<h1>${words(title)}</h1>${line}` +
    `<p class="os-sign-in__label" id="os-sign-in-email">${words('auth:email.label')}</p>` +
    `<label class="os-sign-in__field"><input type="email" inputmode="email" autocomplete="email" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="next" aria-labelledby="os-sign-in-email" ${FIRST_VIEW.control}="${SIGN_IN_CONTROLS.email}" ${group} ${FIRST_VIEW.focus}="${fieldFocus(place !== null, otherWays)}"></label>` +
    `<button type="button" class="os-sign-in__go" ${FIRST_VIEW.control}="${SIGN_IN_CONTROLS.go}" ${group}>${words('auth:methods.email')}</button>` +
    '<div class="os-sign-in__room"></div>'.repeat(otherWays) +
    // Last, so the field it gives the focus to is there.
    `<p class="os-sign-in__legal">${legalLine(ctx)}</p></div></div>${KEPT_PRESS}${EARLY_PRESS}</div>`
  );
}

/** The head of the page: the app's name, as every page of the app has it until it has drawn, and the look. */
export function signInHead(appName: string): string {
  return `<title>${escapeHtml(appName)}</title><style>${SIGN_IN_HERO_CSS}</style>`;
}
