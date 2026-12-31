// Sign-in as the server writes it (E-WEB-05): the ways in of its first stage, with the words the app
// draws in the same places, so a visitor can press one before the app has started. Nothing here signs
// anybody in: the app takes what was pressed as it takes this block's place.
import { MARK_BESIDE_NAME, WORDMARK, markFor } from '@citizenrun/cards';
import {
  FIRST_VIEW,
  GOOGLE_MARK,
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

/** The providers the web build offers beside a passkey and email: Google, or none. */
export type OtherWaysIn = 0 | 1;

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

/** One way in, as the app's own button of it. */
function wayIn(way: keyof typeof SIGN_IN_CONTROLS, mark: string, words: string): string {
  const leads = way === 'passkey' ? ' os-sign-in__way--passkey' : '';
  return (
    `<button type="button" class="os-sign-in__way${leads}" ${FIRST_VIEW.control}="${SIGN_IN_CONTROLS[way]}"` +
    ` ${FIRST_VIEW.group}="way">${mark}${words}</button>`
  );
}

function googleMark(): string {
  const [side, box] = [String(size.icon.medium), String(GOOGLE_MARK.side)];
  const parts = GOOGLE_MARK.parts.map(({ d, fill }) => `<path fill="${fill}" d="${d}"/>`).join('');
  return `<svg width="${side}" height="${side}" viewBox="0 0 ${box} ${box}" aria-hidden="true" focusable="false">${parts}</svg>`;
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
    ' hidden></div>';
  return (
    `<div id="os-hero" class="os-sign-in${place === null ? '' : ' os-sign-in--asked'}">` +
    `<div class="os-sign-in__hero"><div class="os-sign-in__column">${lockup(ctx.appName)}<div class="os-sign-in__spare"></div>` +
    `<p class="os-sign-in__claim">${words('auth:hero.start.title')}</p></div></div>` +
    `<div class="os-sign-in__side"><div class="os-sign-in__form"><div class="os-sign-in__head">${back}</div>${kept}` +
    `<h1>${words(title)}</h1>${line}` +
    wayIn('passkey', serverIcon('key', size.icon.medium), words('auth:methods.passkey')) +
    (otherWays === 0 ? '' : wayIn('google', googleMark(), words('auth:methods.google'))) +
    wayIn('email', '', words('auth:methods.email')) +
    `<p class="os-sign-in__legal">${legalLine(ctx)}</p></div></div>${KEPT_PRESS}${EARLY_PRESS}</div>`
  );
}

/** The head of the page: the app's name, as every page of the app has it until it has drawn, and the look. */
export function signInHead(appName: string): string {
  return `<title>${escapeHtml(appName)}</title><style>${SIGN_IN_HERO_CSS}</style>`;
}
