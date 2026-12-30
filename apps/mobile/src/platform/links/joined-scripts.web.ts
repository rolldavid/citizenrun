type LoadChunks = ((paths: string | string[]) => Promise<void>) & {
  isReady?: (paths: string[]) => boolean;
};

declare global {
  // The loader of the web build's chunks, which `expo` sets as it is read.
  var __loadBundleAsync: LoadChunks | undefined;
}

/** Where the server names the file with the page's own chunks behind one another. */
const JOINED = 'template[data-os-joined]';

/** Fetches a library the page needs soon, without running it. Nothing waits for it. */
function fetchSoon(href: string): void {
  const link = document.createElement('link');
  link.rel = 'preload';
  link.as = 'script';
  link.href = href;
  link.setAttribute('fetchpriority', 'low');
  document.head.append(link);
}

/**
 * Fetches the page's joined file, and until it has come nothing in it is asked for a second time: a
 * request for chunks waits, and then asks for those that are still missing. They are asked for one
 * by one where the file does not come. Called as the app's first file runs, and not left to the page:
 * side by side the two share a slow line, and the page stays empty until the first one is there.
 */
export function loadJoinedScript(): void {
  const load = globalThis.__loadBundleAsync;
  const mark = document.querySelector(JOINED);
  const src = mark?.getAttribute('data-os-joined') ?? null;
  if (load === undefined || src === null) return;
  const script = document.createElement('script');
  const settled = new Promise<void>((resolve) => {
    for (const type of ['load', 'error']) {
      script.addEventListener(
        type,
        () => {
          resolve();
        },
        { once: true },
      );
    }
  });
  script.src = src;
  document.body.append(script);
  const waiting: LoadChunks = async (paths) => {
    await settled;
    await load(paths);
  };
  if (load.isReady !== undefined) waiting.isReady = load.isReady;
  globalThis.__loadBundleAsync = waiting;
  const soon = (mark?.getAttribute('data-os-soon') ?? '').split(' ').filter((href) => href !== '');
  void settled.then(() => {
    if (globalThis.__loadBundleAsync === waiting) globalThis.__loadBundleAsync = load;
    soon.forEach(fetchSoon);
  });
}
