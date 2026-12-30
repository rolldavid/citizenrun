type LoadChunks = ((paths: string | string[]) => Promise<void>) & {
  isReady?: (paths: string[]) => boolean;
};

declare global {
  // The loader of the web build's chunks, which `expo` sets as it is read.
  var __loadBundleAsync: LoadChunks | undefined;
}

/** What the server marks the file with that holds the page's own chunks behind one another. */
const JOINED = 'script[data-os-joined]';

/**
 * Until the page's joined file has come, nothing in it is asked for a second time: a request for
 * chunks waits, and then asks for those that are still missing. They are asked for one by one where
 * the file does not come. Called as the app's first file runs, before the joined one can.
 */
export function waitForJoinedScripts(): void {
  const load = globalThis.__loadBundleAsync;
  const scripts = [...document.querySelectorAll(JOINED)];
  if (load === undefined || scripts.length === 0) return;
  const settled = Promise.all(
    scripts.map(
      (script) =>
        new Promise<void>((resolve) => {
          for (const type of ['load', 'error']) {
            script.addEventListener(
              type,
              () => {
                resolve();
              },
              { once: true },
            );
          }
        }),
    ),
  );
  const waiting: LoadChunks = async (paths) => {
    await settled;
    await load(paths);
  };
  if (load.isReady !== undefined) waiting.isReady = load.isReady;
  globalThis.__loadBundleAsync = waiting;
  void settled.then(() => {
    if (globalThis.__loadBundleAsync === waiting) globalThis.__loadBundleAsync = load;
  });
}
