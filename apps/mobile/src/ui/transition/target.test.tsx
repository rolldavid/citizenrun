import { act, cleanup, render, renderHook } from '@testing-library/react';
import { useContext, useEffect } from 'react';
import type { JSX, ReactNode } from 'react';
import { BackHandler, View } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { setViewport } from '@/test/render';
import { motion, ReducedMotionOverride } from '@/ui/motion';

import { HeroContext, HeroTransitionProvider } from './provider';
import type { HeroRuntime } from './provider';
import { HeroSourceScope, HeroSourceView, useHeroSource } from './source';
import { HeroPage, HeroTarget, useHeroBack } from './target';
import type { Frame, HeroSourceBinding, HeroViewTransitionOutcome } from './types';

const OFFICE = '/office/fixture-county-treasurer';
const OTHER = '/office/fixture-city-clerk';
const WINDOW = { width: 390, height: 844 };
const CARD: Frame = { x: 0, y: 100, width: 390, height: 487.5 };
const HERO: Frame = { x: 0, y: 48, width: 390, height: 231 };

const push = vi.fn<(href: string) => void>();
const release = vi.fn<(href: string) => void>();

const handles: { binding: HeroSourceBinding | null; runtime: HeroRuntime | null } = {
  binding: null,
  runtime: null,
};

function Source({ href }: { href: string }): JSX.Element {
  const binding = useHeroSource({ kind: 'cardToPage', href, content: <View /> });
  useEffect(() => {
    handles.binding = binding;
  });
  return (
    <HeroSourceView binding={binding}>
      <View testID="fixture.card" />
    </HeroSourceView>
  );
}

function Probe(): null {
  const runtime = useContext(HeroContext);
  useEffect(() => {
    handles.runtime = runtime;
  });
  return null;
}

type ProviderProps = {
  pathname?: string;
  reducedMotion?: boolean;
  viewTransitions?: boolean;
  /** The card on the feed leads here. */
  sourceHref?: string;
  children?: ReactNode;
};

function Provider(props: ProviderProps): JSX.Element {
  const { pathname = '/', reducedMotion = false, viewTransitions = false } = props;
  return (
    <ReducedMotionOverride value={reducedMotion}>
      <HeroTransitionProvider
        push={push}
        release={release}
        pathname={pathname}
        viewTransitionsSupported={viewTransitions}
        runViewTransition={runViewTransition}
      >
        <Probe />
        <HeroSourceScope testID="fixture.card-hero">
          <Source href={props.sourceHref ?? OFFICE} />
        </HeroSourceScope>
        {props.children}
      </HeroTransitionProvider>
    </ReducedMotionOverride>
  );
}

/** A View Transition that never settles: its record waits. */
function runViewTransition(): Promise<HeroViewTransitionOutcome> {
  return new Promise(() => undefined);
}

function Target({ ready, heroKey = OFFICE }: { ready: boolean; heroKey?: string }): JSX.Element {
  return (
    <HeroTarget kind="cardToPage" heroKey={heroKey} ready={ready} testID="fixture.hero">
      <View testID="fixture.hero-art" />
    </HeroTarget>
  );
}

function Page({ heroKey = OFFICE }: { heroKey?: string }): JSX.Element {
  return (
    <HeroPage heroKey={heroKey}>
      <View testID="fixture.section" />
    </HeroPage>
  );
}

function byTestId(testID: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
  if (element === null) throw new Error(`no element with the id ${testID}`);
  return element;
}

function runtime(): HeroRuntime {
  if (handles.runtime === null) throw new Error('no provider is mounted');
  return handles.runtime;
}

/** Says where the page drew an element, for the measurement the transition asks for. */
function placeAt(testID: string, frame: Frame): void {
  byTestId(testID).getBoundingClientRect = () =>
    new DOMRect(frame.x, frame.y, frame.width, frame.height);
}

/** Lets a measurement come back: the page answers it on the next turn. */
function settle(): void {
  act(() => {
    vi.advanceTimersByTime(1);
  });
}

function pressCard(): void {
  placeAt('fixture.card-hero', CARD);
  act(() => {
    handles.binding?.open();
  });
  settle();
}

/** The opacity the page is drawn at: its wrapper is the parent of what it holds. */
function pageOpacity(): string {
  return byTestId('fixture.section').parentElement?.style.opacity ?? 'no page';
}

