import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { RenderResult } from '@testing-library/react';
import { useContext, useEffect } from 'react';
import type { JSX } from 'react';
import { BackHandler, View } from 'react-native';
import type { SharedValue } from 'react-native-reanimated';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { hapticsFake } from '@/test/platform/haptics';
import { setViewport } from '@/test/render';
import { motion, ReducedMotionOverride } from '@/ui/motion';
import type * as Motion from '@/ui/motion';
import { z } from '@/ui/tokens';

import { HeroContext, HeroOverlayHost, HeroTransitionProvider } from './provider';
import type { HeroRuntime } from './provider';
import { HeroSourceScope, HeroSourceView, useHeroSource } from './source';
import { HeroPage, HeroTarget, useHeroBack } from './target';
import type {
  Frame,
  HeroSourceBinding,
  HeroViewTransitionOutcome,
  HeroViewTransitionRequest,
} from './types';

type HeroTimeline = Motion.HeroTimeline;

type MotionCall =
  | {
      kind: 'flight';
      timeline: HeroTimeline;
      move: 'cardToPage' | 'gridToPost';
      direction: 'forward' | 'reverse';
      onLanded: (finished: boolean) => void;
    }
  | { kind: 'land'; timeline: HeroTimeline; direction: 'forward' | 'reverse' }
  | {
      kind: 'fade';
      value: SharedValue<number>;
      to: 0 | 1;
      duration: 'fade' | 'cardToPage' | 'gridToPost';
      onDone: ((finished: boolean) => void) | undefined;
    }
  | { kind: 'cut'; value: SharedValue<number>; to: 0 | 1 };

// The four flight helpers, replaced by fakes that record each call in order and move nothing: a
// test ends a flight or a fade itself, by calling what the helper was given.
const played = vi.hoisted(() => {
  const state: { calls: MotionCall[] } = { calls: [] };
  return state;
});

vi.mock('@/ui/motion', async (importOriginal) => {
  const actual = await importOriginal<typeof Motion>();
  return {
    ...actual,
    playHeroFlight: (
      timeline: HeroTimeline,
      move: 'cardToPage' | 'gridToPost',
      direction: 'forward' | 'reverse',
      onLanded: (finished: boolean) => void,
    ): void => {
      played.calls.push({ kind: 'flight', timeline, move, direction, onLanded });
    },
    landHeroFlight: (timeline: HeroTimeline, direction: 'forward' | 'reverse'): void => {
      played.calls.push({ kind: 'land', timeline, direction });
    },
    playOpacity: (
      value: SharedValue<number>,
      to: 0 | 1,
      duration: 'fade' | 'cardToPage' | 'gridToPost',
      onDone?: (finished: boolean) => void,
    ): void => {
      played.calls.push({ kind: 'fade', value, to, duration, onDone });
    },
    setOpacityNow: (value: SharedValue<number>, to: 0 | 1): void => {
      played.calls.push({ kind: 'cut', value, to });
    },
  };
});

// The floor switch, settable per case.
const floor = vi.hoisted(() => {
  const state: { on: boolean } = { on: false };
  return state;
});

vi.mock('./floor', () => ({
  get HERO_FLOOR(): boolean {
    return floor.on;
  },
}));

const OFFICE = '/office/fixture-county-treasurer';
/** Where the page drew the card's box and the office page's hero, inside a 390 by 844 window. */
const CARD: Frame = { x: 0, y: 100, width: 390, height: 487.5 };
const HERO: Frame = { x: 0, y: 48, width: 390, height: 231 };

const push = vi.fn<(href: string) => void>();
const release = vi.fn<(href: string) => void>();
const onBack = vi.fn<() => void>();
const onGrant = vi.fn<() => void>();
const runViewTransition =
  vi.fn<(request: HeroViewTransitionRequest) => Promise<HeroViewTransitionOutcome>>();
/** Whether the overlay was in the document at each push. */
const overlayDrawnAtPush: boolean[] = [];

/** What the mounted fixtures hand to the test. */
const handles: {
  binding: HeroSourceBinding | null;
  back: (() => void) | null;
  runtime: HeroRuntime | null;
} = { binding: null, back: null, runtime: null };

function Source(): JSX.Element {
  const binding = useHeroSource({
    kind: 'cardToPage',
    href: OFFICE,
    content: <View testID="fixture.canvas" />,
  });
  useEffect(() => {
    handles.binding = binding;
  });
  return (
    <HeroSourceView binding={binding}>
      <View testID="fixture.card" />
    </HeroSourceView>
  );
}

