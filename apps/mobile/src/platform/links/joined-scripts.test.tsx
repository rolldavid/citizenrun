import { afterEach, describe, expect, it, vi } from 'vitest';

import { waitForJoinedScripts } from './joined-scripts.web';

const PIECE = '/_expo/static/js/web/a.js';

function joinedScript(): HTMLScriptElement {
  const script = document.createElement('script');
  script.setAttribute('data-os-joined', '');
  document.body.append(script);
  return script;
}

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
  globalThis.__loadBundleAsync = undefined;
});

describe('waitForJoinedScripts', () => {
  it.each(['load', 'error'])('holds the requests for chunks until the file’s %s', async (type) => {
    const load = loader();
    const script = joinedScript();
    waitForJoinedScripts();
    const asked = globalThis.__loadBundleAsync?.([PIECE]);
    await settle();
    expect(load).not.toHaveBeenCalled();
    script.dispatchEvent(new Event(type));
    await asked;
    expect(load).toHaveBeenCalledExactlyOnceWith([PIECE]);
    expect(globalThis.__loadBundleAsync).toBe(load);
  });

  it('still says at once which chunks are there', () => {
    const load = loader();
    joinedScript();
    waitForJoinedScripts();
    expect(globalThis.__loadBundleAsync?.isReady?.([PIECE])).toBe(true);
    expect(load.isReady).toHaveBeenCalledWith([PIECE]);
  });

  it('leaves a page without a joined file, and one without a loader, alone', () => {
    const load = loader();
    waitForJoinedScripts();
    expect(globalThis.__loadBundleAsync).toBe(load);
    globalThis.__loadBundleAsync = undefined;
    joinedScript();
    waitForJoinedScripts();
    expect(globalThis.__loadBundleAsync).toBeUndefined();
  });
});
