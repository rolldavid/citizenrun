import { FIRST_VIEW, KEPT_PRESS_KEY } from '@citizenrun/shared';

/**
 * Draws sign-in for a press that waits for an account in this tab, as the app draws it: the room of the
 * row that names it and, where it was Discuss, the words and the way back of that. Only the browser
 * knows of the press, so its view holds both. The press is told apart by its kind alone. The exact
 * bytes are hashed into the policy's `script-src`.
 */
export const KEPT_PRESS_JS =
  '(function(){try{' +
  `var v=document.currentScript.parentNode,s=sessionStorage.getItem('${KEPT_PRESS_KEY}'),` +
  "q=function(n){return v.querySelector('.os-sign-in__'+n);},k=q('kept');" +
  'if(!s){return;}k.hidden=false;' +
  'if(!/"kind":"discuss_/.test(s)){return;}' +
  `if(/"kind":"discuss_office"/.test(s)){k.className+=' os-sign-in__kept--long';}` +
  "v.className+=' os-sign-in--asked';q('back').hidden=false;" +
  "v.querySelector('h1').textContent=k.getAttribute('data-title');q('body').hidden=false;q('body').textContent=k.getAttribute('data-line');" +
  `v.querySelector('input').setAttribute('${FIRST_VIEW.focus}',k.getAttribute('data-focus'));` +
  '}catch(x){}})();';

/** The script, behind all that it changes and before the one that gives the field the focus. */
export const KEPT_PRESS = `<script>${KEPT_PRESS_JS}</script>`;