function Page({ ready, hasHero }: { ready: boolean; hasHero: boolean }): JSX.Element {
  const back = useHeroBack(OFFICE, onBack);
  useEffect(() => {
    handles.back = back;
  });
  return (
    <HeroPage heroKey={OFFICE}>
      {hasHero ? (
        <HeroTarget kind="cardToPage" heroKey={OFFICE} ready={ready} testID="fixture.hero">
          <View testID="fixture.hero-art" />
        </HeroTarget>
      ) : null}
      <View testID="fixture.section" />
    </HeroPage>
  );
}

function Probe(): null {
  const runtime = useContext(HeroContext);
  useEffect(() => {
    handles.runtime = runtime;
  });
  return null;
}

type HarnessProps = {
  pathname?: string;
  /** The office page is mounted, as the router mounts it after a push. */
  page?: boolean;
  pageReady?: boolean;
  pageHasHero?: boolean;
  source?: boolean;
  viewTransitions?: boolean;
  reducedMotion?: boolean;
  /** A second overlay host inside a nested view, as a dialog mounts one. */
  nestedHost?: boolean;
};

function Harness(props: HarnessProps): JSX.Element {
  const {
    pathname = '/',
    page = false,
    pageReady = true,
    pageHasHero = true,
    source = true,
    viewTransitions = false,
    reducedMotion = false,
    nestedHost = false,
  } = props;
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
        <HeroSourceScope testID="fixture.card-hero">{source ? <Source /> : null}</HeroSourceScope>
        <View
          testID="fixture.touchable"
          onStartShouldSetResponder={() => true}
          onResponderGrant={onGrant}
        />
        {page ? <Page ready={pageReady} hasHero={pageHasHero} /> : null}
        {nestedHost ? (
          <View testID="fixture.dialog">
            <HeroOverlayHost />
          </View>
        ) : null}
      </HeroTransitionProvider>
    </ReducedMotionOverride>
  );
}

function find(testID: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${testID}"]`);
}

