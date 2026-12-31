import { GOOGLE_RETURN } from '@citizenrun/shared';

/**
 * The first thing the page Google sends a browser back to does: it takes the answer out of the address
 * and holds it for the app, so nothing that runs after it, and nothing that notes an address, sees it
 * there. The exact bytes are hashed into the policy's `script-src`.
 */
export const GOOGLE_RETURN_JS =
  '(function(){var h=location.hash;' +
  "history.replaceState(null,'',location.pathname);" +
  `if(h.length>1){window.${GOOGLE_RETURN.held}=h;}})();`;

/** The shell with the script in front of everything else in its head. */
export function withGoogleReturn(html: string): string {
  return html.replace(/<head[^>]*>/i, (head) => `${head}<script>${GOOGLE_RETURN_JS}</script>`);
}
