// The provider of the shared transitions (MO-card-to-page, MO-grid-to-post). It holds the state,
// the views and pages that have registered, and the one overlay's three animated values, and it
// runs every effect the reducer answers with. It knows no card, post or platform: the navigation and
// the web's View Transitions call arrive as props.
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { JSX, ReactElement } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import {
  landHeroFlight,
  motion,
  playHeroFlight,
  playOpacity,
  setOpacityNow,
  useReducedMotion,
} from '@/ui/motion';
import type { HeroTimeline } from '@/ui/motion';
import { z } from '@/ui/tokens';

import { HERO_STALL_WAITS, HERO_VIEW_TRANSITION_NAME } from './constants';
import { intersectsWindow } from './geometry';
import { HeroOverlayView } from './overlay';
import { createHeroStore, sourceToReturnTo } from './store';
import type { HeroEffect, HeroEvent, HeroRecord, HeroState, WindowSize } from './store';
import type {
  Frame,
  HeroHistoryStep,
  HeroKind,
  HeroTransitionProviderProps,
  HeroViewTransitionOutcome,
  HeroViewTransitionRequest,
} from './types';

/** What an event carries of the app around the transition, as of the last commit. */
export type HeroEnv = {
  pathname: string;
  reducedMotion: boolean;
  viewTransitionsSupported: boolean;
  window: WindowSize;
};

type HeroHandlers = Pick<HeroTransitionProviderProps, 'push' | 'release' | 'runViewTransition'> & {
  /** Undefined where the root layout loads no code ahead. */
  preload: HeroTransitionProviderProps['preload'] | undefined;
};

/** The content of the record the overlay shows, kept while the overlay fades after its record is gone. */
type OverlayContent = { recordId: number; content: ReactElement };

/** What the provider gives the sources, targets, pages and hosts under it. It never changes. */
export type HeroRuntime = {
  getState: () => HeroState;
  subscribe: (listener: () => void) => () => void;
  /** Reduces the event, then runs every effect it answers with, in order. */
  dispatch: (event: HeroEvent) => void;
  getEnv: () => HeroEnv;
  setEnv: (env: HeroEnv) => void;
  setHandlers: (handlers: HeroHandlers) => void;
  setSourceNode: (sourceId: string, node: HostInstance | null) => void;
  setTargetNode: (heroKey: string, node: HostInstance) => void;
  /** Forgets the node only while it is still the one registered under the key. */
  forgetTargetNode: (heroKey: string, node: HostInstance) => void;
  /** Asks the root layout for the code of the page a kind opens: each source does as it is drawn. */
  preload: (kind: HeroKind) => void;
  /**
   * A step through the browser's history, before the router hears of it. True when it is a Back
   * from the page in front to where its source was pressed, and the way home of the transition
   * takes it: the step's `proceed` is then called when the page is to leave.
   */
  takeHistoryStep: (step: HeroHistoryStep) => boolean;
  /** Registers a page's opacity under its key; the returned function removes it. */
  registerPage: (heroKey: string, opacity: SharedValue<number>) => () => void;
  /** Keeps the caller's own back for the record, to run once when the reducer asks for it. */
  holdBack: (recordId: number, onBack: () => void) => void;
  onPathname: (pathname: string) => void;
  /** Puts the overlay's values where a new overlay starts: at its source, or on its target. */
  resetTimeline: () => void;
  onOverlayCommitted: (recordId: number) => void;
  onCaptureTouch: () => boolean;
  getOverlayContent: () => OverlayContent | null;
  /** Adds a place the overlay may be drawn, above those added before; the returned function removes it. */
  addHost: (host: object) => () => void;
  subscribeHosts: (listener: () => void) => () => void;
  /** The host added last, or null while only the provider's own host is mounted. */
  getTopHost: () => object | null;
  /** Clears every timer: the provider is gone. */
  stop: () => void;
  timeline: HeroTimeline;
  overlayOpacity: SharedValue<number>;
};

export const HeroContext = createContext<HeroRuntime | null>(null);

