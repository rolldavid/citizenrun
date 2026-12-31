// The frame round a page as the server writes it (E-WEB-05): a visitor's bar on a phone, and on a wider
// window the side navigation. It is the app's own frame, in the same places, whichever page it stands round.
import { MARK_BESIDE_NAME, WORDMARK } from '@citizenrun/cards';
import { signInPath, size, START_PATH } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { brandMark } from '../brand-header.ts';
import { escapeHtml } from '../escape.ts';
import type { PageContext } from './context.ts';
import { serverIcon } from './explore-icons.ts';

/** The mark and the name as the app's lockup draws them in its bar and in its rail. */
function lockup(appName: string, where: 'bar' | 'rail'): string {
  const capHeight = where === 'bar' ? size.wordmarkCap.appBar : size.wordmarkCap.rail;
  const mark = brandMark(Math.round(capHeight * MARK_BESIDE_NAME.side), `os-mark-${where}`);
  const [width, height] = [String(WORDMARK.width), String(WORDMARK.height)];
  return (
    `<div class="os-frame__lockup" role="img" aria-label="${escapeHtml(appName)}">${mark}` +
    `<svg class="os-frame__name" viewBox="0 0 ${width} ${height}" aria-hidden="true"><path d="${WORDMARK.d}"/></svg></div>`
  );
}

/** The two ways in: both lead to the sign-in page, and back to `path` after it. */
function ways(t: TFunction, path: string, order: readonly ('sign-in' | 'sign-up')[]): string {
  const label = {
    'sign-in': t('common:ui.visitor.logIn'),
    'sign-up': t('common:ui.visitor.signUp'),
  };
  return order
    .map(
      (way) =>
        `<a class="os-frame__${way}" href="${escapeHtml(signInPath(path))}">${escapeHtml(label[way])}</a>`,
    )
    .join('');
}

export const PLACES = [
  { icon: 'explore', here: 'exploreFilled', path: '/explore', label: 'common:ui.nav.explore' },
  {
    icon: 'campaigns',
    here: 'campaignsFilled',
    path: '/campaigns',
    label: 'common:ui.nav.campaigns',
  },
  { icon: 'chats', here: 'chatsFilled', path: '/chats', label: 'common:ui.nav.chats' },
  // The server writes no first view of these two, so nobody is at one of them here.
  { icon: 'activity', here: 'activity', path: '/activity', label: 'common:ui.nav.activity' },
  { icon: 'profile', here: 'profile', path: '/profile', label: 'common:ui.nav.profile' },
] as const;
type Place = (typeof PLACES)[number];
/** What the rail of a visitor holds: the page that works without an account. */
const VISITOR_PLACES = [PLACES[0]] as const;

/** One destination of the rail; `here`: it is marked as the one a person is at, as the app marks it. */
function place({ icon, here: filled, path, label }: Place, here: boolean, t: TFunction): string {
  const word = escapeHtml(t(label));
  // The narrow rail shows the icon alone, so the name stands on the link itself.
  return (
    `<a class="os-frame__place${here ? ' os-frame__place--here' : ''}" href="${path}" aria-label="${word}"${here ? ' aria-current="page"' : ''}>` +
    `<i>${serverIcon(here ? filled : icon, size.icon.standard)}</i><span class="os-frame__word">${word}</span></a>`
  );
}

/** Who a page is written for: a visitor, or somebody with a session, whoever they are. */
export type FrameViewer = 'visitor' | 'account';

/** The bar over a visitor's page on a phone; '' for a person with an account, who has none. */
export function frameBar(viewer: FrameViewer, path: string, { t, appName }: PageContext): string {
  return viewer === 'account'
    ? ''
    : `<nav class="os-frame__bar" aria-label="${escapeHtml(t('common:ui.nav.main'))}">${lockup(appName, 'bar')}` +
        `<div class="os-frame__ways">${ways(t, path, ['sign-in', 'sign-up'])}</div></nav>`;
}

/** The side navigation of a wider window; for a visitor with the way into an account at its end. */
export function frameRail(viewer: FrameViewer, path: string, { t, appName }: PageContext): string {
  const visitor = viewer === 'visitor';
  const places = visitor ? VISITOR_PLACES : PLACES;
  // A visitor reached every page from Explore; somebody with an account is at a destination or at none.
  const at = visitor ? START_PATH : path;
  return (
    `<nav class="os-frame__rail" aria-label="${escapeHtml(t('common:ui.nav.main'))}">${lockup(appName, 'rail')}` +
    `<div class="os-frame__places">${places.map((one) => place(one, one.path === at, t)).join('')}</div>` +
    (visitor
      ? `<a class="os-frame__enter" href="${escapeHtml(signInPath(path))}" aria-label="${escapeHtml(t('common:ui.visitor.signUp'))}">${serverIcon('profile', size.icon.standard)}</a>` +
        `<div class="os-frame__card">${ways(t, path, ['sign-up', 'sign-in'])}</div>`
      : '') +
    '</nav>'
  );
}

/** The five destinations at the foot of a phone, for a person with an account; the one at `path` is marked. */
export function frameTabs(path: string, { t }: PageContext): string {
  const tabs = PLACES.map((one) => {
    const here = one.path === path;
    return (
      `<a class="os-frame__tab${here ? ' os-frame__tab--here' : ''}" href="${one.path}"${here ? ' aria-current="page"' : ''}>` +
      `<i>${serverIcon(here ? one.here : one.icon, size.icon.standard)}</i><span>${escapeHtml(t(one.label))}</span></a>`
    );
  });
  return `<nav class="os-frame__tabs" aria-label="${escapeHtml(t('common:ui.nav.main'))}">${tabs.join('')}</nav>`;
}
