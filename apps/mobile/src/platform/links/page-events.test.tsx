import { BackHandler } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type * as NativeIndex from './index.native';
import type * as WebIndex from './index.web';
import type { PageKeyEvent } from './types';

const { links: web } = await vi.importActual<typeof WebIndex>('./index.web');
const { links: phone } = await vi.importActual<typeof NativeIndex>('./index.native');

function press(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function field(tag: 'input' | 'textarea'): HTMLElement {
  const element = document.createElement(tag);
  document.body.append(element);
  return element;
}

function stubFonts(fonts: unknown): void {
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
}

afterEach(() => {
  Reflect.deleteProperty(document, 'fonts');
  document.body.replaceChildren();
});

describe('page events', () => {
  it('key presses', () => {
    const events: PageKeyEvent[] = [];
    const unsubscribe = web.subscribeKeyDown((event) => {
      events.push(event);
    });

    press(document.body, { key: 'j', altKey: true, ctrlKey: false, metaKey: true });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      key: 'j',
      altKey: true,
      ctrlKey: false,
      metaKey: true,
      inTextField: false,
    });

    press(field('input'), { key: 'j' });
    press(field('textarea'), { key: 'k', ctrlKey: true });
    expect(events[1]).toMatchObject({ key: 'j', inTextField: true });
    expect(events[2]).toMatchObject({ key: 'k', ctrlKey: true, inTextField: true });

    press(document.body, { key: 'j', isComposing: true });
    expect(events).toHaveLength(3);

    const unsubscribeNext = web.subscribeKeyDown((event) => {
      event.preventDefault();
    });
    const prevented = press(document.body, { key: '/' });
    expect(prevented.defaultPrevented).toBe(true);
    unsubscribeNext();

    unsubscribe();
    unsubscribe();
    const after = press(document.body, { key: 'j' });
    expect(events).toHaveLength(4);
    expect(after.defaultPrevented).toBe(false);

    const phoneListener = vi.fn();
    const phoneUnsubscribe = phone.subscribeKeyDown(phoneListener);
    press(document.body, { key: 'j' });
    press(field('input'), { key: 'j' });
    phoneUnsubscribe();
    phoneUnsubscribe();
    expect(phoneListener).not.toHaveBeenCalled();
  });

  it('fonts ready', async () => {
    const load = vi.fn((_font: string) => Promise.resolve([{}]));
    stubFonts({ load });
    const faces = [
      { family: 'Fixture Sans', weight: 400 },
      { family: 'Fixture Sans', weight: 500 },
      { family: 'Fixture Serif', weight: 400 },
      { family: 'Fixture Serif', weight: 700 },
    ];
    expect(await web.fontsReady(faces)).toBe(true);
    expect(load).toHaveBeenCalledTimes(4);
    expect(load).toHaveBeenCalledWith('500 16px "Fixture Sans"');

    load.mockImplementation((font) => Promise.resolve(font.includes('700') ? [] : [{}]));
    expect(await web.fontsReady(faces)).toBe(false);

    load.mockImplementation((font) =>
      font.includes('700') ? Promise.reject(new Error('fixture')) : Promise.resolve([{}]),
    );
    expect(await web.fontsReady(faces)).toBe(false);

    stubFonts(undefined);
    expect(await web.fontsReady(faces)).toBe(false);

    Object.defineProperty(document, 'fonts', {
      configurable: true,
      get() {
        throw new Error('fixture: the phone file never reads the page');
      },
    });
    expect(await phone.fontsReady(faces)).toBe(true);
  });

  it('history steps', () => {
    // The router's own listener, added first, as it is in the app.
    const router = vi.fn<(event: Event) => void>();
    window.addEventListener('popstate', router);
    const step = (init: PopStateEventInit = {}): PopStateEvent => {
      const event = new PopStateEvent('popstate', init);
      window.dispatchEvent(event);
      return event;
    };
    try {
      // Nobody listens: the router hears every step.
      step();
      expect(router).toHaveBeenCalledTimes(1);

      const seen: string[] = [];
      let hold = false;
      let proceed: () => void = () => undefined;
      const unsubscribe = web.subscribeHistoryStep((offered) => {
        seen.push(offered.pathname);
        proceed = offered.proceed;
        return hold;
      });
      // A step that is not held goes on to the router as it came.
      step();
      expect(seen).toEqual([window.location.pathname]);
      expect(router).toHaveBeenCalledTimes(2);

      // A held step reaches the router only when the listener lets it, once, with its state, and
      // the listener is not asked about its own hand-on.
      hold = true;
      step({ state: { id: 'entry' } });
      expect(seen).toHaveLength(2);
      expect(router).toHaveBeenCalledTimes(2);
      proceed();
      expect(router).toHaveBeenCalledTimes(3);
      const handedOn = router.mock.calls[2]?.[0];
      expect(handedOn).toBeInstanceOf(PopStateEvent);
      expect((handedOn as PopStateEvent).state).toEqual({ id: 'entry' });
      expect(seen).toHaveLength(2);
      proceed();
      expect(router).toHaveBeenCalledTimes(3);

      // A step the browser drew itself is not offered.
      const drawn = new PopStateEvent('popstate');
      Object.defineProperty(drawn, 'hasUAVisualTransition', { value: true });
      window.dispatchEvent(drawn);
      expect(seen).toHaveLength(2);
      expect(router).toHaveBeenCalledTimes(4);

      // Once the listener has gone, the router hears every step again.
      unsubscribe();
      unsubscribe();
      hold = true;
      step();
      expect(seen).toHaveLength(2);
      expect(router).toHaveBeenCalledTimes(5);

      const phoneListener = vi.fn<() => boolean>(() => true);
      const phoneUnsubscribe = phone.subscribeHistoryStep(phoneListener);
      step();
      expect(phoneListener).not.toHaveBeenCalled();
      expect(router).toHaveBeenCalledTimes(6);
      phoneUnsubscribe();
    } finally {
      window.removeEventListener('popstate', router);
    }
  });

  it('a held Back is undone in the browser and never reaches the router', () => {
    const router = vi.fn<(event: Event) => void>();
    window.addEventListener('popstate', router);
    const go = vi.spyOn(window.history, 'go').mockImplementation(() => undefined);
    const at = { index: 3 };
    vi.stubGlobal('navigation', { currentEntry: at });
    const start = window.location.pathname;
    /** The browser moves to an entry, then says so. */
    const stepTo = (path: string, index: number): void => {
      window.history.replaceState(null, '', path);
      at.index = index;
      window.dispatchEvent(new PopStateEvent('popstate'));
    };
    try {
      window.history.replaceState(null, '', '/create');
      const onBack = vi.fn();
      const release = web.holdBack(onBack);
      stepTo('/', 2);
      expect(onBack).toHaveBeenCalledTimes(1);
      expect(go.mock.calls).toEqual([[1]]);
      // The step the undoing makes is no Back.
      stepTo('/create', 3);
      expect(onBack).toHaveBeenCalledTimes(1);
      // Forward is undone the other way.
      stepTo('/explore', 4);
      expect(go.mock.calls).toEqual([[1], [-1]]);
      stepTo('/create', 3);
      expect(router).not.toHaveBeenCalled();

      // A browser that does not say where it stands: one step back.
      release();
      vi.stubGlobal('navigation', undefined);
      const releaseNext = web.holdBack(onBack);
      stepTo('/', 2);
      expect(go).toHaveBeenLastCalledWith(1);
      stepTo('/create', 3);

      releaseNext();
      releaseNext();
      stepTo('/', 2);
      expect(router).toHaveBeenCalledTimes(1);
      expect(onBack).toHaveBeenCalledTimes(3);
    } finally {
      window.removeEventListener('popstate', router);
      window.history.replaceState(null, '', start);
      go.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it('a kept address stays through what the router writes over the entry', () => {
    const start = window.location.pathname;
    try {
      window.history.replaceState(null, '', '/office/wren-county-clerk?tab=money');
      const release = web.keepAddress();
      window.history.replaceState({ id: 'next' }, '', '/sign-in');
      expect(window.location.pathname + window.location.search).toBe(
        '/office/wren-county-clerk?tab=money',
      );
      expect(window.history.state).toEqual({ id: 'next' });
      release();
      release();
      window.history.replaceState(null, '', '/sign-in');
      expect(window.location.pathname).toBe('/sign-in');

      phone.keepAddress()();
      window.history.replaceState(null, '', '/explore');
      expect(window.location.pathname).toBe('/explore');
    } finally {
      window.history.replaceState(null, '', start);
    }
  });

  it("a phone's back button runs the hold in place of the navigation", () => {
    const remove = vi.fn();
    const listen = vi.spyOn(BackHandler, 'addEventListener').mockReturnValue({ remove });
    const onBack = vi.fn();
    const release = phone.holdBack(onBack);
    expect(listen.mock.calls[0]?.[0]).toBe('hardwareBackPress');
    const event = { type: 'hardwareBackPress', timeStamp: 0 } as const;
    expect(listen.mock.calls[0]?.[1](event)).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
    release();
    expect(remove).toHaveBeenCalledTimes(1);
    listen.mockRestore();
  });
});

describe('work for a quiet page', () => {
  type Idle = (work: () => void) => number;

  function stubIdle(): { run: () => void; cancelled: () => boolean } {
    let waiting: (() => void) | null = null;
    vi.stubGlobal('requestIdleCallback', ((work) => {
      waiting = work;
      return 7;
    }) satisfies Idle);
    vi.stubGlobal('cancelIdleCallback', () => {
      waiting = null;
    });
    return {
      run: () => {
        const work = waiting;
        waiting = null;
        work?.();
      },
      cancelled: () => waiting === null,
    };
  }

  function stubLoading(state: DocumentReadyState): void {
    Object.defineProperty(document, 'readyState', { configurable: true, value: state });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    Reflect.deleteProperty(document, 'readyState');
    Reflect.deleteProperty(navigator, 'connection');
  });

  it.each([
    ['the web', web],
    ['a phone', phone],
  ])('runs when %s is idle, unless it was called off', (_name, links) => {
    const idle = stubIdle();
    const work = vi.fn();
    links.whenQuiet(work);
    expect(work).not.toHaveBeenCalled();
    idle.run();
    expect(work).toHaveBeenCalledOnce();
    links.whenQuiet(work)();
    expect(idle.cancelled()).toBe(true);
  });

  it('waits for the page to load first', () => {
    const idle = stubIdle();
    stubLoading('interactive');
    const work = vi.fn();
    web.whenQuiet(work);
    idle.run();
    expect(work).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('load'));
    idle.run();
    expect(work).toHaveBeenCalledOnce();

    web.whenQuiet(work)();
    window.dispatchEvent(new Event('load'));
    idle.run();
    expect(work).toHaveBeenCalledOnce();
  });

  it('waits a moment in a browser that cannot tell when it is idle', () => {
    vi.useFakeTimers();
    vi.stubGlobal('requestIdleCallback', undefined);
    const work = vi.fn();
    web.whenQuiet(work)();
    vi.runAllTimers();
    expect(work).not.toHaveBeenCalled();
    web.whenQuiet(work);
    expect(work).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(work).toHaveBeenCalledOnce();
  });

  it('does what is much only where the browser says that the connection is fast', () => {
    const idle = stubIdle();
    const work = vi.fn();
    const ranOn = (connection: object | undefined): boolean => {
      Object.defineProperty(navigator, 'connection', { configurable: true, value: connection });
      work.mockClear();
      web.whenQuiet(work, { onlyFast: true });
      idle.run();
      return work.mock.calls.length > 0;
    };
    expect(ranOn(undefined)).toBe(false); // a browser that says nothing
    expect(ranOn({ effectiveType: '4g', downlink: 1.6 })).toBe(false);
    expect(ranOn({ effectiveType: '3g', downlink: 10 })).toBe(false);
    expect(ranOn({ effectiveType: '4g', downlink: 10, saveData: true })).toBe(false);
    expect(ranOn({ effectiveType: '4g', downlink: 10, saveData: false })).toBe(true);
  });

  it('does nothing where the browser saves data', () => {
    const idle = stubIdle();
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { saveData: true },
    });
    const work = vi.fn();
    web.whenQuiet(work)();
    web.whenQuiet(work);
    idle.run();
    expect(work).not.toHaveBeenCalled();
  });
});