function createHeroRuntime(
  timeline: HeroTimeline,
  overlayOpacity: SharedValue<number>,
  firstEnv: HeroEnv,
  firstHandlers: HeroHandlers,
): HeroRuntime {
  const store = createHeroStore();
  let env = firstEnv;
  let handlers = firstHandlers;
  const sourceNodes = new Map<string, HostInstance>();
  const targetNodes = new Map<string, HostInstance>();
  const pages = new Map<string, SharedValue<number>>();
  const backs = new Map<number, () => void>();
  /** The wait of each record, by record id. */
  const waits = new Map<number, ReturnType<typeof setTimeout>>();
  /** The timers of the View Transitions under way. */
  const updateTimers = new Set<ReturnType<typeof setTimeout>>();
  /** The frame each way back waits for before it asks its source where it stands again, by record id. */
  const sourceFrames = new Map<number, ReturnType<typeof requestAnimationFrame>>();
  /** Where the source of each way back said it stood when it was last asked, by record id. */
  const sourceAnswers = new Map<number, Frame>();
  /** The timer that ends each watched record's turn, by record id. */
  const stalls = new Map<number, ReturnType<typeof setTimeout>>();
  /** The navigation of each web transition under way, to run if the transition never does, by record id. */
  const navigations = new Map<number, () => void>();
  const pathnameWatchers = new Set<(pathname: string) => void>();
  const hosts: object[] = [];
  const hostListeners = new Set<() => void>();
  const queue: HeroEvent[] = [];
  let draining = false;
  /** Counts the flights started and cut short, so the report of an older one is not taken for the newest. */
  let flight = 0;
  let overlayContent: OverlayContent | null = null;

  const recordOf = (recordId: number): HeroRecord | undefined =>
    store.getState().records.find((record) => record.id === recordId);

  // Before any component subscribes, so each of them reads the content of the overlay it is told of.
  store.subscribe(() => {
    const state = store.getState();
    const { overlay } = state;
    if (overlay === null) {
      overlayContent = null;
    } else if (overlayContent?.recordId !== overlay.recordId) {
      const record = state.records.find((other) => other.id === overlay.recordId);
      overlayContent =
        record === undefined ? null : { recordId: record.id, content: record.content };
    }
  });

  function callBack(recordId: number): void {
    const back = backs.get(recordId);
    backs.delete(recordId);
    back?.();
  }

  function clearWait(recordId: number): void {
    sourceAnswers.delete(recordId);
    const timer = waits.get(recordId);
    if (timer === undefined) return;
    clearTimeout(timer);
    waits.delete(recordId);
  }

  /** A wait ends with its record's turn: a stale one would abort a later transition. */
  function clearStaleWaits(): void {
    for (const recordId of [...waits.keys()]) {
      const phase = recordOf(recordId)?.phase;
      if (phase !== 'waiting' && phase !== 'returning') clearWait(recordId);
    }
  }

  /**
   * A record is watched while it stands in a turn that something else must end: a measurement, a
   * path, a web transition. It is given HERO_STALL_WAITS waits; a record still there after them
   * is told so, and gives way.
   */
  function watchStalls(): void {
    const { records } = store.getState();
    for (const [recordId, timer] of stalls) {
      if (!records.some((record) => record.id === recordId && isStalling(record))) {
        clearTimeout(timer);
        stalls.delete(recordId);
      }
    }
    for (const record of records) {
      const { id } = record;
      if (!isStalling(record) || stalls.has(id)) continue;
      stalls.set(
        id,
        setTimeout(() => {
          stalls.delete(id);
          // The navigation is never lost with the transition.
          navigations.get(id)?.();
          dispatch({ type: 'stalled', recordId: id });
        }, HERO_STALL_WAITS * motion.duration[record.kind]),
      );
    }
  }

  function dispatch(event: HeroEvent): void {
    // A view that is measured at once answers inside the effect that asked: its event takes its turn.
    queue.push(event);
    if (draining) return;
    draining = true;
    try {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        runEffects(store.dispatch(next));
        clearStaleWaits();
      }
      watchStalls();
    } finally {
      queue.length = 0;
      draining = false;
    }
  }

  function measure(node: HostInstance | undefined, answer: (frame: Frame | null) => void): void {
    if (node === undefined) {
      answer(null);
      return;
    }
    node.measureInWindow((x, y, width, height) => {
      answer({ x, y, width, height });
    });
  }

  function isInWindow(frame: Frame | null): boolean {
    return frame !== null && intersectsWindow(frame, env.window);
  }

  function clearSourceFrame(recordId: number): void {
    const frame = sourceFrames.get(recordId);
    if (frame === undefined) return;
    cancelAnimationFrame(frame);
    sourceFrames.delete(recordId);
  }

  /** True when the source of a way back says the frame it said the last time it was asked. */
  function standsStill(recordId: number, frame: Frame | null): boolean {
    const before = sourceAnswers.get(recordId);
    return (
      frame !== null &&
      before !== undefined &&
      before.x === frame.x &&
      before.y === frame.y &&
      before.width === frame.width &&
      before.height === frame.height
    );
  }

  /** Runs on the next frame, in place of whatever the record had waiting for one. */
  function onNextSourceFrame(recordId: number, run: () => void): void {
    clearSourceFrame(recordId);
    sourceFrames.set(
      recordId,
      requestAnimationFrame(() => {
        sourceFrames.delete(recordId);
        run();
      }),
    );
  }

  function measureSource(recordId: number): void {
    const record = recordOf(recordId);
    if (record === undefined) return;
    measure(sourceNodes.get(record.sourceId), (frame) => {
      const phase = recordOf(recordId)?.phase;
      if (phase === 'measuring') {
        dispatch({ type: 'sourceMeasured', recordId, frame, window: env.window });
      } else if (phase === 'returning') {
        // A list that comes back into view may put itself where it was scrolled to over the
        // frames after it is shown (MO-tab-restore), and its cells may be in the window all the
        // while. While the wait lasts, a source is asked again on the next frame until it is in
        // the window and says the same frame twice running; when the wait ends, the overlay gives
        // up.
        if ((!isInWindow(frame) || !standsStill(recordId, frame)) && waits.has(recordId)) {
          if (frame === null) sourceAnswers.delete(recordId);
          else sourceAnswers.set(recordId, frame);
          onNextSourceFrame(recordId, () => {
            measureSource(recordId);
          });
          return;
        }
        sourceAnswers.delete(recordId);
        dispatch({ type: 'sourceRemeasured', recordId, frame, window: env.window });
      }
    });
  }

  function measureTarget(heroKey: string): void {
    // The newest record of the path asked.
    const asking = store
      .getState()
      .records.reduce<HeroRecord | undefined>(
        (newest, record) => (record.heroKey === heroKey ? record : newest),
        undefined,
      );
    if (asking === undefined) return;
    measure(targetNodes.get(heroKey), (frame) => {
      const target = store.getState().targets[heroKey];
      dispatch({
        type: 'targetRegistered',
        heroKey,
        kind: target?.kind ?? asking.kind,
        frame,
        ready: target?.ready ?? false,
        window: env.window,
      });
    });
  }

  function startWait(recordId: number): void {
    const record = recordOf(recordId);
    if (record === undefined) return;
    clearWait(recordId);
    waits.set(
      recordId,
      setTimeout(() => {
        waits.delete(recordId);
        sourceAnswers.delete(recordId);
        dispatch({ type: 'waitExpired', recordId });
      }, motion.duration[record.kind]),
    );
  }

  function fly(recordId: number, direction: 'forward' | 'reverse'): void {
    const record = recordOf(recordId);
    if (record === undefined) return;
    flight += 1;
    const started = flight;
    playHeroFlight(timeline, record.kind, direction, (finished) => {
      if (started === flight) dispatch({ type: 'landed', recordId, finished });
    });
  }

  function fadeOverlay(): void {
    const { overlay } = store.getState();
    if (overlay === null) return;
    const { recordId } = overlay;
    playOpacity(overlayOpacity, 0, 'fade', () => {
      dispatch({ type: 'overlayGone', recordId });
    });
  }

  function holdUpdateTimer(run: () => void, kind: HeroRecord['kind']): () => void {
    const timer = setTimeout(() => {
      updateTimers.delete(timer);
      run();
    }, motion.duration[kind]);
    updateTimers.add(timer);
    return () => {
      clearTimeout(timer);
      updateTimers.delete(timer);
    };
  }

  /**
   * The way forward of a View Transition: resolves with the target's node once the target is ready,
   * with whatever node is registered when the wait after the path's arrival ends, and with null
   * when the record is gone (a redirect).
   */
  function targetArrived(record: HeroRecord): Promise<unknown> {
    const { id, heroKey, kind } = record;
    return new Promise((resolve) => {
      let done = false;
      let clearTimer: (() => void) | null = null;
      const finish = (node: unknown): void => {
        if (done) return;
        done = true;
        unsubscribe();
        pathnameWatchers.delete(watch);
        clearTimer?.();
        resolve(node);
      };
      const check = (): void => {
        const node = targetNodes.get(heroKey);
        if (node !== undefined && store.getState().targets[heroKey]?.ready === true) {
          finish(node);
        } else if (recordOf(id) === undefined) {
          finish(null);
        }
      };
      const watch = (pathname: string): void => {
        if (pathname !== heroKey || clearTimer !== null) return;
        clearTimer = holdUpdateTimer(() => {
          finish(targetNodes.get(heroKey) ?? null);
        }, kind);
      };
      const unsubscribe = store.subscribe(check);
      pathnameWatchers.add(watch);
      watch(env.pathname);
      check();
    });
  }

  /**
   * The way back of a View Transition: waits until the path the source was pressed on is back, for
   * one wait at most, then resolves with the node of the source to land on, or null.
   */
  function sourceArrived(record: HeroRecord): Promise<unknown> {
    const { id, fromPathname, kind } = record;
    return new Promise((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        pathnameWatchers.delete(watch);
        clearTimer();
        const returning = recordOf(id);
        const source =
          returning === undefined ? null : sourceToReturnTo(store.getState(), returning);
        resolve(source === null ? null : (sourceNodes.get(source.sourceId) ?? null));
      };
      const watch = (pathname: string): void => {
        if (pathname === fromPathname) finish();
      };
      const clearTimer = holdUpdateTimer(finish, kind);
      pathnameWatchers.add(watch);
      watch(env.pathname);
    });
  }

  function runViewTransition(recordId: number, direction: 'forward' | 'reverse'): void {
    const record = recordOf(recordId);
    if (record === undefined) return;
    const forward = direction === 'forward';
    let navigated = false;
    let nodeReturned = false;
    const navigate = (): void => {
      navigated = true;
      if (forward) handlers.push(record.href);
      else callBack(recordId);
    };
    const request: HeroViewTransitionRequest = {
      name: HERO_VIEW_TRANSITION_NAME,
      source:
        (forward ? sourceNodes.get(record.sourceId) : targetNodes.get(record.heroKey)) ?? null,
      update: async () => {
        navigate();
        const node = await (forward ? targetArrived(record) : sourceArrived(record));
        nodeReturned = node !== null;
        return node;
      },
      timing: {
        moveMs: motion.duration[record.kind],
        fadeMs: motion.duration.fade,
        easing: motion.easeOut,
      },
    };
    const ensureNavigated = (): void => {
      // The navigation is never lost with the transition.
      if (!navigated) navigate();
    };
    navigations.set(recordId, ensureNavigated);
    const settle = (): void => {
      if (navigations.get(recordId) === ensureNavigated) navigations.delete(recordId);
      ensureNavigated();
      dispatch({ type: 'viewTransitionDone', recordId, direction, nodeReturned });
    };
    let outcome: Promise<HeroViewTransitionOutcome>;
    try {
      outcome = handlers.runViewTransition(request);
    } catch {
      settle();
      return;
    }
    outcome.then(settle, settle);
  }

  function runEffects(effects: readonly HeroEffect[]): void {
    for (let index = 0; index < effects.length; index += 1) {
      const effect = effects[index];
      if (effect === undefined) continue;
      switch (effect.kind) {
        case 'measureSource':
          measureSource(effect.recordId);
          break;
        case 'measureTarget':
          measureTarget(effect.heroKey);
          break;
        case 'push':
          handlers.push(effect.href);
          break;
        case 'release':
          handlers.release(effect.href);
          break;
        case 'startWait':
          startWait(effect.recordId);
          break;
        case 'fly':
          fly(effect.recordId, effect.direction);
          break;
        case 'landNow': {
          // The flight cut short reports later that it did not finish: the reducer has landed it already.
          flight += 1;
          const { overlay } = store.getState();
          if (overlay !== null) landHeroFlight(timeline, overlay.direction);
          break;
        }
        case 'fadeOverlay':
          fadeOverlay();
          break;
        case 'pageFade': {
          const page = pages.get(effect.heroKey);
          if (effect.to === 1) {
            if (page !== undefined) playOpacity(page, 1, effect.duration);
            break;
          }
          // The back that follows a fade out waits for the fade's end.
          const next = effects[index + 1];
          const heldBack = next?.kind === 'callBack' ? next.recordId : null;
          if (heldBack !== null) index += 1;
          const afterFade = (): void => {
            if (heldBack !== null) callBack(heldBack);
          };
          // A target drawn in a dialog has no page: the dialog fades itself.
          if (page === undefined) afterFade();
          else playOpacity(page, 0, effect.duration, afterFade);
          break;
        }
        case 'pageShow': {
          const page = pages.get(effect.heroKey);
          if (page !== undefined) setOpacityNow(page, 1);
          break;
        }
        case 'callBack':
          callBack(effect.recordId);
          break;
        case 'viewTransition':
          runViewTransition(effect.recordId, effect.direction);
          break;
      }
    }
  }

  const tellHosts = (): void => {
    for (const listener of [...hostListeners]) {
      listener();
    }
  };

  return {
    getState: () => store.getState(),
    subscribe: (listener) => store.subscribe(listener),
    dispatch,
    getEnv: () => env,
    setEnv: (next) => {
      env = next;
    },
    setHandlers: (next) => {
      handlers = next;
    },
    setSourceNode: (sourceId, node) => {
      if (node === null) sourceNodes.delete(sourceId);
      else sourceNodes.set(sourceId, node);
    },
    setTargetNode: (heroKey, node) => {
      targetNodes.set(heroKey, node);
    },
    forgetTargetNode: (heroKey, node) => {
      if (targetNodes.get(heroKey) === node) targetNodes.delete(heroKey);
    },
    preload: (kind) => {
      handlers.preload?.(kind);
    },
    takeHistoryStep: (step) => {
      // Only the browser's Back from the page in front to where its source was pressed, and only
      // where the browser draws the way home: every other step is the router's alone.
      const record = store
        .getState()
        .records.findLast(
          (each) =>
            each.phase === 'landed' &&
            each.mode === 'viewTransition' &&
            each.reversible &&
            each.heroKey === env.pathname &&
            each.fromPathname === step.pathname,
        );
      if (record === undefined || env.reducedMotion) return false;
      // Such a record always takes its way back: the step is let on inside the transition.
      backs.set(record.id, step.proceed);
      dispatch({ type: 'back', recordId: record.id, reducedMotion: false, window: env.window });
      return true;
    },
    registerPage: (heroKey, opacity) => {
      pages.set(heroKey, opacity);
      return () => {
        if (pages.get(heroKey) === opacity) pages.delete(heroKey);
      };
    },
    holdBack: (recordId, onBack) => {
      backs.set(recordId, onBack);
    },
    onPathname: (pathname) => {
      dispatch({ type: 'pathname', pathname });
      for (const watch of [...pathnameWatchers]) {
        watch(pathname);
      }
    },
    resetTimeline: () => {
      const { overlay } = store.getState();
      if (overlay === null) return;
      const forward = overlay.direction === 'forward';
      flight += 1;
      setOpacityNow(overlayOpacity, 1);
      setOpacityNow(timeline.progress, forward ? 0 : 1);
      setOpacityNow(timeline.rest, forward ? 1 : 0);
    },
    onOverlayCommitted: (recordId) => {
      dispatch({ type: 'pushed', recordId });
    },
    onCaptureTouch: () => {
      if (store.getState().overlay?.phase === 'flying') dispatch({ type: 'landNow' });
      // The touch goes on to the page.
      return false;
    },
    getOverlayContent: () => overlayContent,
    addHost: (host) => {
      hosts.push(host);
      tellHosts();
      return () => {
        const index = hosts.indexOf(host);
        if (index !== -1) hosts.splice(index, 1);
        tellHosts();
      };
    },
    subscribeHosts: (listener) => {
      hostListeners.add(listener);
      return () => {
        hostListeners.delete(listener);
      };
    },
    getTopHost: () => hosts.at(-1) ?? null,
    stop: () => {
      for (const recordId of [...waits.keys()]) {
        clearWait(recordId);
      }
      for (const timer of updateTimers) {
        clearTimeout(timer);
      }
      updateTimers.clear();
      for (const recordId of [...sourceFrames.keys()]) {
        clearSourceFrame(recordId);
      }
      for (const timer of stalls.values()) {
        clearTimeout(timer);
      }
      stalls.clear();
      navigations.clear();
    },
    timeline,
    overlayOpacity,
  };
}

