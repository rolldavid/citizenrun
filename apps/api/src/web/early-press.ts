import { FIRST_VIEW } from '@citizenrun/shared';

const { control, group, pressed, entered, focus } = FIRST_VIEW;

/**
 * What the first view of a page does with a press before the app is there: it marks the control, which
 * the stylesheet shows at once, and the app presses its own as it takes over. Enter in a field is
 * marked in the same way. A field written before the script that asks for the focus gets it. It reads no text and keeps nothing but the order. Its exact bytes are hashed
 * into the policy's `script-src`.
 */
export const EARLY_PRESS_JS =
  '(function(){var v=document.currentScript.parentNode,n=0;' +
  'var note=function(c,mark){' +
  `var g=c.getAttribute('${group}');` +
  `if(g){v.querySelectorAll('[${group}="'+g+'"]').forEach(function(o){o.removeAttribute('${pressed}');o.removeAttribute('${entered}');o.removeAttribute('aria-busy');});}` +
  "c.setAttribute(mark,String(n+=1));if(c.tagName==='BUTTON'){c.setAttribute('aria-busy','true');}};" +
  `v.addEventListener('click',function(e){var c=e.target.closest('button[${control}]');if(c){note(c,'${pressed}');}});` +
  `v.addEventListener('keydown',function(e){if(e.key==='Enter'&&!e.isComposing&&e.target.matches('input[${control}]')){note(e.target,'${entered}');}});` +
  `v.addEventListener('input',function(e){e.target.removeAttribute('${entered}');});` +
  `var f=v.querySelector('[${focus}]');if(f&&matchMedia(f.getAttribute('${focus}')).matches){f.focus({preventScroll:true});}})();`;

/** The script as the first element of a first view. */
export const EARLY_PRESS = `<script>${EARLY_PRESS_JS}</script>`;