describe("the server's view leaves", () => {
  const LIST = 'fixture.list';

  /** The view with a link in it that has the focus, over the app's empty root. */
  function pageHolding(href: string): { root: HTMLElement; hero: HTMLElement } {
    const hero = document.createElement('div');
    hero.id = 'os-hero';
    hero.append(linkTo('/explore'), linkTo(href));
    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(hero, root);
    hero.querySelectorAll('a')[1]?.focus();
    expect(document.activeElement?.getAttribute('href')).toBe(href);
    return { root, hero };
  }

  function linkTo(href: string): HTMLAnchorElement {
    const link = document.createElement('a');
    link.href = href;
    return link;
  }

  function listOf(...hrefs: string[]): HTMLElement {
    const list = document.createElement('div');
    list.dataset['testid'] = LIST;
    list.append(...hrefs.map(linkTo));
    return list;
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('says which part of the hero a person has scrolled to', () => {
    const { hero } = pageHolding('/office/first');
    hero.append(
      ...['explore', 'offices', 'campaigns'].map((name, index) => {
        const part = document.createElement('section');
        part.dataset['part'] = name;
        part.getBoundingClientRect = () =>
          new DOMRect(0, index * 240 - 200 - hero.scrollTop, 300, 240);
        return part;
      }),
    );
    Object.defineProperty(hero, 'clientHeight', { value: 800 });
    expect(web.publicHeroPart()).toBeNull();
    hero.scrollTop = 40;
    expect(web.publicHeroPart()).toBe('offices');
    hero.scrollTop = 180;
    expect(web.publicHeroPart()).toBe('campaigns');
    hero.scrollTop = -600;
    expect(web.publicHeroPart()).toBeNull();
    web.removePublicHero();
    expect(web.publicHeroPart()).toBeNull();
  });

  it('hands the focus to the same tile of the list', () => {
    const { root, hero } = pageHolding('/office/second');
    const list = listOf('/office/first', '/office/second');
    root.append(linkTo('/office/second'), list);
    web.removePublicHero(LIST);
    expect(hero.isConnected).toBe(false);
    expect(document.activeElement).toBe(list.lastElementChild);
  });

  it('waits a moment for a tile the list has not drawn yet', () => {
    vi.useFakeTimers();
    const { root } = pageHolding('/office/second');
    const list = listOf('/office/first');
    root.append(list);
    web.removePublicHero(LIST);
    expect(document.activeElement).toBe(document.body);
    list.append(linkTo('/office/second'));
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(list.lastElementChild);
  });

  it('gives it to the list where the tile is not in it', () => {
    vi.useFakeTimers();
    const { root } = pageHolding('/office/gone');
    const list = listOf('/office/first', '/office/second');
    root.append(linkTo('/explore'), list);
    web.removePublicHero(LIST);
    vi.advanceTimersByTime(2_000);
    expect(document.activeElement).toBe(list.firstElementChild);
  });

  it('gives a link outside the list to its twin in the frame', () => {
    const { root } = pageHolding('/sign-in?next=%2Fexplore');
    const twin = linkTo('/sign-in?next=%2Fexplore');
    root.append(twin, listOf('/office/first'));
    web.removePublicHero(LIST);
    expect(document.activeElement).toBe(twin);
  });

  it('takes the focus from nothing else, and moves none where the view held none', () => {
    vi.useFakeTimers();
    const { root } = pageHolding('/office/gone');
    const search = document.createElement('input');
    root.append(search, listOf('/office/first'));
    web.removePublicHero(LIST);
    search.focus();
    vi.advanceTimersByTime(2_000);
    expect(document.activeElement).toBe(search);

    document.body.replaceChildren();
    pageHolding('/office/first').root.append(listOf('/office/first'));
    document.querySelector<HTMLElement>('#os-hero a:focus')?.blur();
    web.removePublicHero(LIST);
    vi.advanceTimersByTime(2_000);
    expect(document.activeElement).toBe(document.body);
  });
});
