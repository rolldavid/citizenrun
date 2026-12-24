import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { JSX, ReactNode } from 'react';
import { useFocusEffect } from 'expo-router';
import { BackHandler, View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';
import Animated, { useSharedValue } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import { useOpacityStyle } from '@/ui/motion';

import { HeroContext } from './provider';
import type { HeroRuntime } from './provider';
import type { HeroRecord, HeroState } from './store';
import type { HeroKind } from './types';

export type HeroTargetProps = {
  kind: HeroKind;
  /** The key the page shares with its sources (heroKeyFor); null where the page has no route. */
  heroKey: string | null;
  /** True once the target draws what the overlay copies: the overlay holds until then. */
  ready: boolean;
  testID: string;
  children: ReactNode;
};

const FILL: ViewStyle = { flex: 1 };
const HIDDEN: { opacity: 0 } = { opacity: 0 };

function subscribeToNothing(): () => void {
  return () => undefined;
}

/** The targets mounted under each provider, counted by key. */
const mountedTargets = new WeakMap<HeroRuntime, Map<string, number>>();

/** Counts a target that mounted (1) or left (-1), and answers how many of the key are mounted. */
function countTargets(runtime: HeroRuntime, heroKey: string, change: 1 | -1 | 0): number {
  const counts = mountedTargets.get(runtime) ?? new Map<string, number>();
  mountedTargets.set(runtime, counts);
  const count = Math.max(0, (counts.get(heroKey) ?? 0) + change);
  if (count === 0) counts.delete(heroKey);
  else counts.set(heroKey, count);
  return count;
}

function RegisteredTarget(
  props: HeroTargetProps & { runtime: HeroRuntime; heroKey: string },
): JSX.Element {
  const { runtime, kind, heroKey, ready, testID, children } = props;
  const node = useRef<HostInstance | null>(null);
  /** False once the target is gone, so a measurement that answers late registers nothing. */
  const live = useRef(false);
  const lastReady = useRef<boolean | null>(null);

  const setNode = useCallback(
    (next: HostInstance | null): void => {
      if (next !== null) runtime.setTargetNode(heroKey, next);
      else if (node.current !== null) runtime.forgetTargetNode(heroKey, node.current);
      node.current = next;
    },
    [runtime, heroKey],
  );

  const register = useCallback(
    (isReady: boolean, becameReady: boolean): void => {
      node.current?.measureInWindow((x, y, width, height) => {
        if (!live.current) return;
        runtime.dispatch({
          type: 'targetRegistered',
          heroKey,
          kind,
          // A view with no size has not been laid out yet: it has no frame to land on, and it
          // reports one with its first layout.
          frame: width > 0 && height > 0 ? { x, y, width, height } : null,
          ready: isReady,
          window: runtime.getEnv().window,
        });
        if (becameReady) runtime.dispatch({ type: 'targetReady', heroKey });
      });
    },
    [runtime, heroKey, kind],
  );

  useLayoutEffect(() => {
    live.current = true;
    countTargets(runtime, heroKey, 1);
    return () => {
      live.current = false;
      lastReady.current = null;
      countTargets(runtime, heroKey, -1);
    };
  }, [runtime, heroKey]);

  // Said after the commit that took the target away, once every target of that commit has mounted:
  // a page that draws one target while it loads and another once it is ready changes them in one
  // commit, and the key keeps its transition through the change.
  useEffect(
    () => () => {
      if (countTargets(runtime, heroKey, 0) === 0) {
        runtime.dispatch({ type: 'targetGone', heroKey });
      }
    },
    [runtime, heroKey],
  );

  // On mount and whenever `ready` changes, without waiting for a layout event.
  useLayoutEffect(() => {
    const becameReady = lastReady.current === false && ready;
    lastReady.current = ready;
    register(ready, becameReady);
  }, [ready, register]);

  const isHidden = (): boolean => runtime.getState().hiddenTargets.includes(heroKey);
  const hidden = useSyncExternalStore(runtime.subscribe, isHidden, isHidden);

  return (
    <View
      ref={setNode}
      collapsable={false}
      testID={testID}
      style={hidden ? HIDDEN : null}
      onLayout={() => {
        register(ready, false);
      }}
    >
      {children}
    </View>
  );
}

/**
 * The frame a shared transition lands on: the page's hero, or the post's media box. It reports its
 * measured frame and whether it is ready, and is drawn at opacity 0 while the overlay flies to it:
 * a cut, not an animation. With no provider or a null key it is a plain view.
 */
export function HeroTarget(props: HeroTargetProps): JSX.Element {
  const runtime = useContext(HeroContext);
  const { heroKey } = props;
  if (runtime === null || heroKey === null) {
    return <View testID={props.testID}>{props.children}</View>;
  }
  return <RegisteredTarget {...props} runtime={runtime} heroKey={heroKey} />;
}

/** True while a transition to the path is on its way with a page that fades in. */
function startsHidden(state: HeroState, heroKey: string): boolean {
  return state.records.some(
    (record) =>
      record.heroKey === heroKey &&
      (record.phase === 'measuring' || record.phase === 'waiting') &&
      (record.mode === 'overlay' || record.mode === 'crossfade'),
  );
}

/**
 * Draws nothing. It comes first in the page, so its effect runs before those of the target inside
 * the page: the page's opacity is registered before anything asks it to fade.
 */
function HeroPageRegistration(props: {
  runtime: HeroRuntime;
  heroKey: string;
  opacity: SharedValue<number>;
}): null {
  const { runtime, heroKey, opacity } = props;
  useLayoutEffect(() => {
    const remove = runtime.registerPage(heroKey, opacity);
    runtime.dispatch({ type: 'pageMounted', heroKey });
    return remove;
  }, [runtime, heroKey, opacity]);
  return null;
}

function RegisteredPage(props: {
  runtime: HeroRuntime;
  heroKey: string;
  children: ReactNode;
}): JSX.Element {
  const { runtime, heroKey, children } = props;
  // Read once, when the page mounts.
  const [startOpacity] = useState(() => (startsHidden(runtime.getState(), heroKey) ? 0 : 1));
  const opacity = useSharedValue(startOpacity);
  const drawn = useOpacityStyle(opacity);
  return (
    <Animated.View style={[FILL, drawn]}>
      <HeroPageRegistration runtime={runtime} heroKey={heroKey} opacity={opacity} />
      {children}
    </Animated.View>
  );
}

/**
 * The page a shared transition opens. Its opacity starts at 0 while a transition with an overlay or
 * a crossfade is on its way to it, fades in with the landing and fades out on a back with nothing
 * to fly to. With no provider or a null key it is a plain view that fills its parent.
 */
export function HeroPage(props: { heroKey: string | null; children: ReactNode }): JSX.Element {
  const runtime = useContext(HeroContext);
  const { heroKey, children } = props;
  if (runtime === null || heroKey === null) return <View style={FILL}>{children}</View>;
  return (
    <RegisteredPage runtime={runtime} heroKey={heroKey}>
      {children}
    </RegisteredPage>
  );
}

function newestRecordOf(state: HeroState, heroKey: string): HeroRecord | undefined {
  return state.records.reduce<HeroRecord | undefined>(
    (newest, record) => (record.heroKey === heroKey ? record : newest),
    undefined,
  );
}

/**
 * Wraps a page's own back so a transition can run first: the overlay flies back to its source, the
 * web's View Transition plays, or the page fades, and `onBack` runs when its turn comes. With no
 * transition of the key it is `onBack`. Null when `onBack` is null; `onBack` itself when the key
 * is null. While the screen has focus and a landed transition of the key exists, Android's back
 * runs the same function.
 */
export function useHeroBack(
  heroKey: string | null,
  onBack: (() => void) | null,
): (() => void) | null {
  const runtime = useContext(HeroContext);
  const latestBack = useRef(onBack);
  useEffect(() => {
    latestBack.current = onBack;
  }, [onBack]);

  const back = useCallback((): void => {
    const run = latestBack.current;
    if (run === null) return;
    const record =
      runtime === null || heroKey === null
        ? undefined
        : newestRecordOf(runtime.getState(), heroKey);
    if (runtime === null || record === undefined) {
      run();
      return;
    }
    // A second press while the page is on its way back.
    if (record.phase === 'returning') return;
    runtime.holdBack(record.id, run);
    const env = runtime.getEnv();
    runtime.dispatch({
      type: 'back',
      recordId: record.id,
      reducedMotion: env.reducedMotion,
      window: env.window,
    });
  }, [runtime, heroKey]);

  const hasLanded = (): boolean =>
    runtime !== null &&
    heroKey !== null &&
    runtime
      .getState()
      .records.some((record) => record.heroKey === heroKey && record.phase === 'landed');
  const landed = useSyncExternalStore(
    runtime?.subscribe ?? subscribeToNothing,
    hasLanded,
    hasLanded,
  );
  const listens = landed && onBack !== null;

  useFocusEffect(
    useCallback(() => {
      if (!listens) return undefined;
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        back();
        return true;
      });
      return () => {
        subscription.remove();
      };
    }, [listens, back]),
  );

  if (onBack === null) return null;
  if (heroKey === null || runtime === null) return onBack;
  return back;
}