beforeEach(() => {
  setViewport(WINDOW.width, WINDOW.height);
  vi.useFakeTimers();
  handles.binding = null;
  handles.runtime = null;
  push.mockReset();
  release.mockReset();
  // The web's BackHandler only reports that it does nothing there.
  vi.spyOn(BackHandler, 'addEventListener').mockImplementation(() => ({ remove: () => undefined }));
});

afterEach(() => {
  // Unmounting can start a fade: on the real clock it would outlive the test environment.
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('HeroTarget', () => {
  it('the target registers its measured frame and re-registers when ready changes', () => {
    const view = render(
      <Provider>
        <Target ready={false} />
      </Provider>,
    );
    placeAt('fixture.hero', HERO);
    expect(runtime().getState().targets).toEqual({});
    settle();
    expect(runtime().getState().targets).toEqual({
      [OFFICE]: { kind: 'cardToPage', frame: HERO, ready: false },
    });

    // The hero's data arrived, and the page moved it down meanwhile.
    view.rerender(
      <Provider>
        <Target ready={true} />
      </Provider>,
    );
    const lower = { ...HERO, y: 64 };
    placeAt('fixture.hero', lower);
    settle();
    expect(runtime().getState().targets).toEqual({
      [OFFICE]: { kind: 'cardToPage', frame: lower, ready: true },
    });
    // The target's children are drawn inside the view that is measured, unhidden.
    expect(byTestId('fixture.hero-art').parentElement).toBe(byTestId('fixture.hero'));
    expect(byTestId('fixture.hero').style.opacity).toBe('');
  });

  it('the target registers from its layout effect without a layout event', () => {
    render(
      <Provider>
        <Target ready={true} />
      </Provider>,
    );
    placeAt('fixture.hero', HERO);
    // No layout event is ever sent here: the measurement was asked for when the target mounted.
    settle();
    expect(runtime().getState().targets).toEqual({
      [OFFICE]: { kind: 'cardToPage', frame: HERO, ready: true },
    });
  });

  it('a target that turns ready lands the overlay that was holding on it', () => {
    const view = render(<Provider />);
    pressCard();
    view.rerender(
      <Provider pathname={OFFICE}>
        <Target ready={false} />
      </Provider>,
    );
    placeAt('fixture.hero', HERO);
    settle();
    act(() => {
      runtime().dispatch({ type: 'landed', recordId: 1, finished: true });
    });
    expect(runtime().getState().records).toMatchObject([{ phase: 'holding' }]);
    // Hidden under the overlay that holds on it.
    expect(byTestId('fixture.hero').style.opacity).toBe('0');

    view.rerender(
      <Provider pathname={OFFICE}>
        <Target ready={true} />
      </Provider>,
    );
    settle();
    expect(runtime().getState().records).toMatchObject([{ phase: 'landed', reversible: true }]);
    expect(byTestId('fixture.hero').style.opacity).toBe('');
  });

  it('a target not laid out yet reports no frame, and the overlay waits for one', () => {
    const view = render(<Provider />);
    pressCard();
    view.rerender(
      <Provider pathname={OFFICE}>
        <Target ready={true} />
      </Provider>,
    );
    // Measured before its first layout: no size.
    settle();
    expect(runtime().getState().targets).toEqual({
      [OFFICE]: { kind: 'cardToPage', frame: null, ready: true },
    });
    expect(runtime().getState().records).toMatchObject([{ phase: 'waiting' }]);
    expect(runtime().getState().overlay).toMatchObject({ phase: 'waiting', to: null });

    // Its layout arrives: the overlay flies to the frame it now reports.
    placeAt('fixture.hero', HERO);
    view.rerender(
      <Provider pathname={OFFICE}>
        <Target ready={false} />
      </Provider>,
    );
    settle();
    expect(runtime().getState().records).toMatchObject([{ phase: 'flying' }]);
    expect(runtime().getState().overlay).toMatchObject({ phase: 'flying', to: HERO });
  });

  it('the target unregisters on unmount', () => {
    const view = render(
      <Provider>
        <Target ready={true} />
      </Provider>,
    );
    placeAt('fixture.hero', HERO);
    settle();
    expect(Object.keys(runtime().getState().targets)).toEqual([OFFICE]);

    view.rerender(<Provider />);
    expect(runtime().getState().targets).toEqual({});

    // A measurement that answers after the target has gone registers nothing.
    view.rerender(
      <Provider>
        <Target ready={true} />
      </Provider>,
    );
    placeAt('fixture.hero', HERO);
    view.rerender(<Provider />);
    settle();
    expect(runtime().getState().targets).toEqual({});
  });

  it('a target that takes the place of another in one commit keeps the transition', () => {
    const view = render(<Provider />);
    pressCard();
    // The page arrives with the hero it draws while it loads.
    view.rerender(
      <Provider pathname={OFFICE}>
        <Target key="loading" ready={false} />
      </Provider>,
    );
    placeAt('fixture.hero', HERO);
    settle();
    act(() => {
      runtime().dispatch({ type: 'landed', recordId: 1, finished: true });
    });
    expect(runtime().getState().records).toMatchObject([{ phase: 'holding' }]);

    // The office answers: the loading hero leaves and the real one mounts, as another view.
    const real = { ...HERO, height: 420 };
    view.rerender(
      <Provider pathname={OFFICE}>
        <Target key="ready" ready={true} />
      </Provider>,
    );
    // Nothing was told that the page lost its target, so the transition is neither given up...
    expect(runtime().getState().records).toMatchObject([{ id: 1, phase: 'holding' }]);
    expect(release).not.toHaveBeenCalled();
    placeAt('fixture.hero', real);
    settle();
    // ...and it lands on the hero that took the place, where a back can fly from.
    expect(runtime().getState().targets).toEqual({
      [OFFICE]: { kind: 'cardToPage', frame: real, ready: true },
    });
    expect(runtime().getState().records).toMatchObject([
      { id: 1, phase: 'landed', reversible: true },
    ]);
    expect(byTestId('fixture.hero').style.opacity).toBe('');
    expect(release).not.toHaveBeenCalled();

    // A landed page changes its hero the same way and keeps its record.
    view.rerender(
      <Provider pathname={OFFICE}>
        <Target key="again" ready={true} />
      </Provider>,
    );
    placeAt('fixture.hero', real);
    settle();
    expect(runtime().getState().records).toMatchObject([{ id: 1, phase: 'landed' }]);

    // The page itself leaving is still told, once nothing took the target's place.
    view.rerender(<Provider pathname={OFFICE} />);
    expect(runtime().getState().targets).toEqual({});
    expect(runtime().getState().records).toEqual([]);
  });

  it('with a null key the target is a plain view that registers nothing', () => {
    render(
      <Provider>
        <HeroTarget kind="cardToPage" heroKey={null} ready={true} testID="fixture.hero">
          <View testID="fixture.hero-art" />
        </HeroTarget>
        <HeroPage heroKey={null}>
          <View testID="fixture.section" />
        </HeroPage>
      </Provider>,
    );
    settle();
    expect(runtime().getState().targets).toEqual({});
    expect(byTestId('fixture.hero-art').parentElement).toBe(byTestId('fixture.hero'));
    expect(pageOpacity()).toBe('');
  });
});

describe('HeroPage', () => {
  it('the page starts hidden only for a waiting overlay or crossfade record of its key', () => {
    // No transition at all: a page opened by a row, a link or a reload.
    const plain = render(
      <Provider pathname={OFFICE}>
        <Page />
      </Provider>,
    );
    expect(pageOpacity()).toBe('1');
    plain.unmount();

    // An overlay on its way to this page.
    const overlay = render(<Provider />);
    pressCard();
    expect(runtime().getState().records).toMatchObject([{ mode: 'overlay', phase: 'waiting' }]);
    overlay.rerender(
      <Provider pathname={OFFICE}>
        <Page />
      </Provider>,
    );
    expect(pageOpacity()).toBe('0');
    overlay.unmount();

    // A crossfade on its way to this page.
    const crossfade = render(<Provider reducedMotion />);
    pressCard();
    expect(runtime().getState().records).toMatchObject([{ mode: 'crossfade', phase: 'waiting' }]);
    crossfade.rerender(
      <Provider reducedMotion pathname={OFFICE}>
        <Page />
      </Provider>,
    );
    expect(pageOpacity()).toBe('0');
    // Mounted, the page is asked to fade in and the record has landed.
    expect(runtime().getState().records).toMatchObject([{ phase: 'landed' }]);
    crossfade.unmount();

    // A transition on its way to another page.
    const elsewhere = render(<Provider sourceHref={OTHER} />);
    pressCard();
    expect(runtime().getState().records).toMatchObject([{ heroKey: OTHER, phase: 'waiting' }]);
    elsewhere.rerender(
      <Provider sourceHref={OTHER}>
        <Page />
      </Provider>,
    );
    expect(pageOpacity()).toBe('1');
    elsewhere.unmount();

    // The browser draws a View Transition: the page is there from its first frame.
    const browser = render(<Provider viewTransitions />);
    pressCard();
    expect(runtime().getState().records).toMatchObject([
      { mode: 'viewTransition', phase: 'waiting' },
    ]);
    browser.rerender(
      <Provider viewTransitions pathname={OFFICE}>
        <Page />
      </Provider>,
    );
    expect(pageOpacity()).toBe('1');
    browser.unmount();

    // A page mounted again after its transition has landed.
    const landed = render(<Provider />);
    pressCard();
    landed.rerender(
      <Provider pathname={OFFICE}>
        <Target ready={true} />
      </Provider>,
    );
    placeAt('fixture.hero', HERO);
    settle();
    act(() => {
      runtime().dispatch({ type: 'landed', recordId: 1, finished: true });
    });
    expect(runtime().getState().records).toMatchObject([{ phase: 'landed' }]);
    landed.rerender(
      <Provider pathname={OFFICE}>
        <Target ready={true} />
        <Page />
      </Provider>,
    );
    expect(pageOpacity()).toBe('1');
  });

  /** Opens the page by a crossfade; `blocks` is how many blocks it draws. */
  function openByCrossfade(): { redraw: (blocks: number) => void } {
    const page = (blocks: number): JSX.Element => (
      <Provider reducedMotion pathname={OFFICE}>
        <HeroPage heroKey={OFFICE}>
          <View testID="fixture.section" />
          {Array.from({ length: blocks }, (_, block) => (
            <View key={block} />
          ))}
        </HeroPage>
      </Provider>
    );
    const view = render(<Provider reducedMotion />);
    pressCard();
    view.rerender(page(0));
    return {
      redraw: (blocks) => {
        view.rerender(page(blocks));
      },
    };
  }

  it('a page drawn again while it fades in keeps its opacity', () => {
    const { redraw } = openByCrossfade();
    // Before the first frame of the fade.
    redraw(1);
    expect(pageOpacity()).toBe('0');
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade / 2);
    });
    const halfway = pageOpacity();
    expect(Number(halfway)).toBeGreaterThan(0);
    expect(Number(halfway)).toBeLessThan(1);
    redraw(2);
    expect(pageOpacity()).toBe(halfway);
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
    expect(pageOpacity()).toBe('1');
    redraw(3);
    expect(pageOpacity()).toBe('1');
  });

  it('a page that takes longer to draw than its fade lasts still fades in', () => {
    // No frame comes while the page is drawn: each waits until the page is there.
    const waiting: FrameRequestCallback[] = [];
    const frames = vi.spyOn(globalThis, 'requestAnimationFrame').mockImplementation((frame) => {
      waiting.push(frame);
      return 0;
    });
    openByCrossfade();
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade * 2);
    });
    frames.mockRestore();
    act(() => {
      for (const frame of waiting.splice(0)) frame(performance.now());
    });
    expect(Number(pageOpacity())).toBeLessThan(0.5);
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade / 2);
    });
    expect(Number(pageOpacity())).toBeGreaterThan(0);
    expect(Number(pageOpacity())).toBeLessThan(1);
    act(() => {
      vi.advanceTimersByTime(motion.duration.fade);
    });
    expect(pageOpacity()).toBe('1');
  });
});

describe('useHeroBack', () => {
  it("is null without a back, and the caller's own back without a key", () => {
    const onBack = vi.fn();
    function wrapper({ children }: { children: ReactNode }): JSX.Element {
      return <Provider>{children}</Provider>;
    }
    expect(renderHook(() => useHeroBack(OFFICE, null), { wrapper }).result.current).toBeNull();
    expect(renderHook(() => useHeroBack(null, null), { wrapper }).result.current).toBeNull();
    expect(renderHook(() => useHeroBack(null, onBack), { wrapper }).result.current).toBe(onBack);

    // With a key it is one function for the life of the page, whatever back the page passes.
    const keyed = renderHook(({ back }) => useHeroBack(OFFICE, back), {
      wrapper,
      initialProps: { back: onBack },
    });
    const first = keyed.result.current;
    expect(first).not.toBe(onBack);
    const later = vi.fn();
    keyed.rerender({ back: later });
    expect(keyed.result.current).toBe(first);
    // No transition of the key: the page's latest back runs, once.
    act(() => {
      keyed.result.current?.();
    });
    expect(later).toHaveBeenCalledTimes(1);
    expect(onBack).not.toHaveBeenCalled();
  });
});
