// The start of the app on a page whose hero has an image: after the image is on the screen. Run as
// they arrive, the app's scripts keep the page busy, and the image, though loaded, waits for them.

/** The longest the app waits for the hero's image, from the moment the page is read. */
export const HERO_FIRST_LIMIT_MS = 2_000;
/** How long a decoded image has to be painted, in a browser that does not report its paint. */
const PAINT_ALLOWANCE_MS = 300;

/** A script of the export as the shell loads it, run once the page is read. */
const APP_SCRIPT =
  /<script\b(?=[^>]*\sdefer(?:[\s=>]))[^>]*?\ssrc="(\/_expo\/static\/[^"]+)"[^>]*><\/script>/gi;

/** The page's joined file, which the app's first file waits for by this mark. */
const JOINED = /\sdata-os-joined(?=[\s=>])/i;

/**
 * Adds the held scripts, in their order, once the hero's image is painted: at the browser's own
 * report of that paint, or a moment after the image is decoded. They are added at once when the
 * page has no image, the image fails or nothing is painted because the page is in the background,
 * and after the limit in any case. Its exact bytes are hashed into the policy's `script-src`.
 */
export const HERO_FIRST_JS =
  "(function(){var d=document,links=d.querySelectorAll('link[data-os-app]'),done=false;" +
  "var start=function(){if(done){return;}done=true;for(var i=0;i<links.length;i+=1){var s=d.createElement('script');s.src=links[i].href;s.async=false;if(links[i].hasAttribute('data-os-joined')){s.setAttribute('data-os-joined','');}d.body.appendChild(s);}};" +
  "var img=d.querySelector('#os-hero img');" +
  "if(!img||!img.decode||d.visibilityState==='hidden'){start();return;}" +
  `setTimeout(start,${String(HERO_FIRST_LIMIT_MS)});` +
  "d.addEventListener('visibilitychange',start,{once:true});" +
  "try{new PerformanceObserver(function(list){if(list.getEntries().some(function(e){return e.element===img;})){start();}}).observe({type:'largest-contentful-paint',buffered:true});}catch(e){}" +
  `img.decode().then(function(){setTimeout(start,${String(PAINT_ALLOWANCE_MS)});},start);})();`;

/**
 * The shell for a page whose hero has an image: each of the app's scripts becomes a preload link of
 * the same low priority, so it loads as before and does not run, and HERO_FIRST_JS adds them. A
 * shell with no such script is returned unchanged.
 */
export function holdAppScripts(html: string): string {
  const held = html.replace(
    APP_SCRIPT,
    (element, src: string) =>
      `<link rel="preload" as="script" href="${src}" fetchpriority="low" data-os-app${JOINED.test(element) ? ' data-os-joined' : ''}>`,
  );
  const end = held.lastIndexOf('</body>');
  return held === html || end === -1
    ? html
    : `${held.slice(0, end)}<script>${HERO_FIRST_JS}</script>${held.slice(end)}`;
}