/** True in a turn that something else has to end. */
function isStalling({ phase }: HeroRecord): boolean {
  return phase === 'measuring' || phase === 'waiting' || phase === 'returning';
}

const FILL: ViewStyle = { flex: 1 };
const HOST = [StyleSheet.absoluteFill, { zIndex: z.transition }];
const NO_OFFSET = { x: 0, y: 0 };

type HeroKeeperProps = HeroEnv['window'] &
  HeroHandlers & {
    runtime: HeroRuntime;
    pathname: string;
    reducedMotion: boolean;
    viewTransitionsSupported: boolean;
  };

/**
 * Draws nothing. It comes first under the provider, so in every commit its effects run before
 * those of the sources, targets and pages: they read what the app looks like now, and a new
 * overlay starts from a clean timeline before anything asks it to fly.
 */
function HeroKeeper(props: HeroKeeperProps): null {
  const { runtime, pathname, reducedMotion, viewTransitionsSupported, width, height } = props;
  const { push, release, preload, runViewTransition } = props;
  const overlayKey = useSyncExternalStore(
    runtime.subscribe,
    () => overlayKeyOf(runtime.getState()),
    () => overlayKeyOf(runtime.getState()),
  );

  useLayoutEffect(() => {
    runtime.setEnv({
      pathname,
      reducedMotion,
      viewTransitionsSupported,
      window: { width, height },
    });
  }, [runtime, pathname, reducedMotion, viewTransitionsSupported, width, height]);

  useLayoutEffect(() => {
    runtime.setHandlers({ push, release, preload, runViewTransition });
  }, [runtime, push, release, preload, runViewTransition]);

  // A waiting overlay is drawn at its source (forward) or on its target (reverse), whatever the
  // last flight left behind.
  useLayoutEffect(() => {
    if (overlayKey !== null) runtime.resetTimeline();
  }, [runtime, overlayKey]);

  return null;
}

