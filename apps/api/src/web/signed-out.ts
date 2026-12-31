import { FIRST_VIEW, SIGNED_OUT_KEY } from '@citizenrun/shared';

/**
 * Before a person's own list in the first view of Explore: a browser that logged out while the server could
 * not be reached still has the cookie, so the server writes the page for somebody who is not here any more.
 * The browser knows it, and the stylesheet then draws nothing of the list. Its exact bytes are hashed into
 * the policy's `script-src`.
 */
export const SIGNED_OUT_JS =
  `(function(){try{if(localStorage.getItem('${SIGNED_OUT_KEY}')!==null){` +
  `document.currentScript.parentNode.setAttribute('${FIRST_VIEW.signedOut}','');}}catch(e){}})();`;

export const SIGNED_OUT = `<script>${SIGNED_OUT_JS}</script>`;
