import { FIRST_VIEW, KEPT_PRESS_KEY } from '@citizenrun/shared';

/**
 * Draws sign-in for a press that waits for an account in this tab, as the app draws it: the room of the
 * row that names it and, where it was Discuss, the words and the way back of that. Only the browser
 * knows of the press, so its view holds both. The press is told apart by its kind alone. A browser
 * without passkeys is not shown the button for one, as in the app; where email is then the only way in,
 * the app opens on its field, so a press on its button is not kept. The exact
 * bytes are hashed into the policy's `script-src`.
 */
export const KEPT_PRESS_JS =
  '(function(){try{' +
  "var v=document.currentScript.parentNode,q=function(n){return v.querySelector('.os-sign-in__'+n);};" +
  "if(!window.PublicKeyCredential){q('way--passkey').hidden=true;" +
  `var w=v.querySelectorAll('.os-sign-in__way');if(w.length<3){w[1].removeAttribute('${FIRST_VIEW.control}');}}` +
  `var s=sessionStorage.getItem('${KEPT_PRESS_KEY}'),k=q('kept');` +
  'if(!s){return;}k.hidden=false;' +
  'if(!/"kind":"discuss_/.test(s)){return;}' +
  `if(/"kind":"discuss_office"/.test(s)){k.className+=' os-sign-in__kept--long';}` +
  "v.className+=' os-sign-in--asked';q('back').hidden=false;" +
  "v.querySelector('h1').textContent=k.getAttribute('data-title');q('body').hidden=false;q('body').textContent=k.getAttribute('data-line');" +
  '}catch(x){}})();';

/** The script, behind all that it changes and before the one that notes the presses. */
export const KEPT_PRESS = `<script>${KEPT_PRESS_JS}</script>`;