function byTestId(testID: string): HTMLElement {
  const element = find(testID);
  if (element === null) throw new Error(`no element with the id ${testID}`);
  return element;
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

/**
 * The next frame. A way back asks its source where it stands again there, and flies once the
 * source has said the same frame twice running.
 */
function nextFrame(): void {
  act(() => {
    vi.advanceTimersByTime(17);
  });
  settle();
}

function runtime(): HeroRuntime {
  if (handles.runtime === null) throw new Error('no provider is mounted');
  return handles.runtime;
}

function callsOf<Kind extends MotionCall['kind']>(kind: Kind): (MotionCall & { kind: Kind })[] {
  return played.calls.filter((call): call is MotionCall & { kind: Kind } => call.kind === kind);
}

function last<Item>(items: readonly Item[]): Item {
  const item = items.at(-1);
  if (item === undefined) throw new Error('nothing was recorded');
  return item;
}

function pressCard(): boolean {
  let taken = false;
  act(() => {
    taken = handles.binding?.open() ?? false;
  });
  return taken;
}

function pressBack(): void {
  act(() => {
    handles.back?.();
  });
}

/** The copies of the card's content the overlay draws. */
function overlayCopies(): Element[] {
  return [...byTestId('transition.overlay').querySelectorAll('[data-testid="fixture.canvas"]')];
}

/** The fades of the overlay itself, not of a page. */
function overlayFades(): (MotionCall & { kind: 'fade' })[] {
  return callsOf('fade').filter((fade) => fade.value === runtime().overlayOpacity);
}

function pageFades(): (MotionCall & { kind: 'fade' })[] {
  return callsOf('fade').filter((fade) => fade.value !== runtime().overlayOpacity);
}

/** Presses the card and draws the overlay over it; the page is pushed. */
function toPushed(): void {
  placeAt('fixture.card-hero', CARD);
  pressCard();
  settle();
}

/** The router shows the office page, and its hero reports its frame: the overlay flies. */
function toFlying(view: RenderResult, props: HarnessProps = {}): void {
  toPushed();
  view.rerender(<Harness pathname={OFFICE} page {...props} />);
  placeAt('fixture.hero', HERO);
  settle();
}

/** The flight ends and the overlay fades out over the real hero. */
function toLanded(view: RenderResult, props: HarnessProps = {}): void {
  toFlying(view, props);
  act(() => {
    last(callsOf('flight')).onLanded(true);
  });
  act(() => {
    last(overlayFades()).onDone?.(true);
  });
}

beforeEach(() => {
  setViewport(390, 844);
  vi.useFakeTimers();
  played.calls.length = 0;
  floor.on = false;
  overlayDrawnAtPush.length = 0;
  handles.binding = null;
  handles.back = null;
  handles.runtime = null;
  push.mockReset();
  push.mockImplementation(() => {
    overlayDrawnAtPush.push(find('transition.overlay') !== null);
  });
  release.mockReset();
  onBack.mockReset();
  onGrant.mockReset();
  runViewTransition.mockReset();
  // The web's BackHandler only reports that it does nothing there.
  vi.spyOn(BackHandler, 'addEventListener').mockImplementation(() => ({ remove: () => undefined }));
});

afterEach(() => {
  // Unmounting can start a fade: on the real clock it would outlive the test environment.
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('HeroTransitionProvider', () => {
  it('overlay forward', () => {
    const view = render(<Harness />);
    placeAt('fixture.card-hero', CARD);

    expect(pressCard()).toBe(true);
    // Nothing is pushed until the overlay stands over the card.
    expect(push).not.toHaveBeenCalled();
    expect(find('transition.overlay')).toBeNull();
    settle();
    expect(find('transition.overlay')).not.toBeNull();
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(OFFICE);
    expect(overlayDrawnAtPush).toEqual([true]);
    // Until the hero is known the whole card is the part that may fly: its content is drawn once.
    expect(overlayCopies()).toHaveLength(1);

    view.rerender(<Harness pathname={OFFICE} page />);
    placeAt('fixture.hero', HERO);
    settle();
    const flight = last(callsOf('flight'));
    expect(flight).toMatchObject({ move: 'cardToPage', direction: 'forward' });
    expect(callsOf('flight')).toHaveLength(1);
    // The card is taller than the hero: the top flies and the rest, a second copy, fades in place.
    expect(overlayCopies()).toHaveLength(2);
    // The page's sections fade in over the move, from nothing.
    expect(pageFades()).toHaveLength(1);
    expect(pageFades()[0]).toMatchObject({ to: 1, duration: 'cardToPage' });
    // The real hero is hidden while its copy flies to it.
    expect(byTestId('fixture.hero').style.opacity).toBe('0');

    act(() => {
      flight.onLanded(true);
    });
    expect(byTestId('fixture.hero').style.opacity).toBe('');
    // The overlay fades out above the hero it landed on.
    expect(find('transition.overlay')).not.toBeNull();
    expect(overlayFades()).toHaveLength(1);
    expect(overlayFades()[0]).toMatchObject({ to: 0, duration: 'fade' });

    act(() => {
      last(overlayFades()).onDone?.(true);
    });
    expect(find('transition.overlay')).toBeNull();
    expect(push).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
  });

  it('the overlay is above the navigator and hidden from screen readers', () => {
    render(<Harness />);
    toPushed();
    const overlay = byTestId('transition.overlay');
    const host = overlay.parentElement;
    if (host === null) throw new Error('the overlay has no host');

    expect(window.getComputedStyle(host).zIndex).toBe(String(z.transition));
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(window.getComputedStyle(host).pointerEvents).toBe('none');
    // The host comes after the page it covers.
    expect(
      byTestId('fixture.card').compareDocumentPosition(host) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);

    expect(overlay.getAttribute('aria-hidden')).toBe('true');
    expect(window.getComputedStyle(overlay).pointerEvents).toBe('none');
    for (const part of overlay.querySelectorAll<HTMLElement>('*')) {
      if (part.dataset.testid === 'fixture.canvas') continue;
      expect(window.getComputedStyle(part).pointerEvents).toBe('none');
    }
  });

  it('View Transitions forward', async () => {
    let settleTransition: (outcome: HeroViewTransitionOutcome) => void = () => undefined;
    runViewTransition.mockImplementation(
      () =>
        new Promise((resolve) => {
          settleTransition = resolve;
        }),
    );
    const view = render(<Harness viewTransitions />);
    placeAt('fixture.card-hero', CARD);

    expect(pressCard()).toBe(true);
    expect(runViewTransition).toHaveBeenCalledTimes(1);
    const request = runViewTransition.mock.calls[0]?.[0];
    if (request === undefined) throw new Error('no request was made');
    expect(request.name).toBe('hero');
    expect(request.source).toBe(byTestId('fixture.card-hero'));
    expect(request.timing).toEqual({ moveMs: 280, fadeMs: 120, easing: [0.2, 0, 0, 1] });
    // The navigation is the transition's update.
    expect(push).not.toHaveBeenCalled();

    let arrived: Promise<unknown> = Promise.resolve();
    act(() => {
      arrived = request.update();
    });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(OFFICE);

    view.rerender(<Harness viewTransitions pathname={OFFICE} page />);
    placeAt('fixture.hero', HERO);
    settle();
    // The update resolves with the hero's node once the hero is ready.
    await expect(arrived).resolves.toBe(byTestId('fixture.hero'));

    await act(async () => {
      settleTransition('transitioned');
      await Promise.resolve();
    });
    expect(runtime().getState().records).toMatchObject([
      { mode: 'viewTransition', phase: 'landed', reversible: true },
    ]);
    // The browser draws the move: no overlay, nothing flown, nothing faded, nothing hidden.
    expect(find('transition.overlay')).toBeNull();
    expect(callsOf('flight')).toEqual([]);
    expect(callsOf('fade')).toEqual([]);
    expect(byTestId('fixture.hero').style.opacity).toBe('');
    expect(overlayDrawnAtPush).toEqual([false]);
  });

  it('View Transitions back', async () => {
    runViewTransition.mockImplementation(async (request) => {
      await request.update();
      return 'transitioned';
    });
    const view = render(<Harness viewTransitions />);
    placeAt('fixture.card-hero', CARD);
    pressCard();
    view.rerender(<Harness viewTransitions pathname={OFFICE} page />);
    placeAt('fixture.hero', HERO);
    settle();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(runtime().getState().records).toMatchObject([{ phase: 'landed', reversible: true }]);

    let settleBack: (outcome: HeroViewTransitionOutcome) => void = () => undefined;
    runViewTransition.mockImplementation(
      () =>
        new Promise((resolve) => {
          settleBack = resolve;
        }),
    );
    const hero = byTestId('fixture.hero');
    pressBack();
    expect(runViewTransition).toHaveBeenCalledTimes(2);
    const request = runViewTransition.mock.calls[1]?.[0];
    if (request === undefined) throw new Error('no request was made');
    expect(request.name).toBe('hero');
    expect(request.source).toBe(hero);
    expect(onBack).not.toHaveBeenCalled();

    let returned: Promise<unknown> = Promise.resolve();
    act(() => {
      returned = request.update();
    });
    expect(onBack).toHaveBeenCalledTimes(1);

    // The feed is back: the update resolves with the card to land on.
    view.rerender(<Harness viewTransitions />);
    await expect(returned).resolves.toBe(byTestId('fixture.card-hero'));
    await act(async () => {
      settleBack('transitioned');
      await Promise.resolve();
    });
    expect(runtime().getState().records).toEqual([]);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('a transition the browser refuses still navigates', async () => {
    // The platform call fails before it runs the update.
    runViewTransition.mockRejectedValue(new Error('refused'));
    render(<Harness viewTransitions />);
    placeAt('fixture.card-hero', CARD);
    await act(async () => {
      handles.binding?.open();
      await Promise.resolve();
    });
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(OFFICE);
    expect(runtime().getState().records).toMatchObject([{ phase: 'landed', reversible: false }]);
  });

  it('reduced motion is a crossfade', () => {
    const view = render(<Harness reducedMotion viewTransitions />);
    placeAt('fixture.card-hero', CARD);

    expect(pressCard()).toBe(true);
    // The page is pushed at once: no overlay, and the browser is not asked for a transition.
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith(OFFICE);
    settle();
    expect(find('transition.overlay')).toBeNull();
    expect(runViewTransition).not.toHaveBeenCalled();

    view.rerender(<Harness reducedMotion viewTransitions pathname={OFFICE} page />);
    placeAt('fixture.hero', HERO);
    settle();
    // The page fades in over the short fade, from nothing.
    expect(callsOf('fade')).toHaveLength(1);
    const fade = last(callsOf('fade'));
    expect(fade).toMatchObject({ to: 1, duration: 'fade' });
    expect(fade.value.get()).toBe(0);
    expect(callsOf('flight')).toEqual([]);
    expect(byTestId('fixture.hero').style.opacity).toBe('');
    expect(find('transition.overlay')).toBeNull();
  });

  it('the floor is a crossfade', () => {
    floor.on = true;
    const view = render(<Harness />);
    placeAt('fixture.card-hero', CARD);

    expect(pressCard()).toBe(true);
    expect(push).toHaveBeenCalledTimes(1);
    settle();
    expect(find('transition.overlay')).toBeNull();

    view.rerender(<Harness pathname={OFFICE} page />);
    placeAt('fixture.hero', HERO);
    settle();
    expect(callsOf('fade')).toHaveLength(1);
    expect(last(callsOf('fade'))).toMatchObject({ to: 1, duration: 'fade' });
    expect(callsOf('flight')).toEqual([]);
    expect(overlayDrawnAtPush).toEqual([false]);
  });

  it('the floor leaves View Transitions on', () => {
    floor.on = true;
    runViewTransition.mockImplementation(() => new Promise(() => undefined));
    render(<Harness viewTransitions />);
    placeAt('fixture.card-hero', CARD);
    pressCard();
    expect(runViewTransition).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
  });

  it('no haptic', () => {
    const view = render(<Harness />);
    toLanded(view);
    pressBack();
    settle();
    view.rerender(<Harness />);
    settle();
    nextFrame();
    act(() => {
      last(callsOf('flight')).onLanded(true);
    });
    act(() => {
      last(overlayFades()).onDone?.(true);
    });
    // A whole way forward and a whole way back were played.
    expect(callsOf('flight').map((flight) => flight.direction)).toEqual(['forward', 'reverse']);
    expect(runtime().getState().records).toEqual([]);
    expect(hapticsFake.calls).toEqual([]);
  });

  it('without a provider nothing changes', () => {
    render(
      <View testID="fixture.root">
        <HeroSourceScope testID="fixture.card-hero">
          <Source />
        </HeroSourceScope>
        <Page ready hasHero />
      </View>,
    );
    // The source draws its children with no wrapper, and leaves the navigation to its caller.
    expect(handles.binding?.enabled).toBe(false);
    expect(find('fixture.card-hero')).toBeNull();
    expect(byTestId('fixture.card').parentElement).toBe(byTestId('fixture.root'));
    expect(handles.binding?.open()).toBe(false);

    // The target and the page are plain views at full opacity.
    const hero = byTestId('fixture.hero');
    expect(hero.style.opacity).toBe('');
    expect(hero.parentElement?.style.opacity).toBe('');
    expect(byTestId('fixture.hero-art').parentElement).toBe(hero);
    // The page's back is the caller's own.
    expect(handles.back).toBe(onBack);
    expect(played.calls).toEqual([]);
  });

  it('back reverses onto a visible source', () => {
    const view = render(<Harness />);
    toLanded(view);
    expect(byTestId('fixture.hero').style.opacity).toBe('');

    pressBack();
    expect(onBack).not.toHaveBeenCalled();
    settle();
    // The overlay sits on the hero, which is hidden under it, and the page goes back.
    expect(find('transition.overlay')).not.toBeNull();
    expect(byTestId('fixture.hero').style.opacity).toBe('0');
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(callsOf('flight')).toHaveLength(1);
    // A reverse overlay starts on its target: progress 1, the rest unseen.
    const { timeline, overlayOpacity } = runtime();
    expect(played.calls.slice(-3)).toEqual([
      { kind: 'cut', value: overlayOpacity, to: 1 },
      { kind: 'cut', value: timeline.progress, to: 1 },
      { kind: 'cut', value: timeline.rest, to: 0 },
    ]);

    // The router is back on the feed. The card says where it stands, and a frame later says the
    // same: the overlay flies back to it.
    view.rerender(<Harness />);
    placeAt('fixture.card-hero', CARD);
    settle();
    expect(callsOf('flight')).toHaveLength(1);
    nextFrame();
    const flight = last(callsOf('flight'));
    expect(flight).toMatchObject({ move: 'cardToPage', direction: 'reverse' });
    expect(flight.timeline).toBe(timeline);
    // The card is hidden while its copy flies back to it.
    expect(byTestId('fixture.card-hero').style.opacity).toBe('0');

    act(() => {
      flight.onLanded(true);
    });
    expect(byTestId('fixture.card-hero').style.opacity).toBe('');
    expect(last(overlayFades())).toMatchObject({ to: 0, duration: 'fade' });
    act(() => {
      last(overlayFades()).onDone?.(true);
    });
    expect(find('transition.overlay')).toBeNull();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    // The page never faded out: the overlay took it back.
    expect(pageFades().filter((fade) => fade.to === 0)).toEqual([]);
  });

  it('back waits a frame for a list that is still putting itself back', () => {
    const view = render(<Harness />);
    toLanded(view);
    pressBack();
    settle();
    expect(onBack).toHaveBeenCalledTimes(1);

    // The router is back on the feed, and the list has not scrolled back to where it was yet: the
    // card stands far below the window. Nothing is given up on it.
    view.rerender(<Harness />);
    placeAt('fixture.card-hero', { ...CARD, y: 6200 });
    settle();
    expect(callsOf('flight')).toHaveLength(1);
    expect(overlayFades()).toHaveLength(1);
    expect(runtime().getState().records).toMatchObject([{ phase: 'returning' }]);
    expect(runtime().getState().overlay).toMatchObject({ direction: 'reverse', phase: 'waiting' });

    // A frame later the list is where it was, and the frame after that it still is: the overlay
    // flies back to the card there.
    placeAt('fixture.card-hero', CARD);
    act(() => {
      vi.advanceTimersByTime(17);
    });
    settle();
    expect(callsOf('flight')).toHaveLength(1);
    nextFrame();
    const flight = last(callsOf('flight'));
    expect(flight).toMatchObject({ move: 'cardToPage', direction: 'reverse' });
    expect(runtime().getState().overlay).toMatchObject({ box: CARD, phase: 'flying' });
    expect(byTestId('fixture.card-hero').style.opacity).toBe('0');
    act(() => {
      flight.onLanded(true);
    });
    expect(byTestId('fixture.card-hero').style.opacity).toBe('');
    expect(runtime().getState().records).toEqual([]);
  });

  it('back waits for a source in the window to stand still', () => {
    const view = render(<Harness />);
    toLanded(view);
    pressBack();
    settle();
    expect(onBack).toHaveBeenCalledTimes(1);

    // The router is back on the feed. The list is shown again at its top and has not scrolled back
    // to where it was: the card is in the window, lower than it will stand. Nothing flies there.
    view.rerender(<Harness />);
    placeAt('fixture.card-hero', { ...CARD, y: CARD.y + 240 });
    settle();
    expect(callsOf('flight')).toHaveLength(1);
    expect(runtime().getState().records).toMatchObject([{ phase: 'returning' }]);
    expect(runtime().getState().overlay).toMatchObject({ direction: 'reverse', phase: 'waiting' });

    // A frame later the list is on its way back, and the card with it.
    placeAt('fixture.card-hero', { ...CARD, y: CARD.y + 37 });
    act(() => {
      vi.advanceTimersByTime(17);
    });
    expect(callsOf('flight')).toHaveLength(1);
    // Then the list is where it was. The card says so twice running: the overlay flies to it there.
    placeAt('fixture.card-hero', CARD);
    act(() => {
      vi.advanceTimersByTime(17);
    });
    expect(callsOf('flight')).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(17);
    });
    settle();
    const flight = last(callsOf('flight'));
    expect(flight).toMatchObject({ move: 'cardToPage', direction: 'reverse' });
    expect(runtime().getState().overlay).toMatchObject({ box: CARD, phase: 'flying' });
    expect(byTestId('fixture.card-hero').style.opacity).toBe('0');
    act(() => {
      flight.onLanded(true);
    });
    expect(byTestId('fixture.card-hero').style.opacity).toBe('');
    expect(runtime().getState().records).toEqual([]);
  });

  it('back gives up on a source that never stands still, when the wait ends', () => {
    const view = render(<Harness />);
    toLanded(view);
    pressBack();
    settle();
    view.rerender(<Harness />);
    // Asked frame after frame, the card is in the window and never twice in one place.
    let y = CARD.y;
    byTestId('fixture.card-hero').getBoundingClientRect = () => {
      y += 1;
      return new DOMRect(CARD.x, y, CARD.width, CARD.height);
    };
    settle();
    act(() => {
      vi.advanceTimersByTime(motion.duration.cardToPage - 20);
    });
    expect(runtime().getState().records).toMatchObject([{ phase: 'returning' }]);
    expect(callsOf('flight')).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(40);
    });
    // The wait ended: the overlay fades where it is, nothing flies, and nothing is asked again.
    expect(runtime().getState().records).toEqual([]);
    expect(overlayFades()).toHaveLength(2);
    expect(callsOf('flight')).toHaveLength(1);
    const asked = y;
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(y).toBe(asked);
    expect(byTestId('fixture.card-hero').style.opacity).toBe('');
  });

  it('back gives up on a source that stays out of the window, when the wait ends', () => {
    const view = render(<Harness />);
    toLanded(view);
    pressBack();
    settle();
    view.rerender(<Harness />);
    placeAt('fixture.card-hero', { ...CARD, y: 6200 });
    settle();
    // Asked again frame after frame, the card is never in the window.
    act(() => {
      vi.advanceTimersByTime(motion.duration.cardToPage - 20);
    });
    expect(runtime().getState().records).toMatchObject([{ phase: 'returning' }]);
    expect(overlayFades()).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(40);
    });
    // The wait ended: the overlay fades where it is, nothing flies, and nothing is asked again.
    expect(runtime().getState().records).toEqual([]);
    expect(overlayFades()).toHaveLength(2);
    expect(callsOf('flight')).toHaveLength(1);
    placeAt('fixture.card-hero', CARD);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(callsOf('flight')).toHaveLength(1);
    expect(byTestId('fixture.card-hero').style.opacity).toBe('');
  });

  it('back fades when the source is gone', () => {
    const view = render(<Harness />);
    toLanded(view);
    // The list let the card go while the page was open.
    view.rerender(<Harness pathname={OFFICE} page source={false} />);

    pressBack();
    settle();
    const fade = last(pageFades());
    expect(fade).toMatchObject({ to: 0, duration: 'fade' });
    // The page goes back when its fade has ended.
    expect(onBack).not.toHaveBeenCalled();
    act(() => {
      fade.onDone?.(true);
    });
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(find('transition.overlay')).toBeNull();
    expect(callsOf('flight')).toHaveLength(1);
    expect(runtime().getState().records).toEqual([]);
  });

  it('Android back', () => {
    const removed = vi.fn();
    const listen = vi
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation(() => ({ remove: removed }));
    const view = render(<Harness />);
    toFlying(view);
    // The page is up, and its transition has not landed: the system's back is left alone.
    expect(listen).not.toHaveBeenCalled();

    act(() => {
      last(callsOf('flight')).onLanded(true);
    });
    expect(listen).toHaveBeenCalledTimes(1);
    expect(listen.mock.calls[0]?.[0]).toBe('hardwareBackPress');
    expect(removed).not.toHaveBeenCalled();

    const onHardwareBack = listen.mock.calls[0]?.[1];
    let handled: boolean | undefined = false;
    act(() => {
      handled = onHardwareBack?.({ type: 'hardwareBackPress', timeStamp: 0 });
    });
    // The press is taken and runs the page's wrapped back: the way back begins.
    expect(handled).toBe(true);
    expect(runtime().getState().records).toMatchObject([{ phase: 'returning' }]);
    settle();
    expect(onBack).toHaveBeenCalledTimes(1);
    // On its way back the page listens no longer.
    expect(removed).toHaveBeenCalledTimes(1);
    expect(listen).toHaveBeenCalledTimes(1);
  });

  it('a touch lands the flight', () => {
    const view = render(<Harness />);
    toFlying(view);
    expect(callsOf('land')).toEqual([]);

    act(() => {
      fireEvent.mouseDown(byTestId('fixture.touchable'), { button: 0 });
    });
    const { timeline } = runtime();
    expect(callsOf('land')).toEqual([{ kind: 'land', timeline, direction: 'forward' }]);
    // The capture answered false: the view under the finger took the touch.
    expect(onGrant).toHaveBeenCalledTimes(1);
    expect(runtime().onCaptureTouch()).toBe(false);
    // Landed at once: the hero is shown and the overlay fades.
    expect(byTestId('fixture.hero').style.opacity).toBe('');
    expect(overlayFades()).toHaveLength(1);

    // The flight that was cut short reports later that it did not finish: nothing more happens.
    const before = runtime().getState();
    act(() => {
      last(callsOf('flight')).onLanded(false);
    });
    expect(runtime().getState()).toBe(before);
    act(() => {
      fireEvent.mouseUp(byTestId('fixture.touchable'), { button: 0 });
    });

    // A touch with nothing in flight lands nothing.
    act(() => {
      fireEvent.mouseDown(byTestId('fixture.touchable'), { button: 0 });
    });
    expect(callsOf('land')).toHaveLength(1);
  });

  it('the overlay draws in the top host', () => {
    const view = render(<Harness nestedHost />);
    toPushed();
    const dialog = byTestId('fixture.dialog');
    expect(dialog.contains(byTestId('transition.overlay'))).toBe(true);
    expect(document.querySelectorAll('[data-testid="transition.overlay"]')).toHaveLength(1);

    // The dialog closes: the overlay is drawn by the provider's own host.
    view.rerender(<Harness />);
    expect(find('fixture.dialog')).toBeNull();
    const overlay = byTestId('transition.overlay');
    expect(document.querySelectorAll('[data-testid="transition.overlay"]')).toHaveLength(1);
    expect(window.getComputedStyle(overlay.parentElement ?? overlay).zIndex).toBe(
      String(z.transition),
    );
    // The page was pushed once, whichever host drew the overlay.
    expect(push).toHaveBeenCalledTimes(1);
  });

  it('back with no record calls onBack once', () => {
    render(<Harness pathname={OFFICE} page />);
    const before = runtime().getState();
    pressBack();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(runtime().getState()).toBe(before);
    expect(played.calls).toEqual([]);
  });

  it('a new overlay starts from a clean timeline', () => {
    const view = render(<Harness />);
    toLanded(view);
    pressBack();
    settle();
    view.rerender(<Harness />);
    placeAt('fixture.card-hero', CARD);
    settle();
    nextFrame();
    act(() => {
      last(callsOf('flight')).onLanded(true);
    });
    expect(last(callsOf('flight')).direction).toBe('reverse');

    // The reverse flight left progress at 0 and the overlay about to fade. The next press starts over.
    const reverseEnd = played.calls.length;
    pressCard();
    settle();
    const { timeline, overlayOpacity } = runtime();
    expect(played.calls.slice(reverseEnd)).toEqual([
      { kind: 'cut', value: overlayOpacity, to: 1 },
      { kind: 'cut', value: timeline.progress, to: 0 },
      { kind: 'cut', value: timeline.rest, to: 1 },
    ]);
    expect(push).toHaveBeenCalledTimes(2);

    view.rerender(<Harness pathname={OFFICE} page />);
    placeAt('fixture.hero', HERO);
    settle();
    // The flight runs only after the three values were set.
    const flight = played.calls.findIndex(
      (call, index) => index >= reverseEnd && call.kind === 'flight',
    );
    expect(flight).toBeGreaterThanOrEqual(reverseEnd + 3);
    expect(played.calls[flight]).toMatchObject({ direction: 'forward', timeline });
  });

  it('no hero within the wait shows the page and releases the route', () => {
    const view = render(<Harness />);
    toPushed();
    view.rerender(<Harness pathname={OFFICE} page pageHasHero={false} />);
    settle();
    expect(release).not.toHaveBeenCalled();
    expect(callsOf('flight')).toEqual([]);

    // The wait is the length of the move, counted from the path's arrival.
    act(() => {
      vi.advanceTimersByTime(278);
    });
    expect(release).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(OFFICE);
    // The overlay fades where it stands and the page is shown at once.
    expect(last(overlayFades())).toMatchObject({ to: 0, duration: 'fade' });
    const shown = last(callsOf('cut'));
    expect(shown.to).toBe(1);
    expect(shown.value).not.toBe(runtime().overlayOpacity);
    expect(shown.value).not.toBe(runtime().timeline.progress);
    expect(shown.value).not.toBe(runtime().timeline.rest);
    expect(runtime().getState().records).toEqual([]);
    expect(callsOf('flight')).toEqual([]);
  });

  it('a redirect shows no flight and releases the route', () => {
    const view = render(<Harness />);
    toPushed();
    // A guard sent the navigation to another screen.
    view.rerender(<Harness pathname="/welcome" />);
    expect(release).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledWith(OFFICE);
    expect(last(overlayFades())).toMatchObject({ to: 0, duration: 'fade' });
    expect(runtime().getState().records).toEqual([]);
  });

  it('a wait ends with the provider', () => {
    const view = render(<Harness />);
    toPushed();
    view.rerender(<Harness pathname={OFFICE} page pageHasHero={false} />);
    view.unmount();
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(release).not.toHaveBeenCalled();
  });

  it('a hero that is not ready holds the overlay until it is', () => {
    const view = render(<Harness />);
    toFlying(view, { pageReady: false });
    act(() => {
      last(callsOf('flight')).onLanded(true);
    });
    // The copy stays over a hero that has nothing to show yet.
    expect(byTestId('fixture.hero').style.opacity).toBe('0');
    expect(overlayFades()).toEqual([]);
    expect(find('transition.overlay')).not.toBeNull();

    view.rerender(<Harness pathname={OFFICE} page />);
    settle();
    expect(byTestId('fixture.hero').style.opacity).toBe('');
    expect(overlayFades()).toHaveLength(1);
  });
});