/** One overlay is another when its record or its direction is. */
function overlayKeyOf(state: HeroState): string | null {
  const { overlay } = state;
  return overlay === null ? null : `${String(overlay.recordId)}:${overlay.direction}`;
}

/** A place the overlay may be drawn. `host` is null for the provider's own, the bottom of the stack. */
function HeroHostView({
  runtime,
  host,
}: {
  runtime: HeroRuntime;
  host: object | null;
}): JSX.Element {
  const isTop = useSyncExternalStore(
    runtime.subscribeHosts,
    () => runtime.getTopHost() === host,
    () => runtime.getTopHost() === host,
  );
  const overlay = useSyncExternalStore(
    runtime.subscribe,
    () => runtime.getState().overlay,
    () => runtime.getState().overlay,
  );
  const shown = useSyncExternalStore(
    runtime.subscribe,
    runtime.getOverlayContent,
    runtime.getOverlayContent,
  );
  // Frames are window coordinates; the host says where in the window it starts.
  const [origin, setOrigin] = useState(NO_OFFSET);
  const node = useRef<HostInstance | null>(null);
  const onLayout = (): void => {
    node.current?.measureInWindow((x, y) => {
      setOrigin((last) => (last.x === x && last.y === y ? last : { x, y }));
    });
  };

  return (
    <View
      ref={node}
      collapsable={false}
      pointerEvents="none"
      style={HOST}
      onLayout={onLayout}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {isTop && overlay !== null && shown?.recordId === overlay.recordId ? (
        <HeroOverlayView
          overlay={overlay}
          content={shown.content}
          origin={origin}
          timeline={runtime.timeline}
          opacity={runtime.overlayOpacity}
          onCommitted={runtime.onOverlayCommitted}
        />
      ) : null}
    </View>
  );
}

