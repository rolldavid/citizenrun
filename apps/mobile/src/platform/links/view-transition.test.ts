import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { Links, ViewTransitionRequest } from './types';
import { isTransitionName, viewTransitionCss } from './view-transition';

vi.mock('react-native', () => ({ Platform: { OS: 'ios' }, Linking: {} }));
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('expo-linking', () => ({ getLinkingURL: () => null }));

const TIMING: ViewTransitionRequest['timing'] = {
  moveMs: 280,
  fadeMs: 120,
  easing: [0.2, 0, 0, 1],
};
const ROOT_RULE =
  '::view-transition-old(root),::view-transition-new(root){animation-duration:120ms;animation-timing-function:cubic-bezier(0.2,0,0,1)}';
const HERO_RULE =
  '::view-transition-group(hero){animation-duration:280ms;animation-timing-function:cubic-bezier(0.2,0,0,1);overflow:hidden}';
const NAME = 'view-transition-name';

class FakeElement {
  readonly properties = new Map<string, string>();
  readonly style = {
    setProperty: (name: string, value: string): void => {
      this.properties.set(name, value);
    },
    removeProperty: (name: string): void => {
      this.properties.delete(name);
    },
  };

  private readonly top: number;

  constructor(top = 100) {
    this.top = top;
  }

  getBoundingClientRect(): object {
    const [left, width, height] = [20, 200, 100];
    return { left, top: this.top, right: left + width, bottom: this.top + height, width, height };
  }

  get name(): string | undefined {
    return this.properties.get(NAME);
  }
}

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
    name: 'hero',
    source: new FakeElement(),
    update: () => Promise.resolve(null),
    timing: TIMING,
    ...patch,
  };
}

beforeEach(async () => {
  page = { adoptedStyleSheets: [new FakeSheet()], createElement, startViewTransition: runs };
  createElement.mockClear();
  vi.stubGlobal('document', page);
  vi.stubGlobal('window', { innerWidth: 430, innerHeight: 932 });
  vi.stubGlobal('HTMLElement', FakeElement);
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

  it('the source is named first and the target inside the update', async () => {
    const source = new FakeElement();
    const target = new FakeElement(0);
    const names: Record<string, (string | undefined)[]> = {};
    page.startViewTransition = (callback) => {
      names.atCall = [source.name, target.name];
      const updateCallbackDone = callback().then(() => {
        names.updated = [source.name, target.name];
      });
      return { ready: updateCallbackDone, updateCallbackDone, finished: updateCallbackDone };
    };
    const update = vi.fn(() => {
      names.inUpdate = [source.name, target.name];
      return Promise.resolve(target);
    });
    // unbound, as the root layout passes it
    const { runViewTransition } = web;
    expect(await runViewTransition(request({ source, update }))).toBe('transitioned');
    expect(update).toHaveBeenCalledTimes(1);
    expect(names).toEqual({
      atCall: ['hero', undefined],
      inUpdate: [undefined, undefined],
      updated: [undefined, 'hero'],
    });
    expect([source.name, target.name]).toEqual([undefined, undefined]);
  });

  it('a target off screen is not named', async () => {
    const target = new FakeElement(-2000);
    const setProperty = vi.spyOn(target.style, 'setProperty');
    expect(await web.runViewTransition(request({ update: () => Promise.resolve(target) }))).toBe(
      'transitioned',
    );
    expect(setProperty).not.toHaveBeenCalled();
  });

  it('a source that is off screen or is no element is not named', async () => {
    const below = new FakeElement(932);
    const setProperty = vi.spyOn(below.style, 'setProperty');
    expect(await web.runViewTransition(request({ source: below }))).toBe('transitioned');
    expect(setProperty).not.toHaveBeenCalled();
    expect(await web.runViewTransition(request({ source: { style: {} } }))).toBe('transitioned');
    expect(await web.runViewTransition(request({ source: null }))).toBe('transitioned');
  });

  it('a null name is the page crossfade only', async () => {
    const source = new FakeElement();
    const target = new FakeElement();
    const spies = [source, target].map((element) => vi.spyOn(element.style, 'setProperty'));
    const update = (): Promise<unknown> => Promise.resolve(target);
    expect(await web.runViewTransition(request({ name: null, source, update }))).toBe(
      'transitioned',
    );
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(page.adoptedStyleSheets[1]?.texts).toEqual([ROOT_RULE]);
  });

  it('an invalid name counts as null', async () => {
    for (const name of ['none', 'Hero']) {
      const source = new FakeElement();
      const setProperty = vi.spyOn(source.style, 'setProperty');
      expect(await web.runViewTransition(request({ name, source }))).toBe('transitioned');
      expect(setProperty).not.toHaveBeenCalled();
      expect(page.adoptedStyleSheets[1]?.texts.at(-1)).toBe(ROOT_RULE);
    }
    for (const name of ['auto', '', 'a b', '1a', 'a'.repeat(33)]) {
      expect(isTransitionName(name)).toBe(false);
    }
    expect(isTransitionName('hero')).toBe(true);
  });

  it('the timing is one adopted sheet', async () => {
    const [before] = page.adoptedStyleSheets;
    await web.runViewTransition(request());
    expect(page.adoptedStyleSheets).toHaveLength(2);
    expect(page.adoptedStyleSheets[0]).toBe(before);
    const sheet = page.adoptedStyleSheets[1];
    expect(sheet?.texts).toEqual([viewTransitionCss('hero', TIMING)]);

    await web.runViewTransition(request({ timing: { ...TIMING, fadeMs: 240 } }));
    expect(page.adoptedStyleSheets).toHaveLength(2);
    expect(page.adoptedStyleSheets[1]).toBe(sheet);
    expect(sheet?.texts.at(-1)).toBe(viewTransitionCss('hero', { ...TIMING, fadeMs: 240 }));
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

  it('a failing update answers skipped and clears both names', async () => {
    const source = new FakeElement();
    const target = new FakeElement();
    const update = vi.fn(() => Promise.reject(new Error('fixture')));
    expect(await web.runViewTransition(request({ source, update }))).toBe('skipped');
    expect(update).toHaveBeenCalledTimes(1);
    expect(source.name).toBeUndefined();

    // the transition fails after the target took the name
    page.startViewTransition = (callback) => {
      const updateCallbackDone = callback();
      const finished = updateCallbackDone.then(() => {
        expect(target.name).toBe('hero');
        throw new Error('fixture');
      });
      return { ready: updateCallbackDone, updateCallbackDone, finished };
    };
    expect(
      await web.runViewTransition(request({ source, update: () => Promise.resolve(target) })),
    ).toBe('skipped');
    expect([source.name, target.name]).toEqual([undefined, undefined]);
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
    const source = new FakeElement();
    const update = vi.fn(() => Promise.resolve(null));
    expect(await web.runViewTransition(request({ source, update }))).toBe('skipped');
    expect(update).toHaveBeenCalledTimes(1);
    expect(source.name).toBeUndefined();
  });

  it('the stylesheet text is exact', () => {
    expect(viewTransitionCss('hero', TIMING)).toBe(ROOT_RULE + HERO_RULE);
    expect(viewTransitionCss(null, TIMING)).toBe(ROOT_RULE);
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
