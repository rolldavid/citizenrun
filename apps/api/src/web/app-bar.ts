// The announcement bar over a first view (E-WEB-05), with the words, the drawing and the place of the
// app's own, so nothing changes as the app takes the page over.
import { APP_BAR_CLOSED, APP_BAR_VIEW, FIRST_VIEW, size } from '@citizenrun/shared';
import { EARLY_PRESS } from './early-press.ts';
import { escapeHtml } from './escape.ts';
import type { PageContext } from './public-pages/context.ts';
import { serverIcon } from './public-pages/explore-icons.ts';

const DAY_MS = 86_400_000;

/**
 * Takes the bar away before it is painted where this browser closed it within its days, and closes it
 * at a press before the app is there. Only the browser knows of that, so the page is the same for
 * everybody. A value that is not one, or a browser that keeps none, leaves the bar. Its exact bytes are
 * hashed into the policy's `script-src`.
 */
export const APP_BAR_JS =
  `(function(){var b=document.currentScript.parentNode,k='${APP_BAR_CLOSED.key}';` +
  'try{var s=JSON.parse(localStorage.getItem(k));' +
  "if(typeof s==='string'&&/^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d(\\.\\d{3})?Z$/.test(s)&&" +
  `Date.now()-Date.parse(s)<=${String(APP_BAR_CLOSED.days * DAY_MS)}){b.hidden=true;}}catch(x){}` +
  "b.addEventListener('click',function(e){" +
  "if(!e.target.closest('[data-os-close]')){return;}b.hidden=true;" +
  'try{localStorage.setItem(k,JSON.stringify(new Date().toISOString()));}catch(x){}});})();';

/** The bar as the first element of a first view. The script stands before what it may take away. */
export function appBar({ t }: PageContext): string {
  const words = (key: 'nudges:bar.text' | 'nudges:bar.textShort' | 'nudges:bar.button'): string =>
    escapeHtml(t(key));
  return (
    `<div class="os-app-bar" ${APP_BAR_VIEW.box}><script>${APP_BAR_JS}</script>` +
    `<div class="os-app-bar__middle"><p class="os-app-bar__line">${words('nudges:bar.textShort')}</p>` +
    `<p class="os-app-bar__line os-app-bar__line--long">${words('nudges:bar.text')}</p>` +
    `<button type="button" class="os-app-bar__get" ${FIRST_VIEW.control}="${APP_BAR_VIEW.getApp}">${words('nudges:bar.button')}</button></div>` +
    // Closing is done here at once and needs no press of the app's own.
    `<button type="button" class="os-app-bar__close" data-os-close aria-label="${escapeHtml(t('common:ui.close'))}">${serverIcon('close', size.icon.medium)}</button>` +
    `${EARLY_PRESS}</div>`
  );
}
