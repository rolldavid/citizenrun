import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { Links, ViewTransitionRequest } from './types';
import { viewTransitionCss } from './view-transition';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Linking: {} }));
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-linking', () => ({ getLinkingURL: () => null }));

const TIMING: ViewTransitionRequest['timing'] = {
  fadeMs: 120,
  easing: [0.2, 0, 0, 1],
};
const ROOT_RULE =
  '::view-transition-old(root),::view-transition-new(root){animation-duration:120ms;animation-timing-function:cubic-bezier(0.2,0,0,1)}';
class FakeSheet {
  readonly texts: string[] = [];

  replaceSync(text: string): void {
    this.texts.push(text);
  }
}

type FakeTransition = {
  ready: Promise<unknown>;
  updateCallbackDone: Promise<unknown>;
  finished: Promise<unknown>;
};
type Start = (callback: () => Promise<void>) => FakeTransition;

type FakeDocument = {
  adoptedStyleSheets: FakeSheet[];
  createElement: () => unknown;
  startViewTransition?: Start;
};

let page: FakeDocument;
let web: Links;
const createElement = vi.fn();

/** A browser that runs the update and finishes with it. */
const runs: Start = (callback) => {
  const updateCallbackDone = callback();
  return { ready: updateCallbackDone, updateCallbackDone, finished: updateCallbackDone };
};

function request(patch: Partial<ViewTransitionRequest> = {}): ViewTransitionRequest {
  return {
    update: () => Promise.resolve(null),
    timing: TIMING,
    ...patch,
  };
}

beforeEach(async () => {
  page = { adoptedStyleSheets: [new FakeSheet()], createElement, startViewTransition: runs };
  createElement.mockClear();
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', {});
  vi.stubGlobal('CSSStyleSheet', FakeSheet);
  vi.resetModules(); // the timing sheet is kept for the life of the page
  web = (await vi.importActual<typeof WebIndex>('./index.web')).links;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('view transitions', () => {
  it('without View Transitions the update runs and the answer is unsupported', async () => {
    delete page.startViewTransition;
    const update = vi.fn(() => Promise.resolve(null));
    expect(await web.runViewTransition(request({ update }))).toBe('unsupported');
    expect(update).toHaveBeenCalledTimes(1);
    expect(page.adoptedStyleSheets).toHaveLength(1);

    const failing = request({ update: () => Promise.reject(new Error('fixture')) });
    expect(await web.runViewTransition(failing)).toBe('unsupported');
  });

  it('support is read at each access', () => {
    expect(web.viewTransitionsSupported).toBe(true);
    delete page.startViewTransition;
    expect(web.viewTransitionsSupported).toBe(false);
  });

  it('the update runs inside the transition', async () => {
    const steps: string[] = [];
    page.startViewTransition = (callback) => {
      steps.push('started');
      return runs(callback);
    };
    const update = vi.fn(() => {
      steps.push('updated');
      return Promise.resolve(null);
    });
    expect(await web.runViewTransition(request({ update }))).toBe('transitioned');
    expect(steps).toEqual(['started', 'updated']);
    expect(page.adoptedStyleSheets[1]?.texts).toEqual([ROOT_RULE]);
  });

  it('the timing is one adopted sheet', async () => {
    const [before] = page.adoptedStyleSheets;
    await web.runViewTransition(request());
    expect(page.adoptedStyleSheets).toHaveLength(2);
    expect(page.adoptedStyleSheets[0]).toBe(before);
    const sheet = page.adoptedStyleSheets[1];
    expect(sheet?.texts).toEqual([viewTransitionCss(TIMING)]);

    await web.runViewTransition(request({ timing: { ...TIMING, fadeMs: 240 } }));
    expect(page.adoptedStyleSheets).toHaveLength(2);
    expect(page.adoptedStyleSheets[1]).toBe(sheet);
    expect(sheet?.texts.at(-1)).toBe(viewTransitionCss({ ...TIMING, fadeMs: 240 }));
  });

  it("without constructed sheets the browser's durations apply", async () => {
    vi.stubGlobal('CSSStyleSheet', undefined);
    expect(await web.runViewTransition(request())).toBe('transitioned');
    expect(page.adoptedStyleSheets).toHaveLength(1);
  });

  it('no style element is written', async () => {
    await web.runViewTransition(request());
    expect(createElement).not.toHaveBeenCalled();
  });

  it('a failing update answers skipped', async () => {
    const update = vi.fn(() => Promise.reject(new Error('fixture')));
    expect(await web.runViewTransition(request({ update }))).toBe('skipped');
    expect(update).toHaveBeenCalledTimes(1);

    // the transition fails after its update
    page.startViewTransition = (callback) => {
      const updateCallbackDone = callback();
      const finished = updateCallbackDone.then(() => {
        throw new Error('fixture');
      });
      return { ready: updateCallbackDone, updateCallbackDone, finished };
    };
    expect(await web.runViewTransition(request())).toBe('skipped');
  });

  it('a transition the browser skips waits for its update and answers skipped', async () => {
    let finishUpdate = (): void => undefined;
    page.startViewTransition = (callback) => {
      const updateCallbackDone = callback();
      const ready = Promise.reject(new Error('fixture: skipped'));
      return { ready, updateCallbackDone, finished: updateCallbackDone };
    };
    const update = vi.fn(
      () =>
        new Promise<null>((resolve) => {
          finishUpdate = () => {
            resolve(null);
          };
        }),
    );
    const answered = vi.fn();
    const outcome = web.runViewTransition(request({ update }));
    void outcome.then(answered);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answered).not.toHaveBeenCalled();
    finishUpdate();
    expect(await outcome).toBe('skipped');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('a transition that cannot start still runs the update', async () => {
    page.startViewTransition = () => {
      throw new Error('fixture');
    };
    const update = vi.fn(() => Promise.resolve(null));
    expect(await web.runViewTransition(request({ update }))).toBe('skipped');
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('the stylesheet text is exact', () => {
    expect(viewTransitionCss(TIMING)).toBe(ROOT_RULE);
  });
});

describe('view transitions on phones', () => {
  it('phones run the update and answer unsupported', async () => {
    const { links: phone } = await vi.importActual<typeof NativeIndex>('./index.native');
    const update = vi.fn(() => Promise.resolve(null));
    expect(await phone.runViewTransition(request({ update }))).toBe('unsupported');
    expect(update).toHaveBeenCalledTimes(1);
    const failing = request({ update: () => Promise.reject(new Error('fixture')) });
    expect(await phone.runViewTransition(failing)).toBe('unsupported');
  });

  it('phones never support View Transitions', async () => {
    const { links: phone } = await vi.importActual<typeof NativeIndex>('./index.native');
    expect(page.startViewTransition).toBeDefined();
    expect(phone.viewTransitionsSupported).toBe(false);
  });
});