/**
 * A place the overlay may be drawn; it is drawn in the host mounted last. The provider renders the
 * bottom one itself. A host inside a modal draws the overlay above it, which a view above the
 * navigator cannot do. Outside a provider it draws nothing.
 */
export function HeroOverlayHost(): JSX.Element {
  const runtime = useContext(HeroContext);
  const [host] = useState<object>(() => ({}));

  useLayoutEffect(() => {
    if (runtime === null) return undefined;
    return runtime.addHost(host);
  }, [runtime, host]);

  if (runtime === null) return <></>;
  return <HeroHostView runtime={runtime} host={host} />;
}

/**
 * Holds the state of the shared transitions and at most one overlay, drawn at z.transition with
 * pointer events off and hidden from screen readers. Which form a navigation takes is chosen here,
 * once, before anything moves: this is the one place of the transition that reads the
 * reduced-motion setting. It plays no haptic.
 */
export function HeroTransitionProvider(props: HeroTransitionProviderProps): JSX.Element {
  const {
    push,
    release,
    preload,
    pathname,
    viewTransitionsSupported,
    runViewTransition,
    subscribeHistoryStep,
    children,
  } = props;
  const reducedMotion = useReducedMotion();
  const { width, height } = useWindowDimensions();
  // Made here, so a flight goes on when the overlay moves from one host to another.
  const progress = useSharedValue(0);
  const rest = useSharedValue(1);
  const overlayOpacity = useSharedValue(1);
  const [runtime] = useState(() =>
    createHeroRuntime(
      { progress, rest },
      overlayOpacity,
      { pathname, reducedMotion, viewTransitionsSupported, window: { width, height } },
      { push, release, preload, runViewTransition },
    ),
  );

  // After the commit that shows the new route, so a wait counts from a page that is there.
  useLayoutEffect(() => {
    runtime.onPathname(pathname);
  }, [runtime, pathname]);

  useEffect(
    () => () => {
      runtime.stop();
    },
    [runtime],
  );
  useEffect(() => subscribeHistoryStep?.(runtime.takeHistoryStep), [runtime, subscribeHistoryStep]);

  return (
    <HeroContext.Provider value={runtime}>
      <HeroKeeper
        runtime={runtime}
        pathname={pathname}
        reducedMotion={reducedMotion}
        viewTransitionsSupported={viewTransitionsSupported}
        width={width}
        height={height}
        push={push}
        release={release}
        preload={preload}
        runViewTransition={runViewTransition}
      />
      <View style={FILL} onStartShouldSetResponderCapture={runtime.onCaptureTouch}>
        {children}
      </View>
      <HeroHostView runtime={runtime} host={null} />
    </HeroContext.Provider>
  );
}
