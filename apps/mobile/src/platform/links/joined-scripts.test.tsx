import { afterEach, describe, expect, it, vi } from 'vitest';

import { loadJoinedScript } from './joined-scripts.web';

const PIECE = '/_expo/static/js/web/a.js';
const FILE = '/_expo/static/js/first/explore-map-1.js';
const LIBRARY = '/_expo/static/js/web/maplibre-gl-1.js';

/** What the server writes into the page. */
function nameJoinedFile(soon?: string): void {
  const mark = document.createElement('template');
  mark.setAttribute('data-os-joined', FILE);
  if (soon !== undefined) mark.setAttribute('data-os-soon', soon);
  document.body.append(mark);
}

const joinedScript = () => document.querySelector<HTMLScriptElement>(`script[src="${FILE}"]`);
const askedSoon = () =>
  [...document.querySelectorAll('link[rel="preload"]')].map((link) => link.getAttribute('href'));

function loader() {
  const load = Object.assign(
    vi.fn(() => Promise.resolve()),
    { isReady: vi.fn(() => true) },
  );
  globalThis.__loadBundleAsync = load;
  return load;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  document.body.replaceChildren();
  document.head.querySelectorAll('link[rel="preload"]').forEach((link) => {
    link.remove();
  });
  globalThis.__loadBundleAsync = undefined;
});

describe('loadJoinedScript', () => {
  it.each(['load', 'error'])('holds the requests for chunks until the file’s %s', async (type) => {
    const load = loader();
    nameJoinedFile();
    loadJoinedScript();
    const script = joinedScript();
    const asked = globalThis.__loadBundleAsync?.([PIECE]);
    await settle();
    expect(load).not.toHaveBeenCalled();
    script?.dispatchEvent(new Event(type));
    await asked;
    expect(load).toHaveBeenCalledExactlyOnceWith([PIECE]);
    expect(globalThis.__loadBundleAsync).toBe(load);
  });

  it.each(['load', 'error'])('asks for the library only after the file’s %s', async (type) => {
    loader();
    nameJoinedFile(LIBRARY);
    loadJoinedScript();
    expect(askedSoon()).toEqual([]);
    joinedScript()?.dispatchEvent(new Event(type));
    await settle();
    expect(askedSoon()).toEqual([LIBRARY]);
  });

  it('still says at once which chunks are there', () => {
    const load = loader();
    nameJoinedFile();
    loadJoinedScript();
    expect(globalThis.__loadBundleAsync?.isReady?.([PIECE])).toBe(true);
    expect(load.isReady).toHaveBeenCalledWith([PIECE]);
  });

  it('leaves a page without a joined file, and one without a loader, alone', () => {
    const load = loader();
    loadJoinedScript();
    expect(globalThis.__loadBundleAsync).toBe(load);
    globalThis.__loadBundleAsync = undefined;
    nameJoinedFile();
    loadJoinedScript();
    expect(globalThis.__loadBundleAsync).toBeUndefined();
    expect(joinedScript()).toBeNull();
  });
});
