import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useSyncExternalStore,
} from 'react';
import type { JSX, ReactElement, ReactNode } from 'react';
import type { HostInstance } from 'react-native';
import Animated from 'react-native-reanimated';

import { HERO_FLOOR } from './floor';
import { HeroContext } from './provider';
import { heroKeyFor } from './route-keys';
import type { HeroKind, HeroPressEvent, HeroSourceBinding } from './types';

/** The testID a card source's wrapper takes; null outside any scope. */
const ScopeContext = createContext<string | null>(null);

const HIDDEN: { opacity: 0 } = { opacity: 0 };

function subscribeToNothing(): () => void {
  return () => undefined;
}

/**
 * Marks a list whose office cards are sources of MO-card-to-page. A cardToPage source is enabled
 * only inside a scope, and its wrapper takes the scope's testID, so the id is written once, in the
 * screen. A card in a sheet, a dialog or a menu is never in one.
 */
export function HeroSourceScope(props: { testID: string; children: ReactNode }): JSX.Element {
  return <ScopeContext.Provider value={props.testID}>{props.children}</ScopeContext.Provider>;
}

/** What a click says of the keys held and the button pressed; a touch says none of it. */
type PressModifiers = {
  metaKey?: unknown;
  ctrlKey?: unknown;
  shiftKey?: unknown;
  altKey?: unknown;
  button?: unknown;
};

/** True when the press belongs to the link itself: a new tab, a new window, a download. */
function isModifiedPress(event: HeroPressEvent): boolean {
  const native: PressModifiers | undefined = event?.nativeEvent;
  if (native === undefined) return false;
  return (
    native.metaKey === true ||
    native.ctrlKey === true ||
    native.shiftKey === true ||
    native.altKey === true ||
    (native.button !== undefined && native.button !== 0)
  );
}

/**
 * Makes the caller a source of a shared transition to `href`. `content` is what the overlay draws:
 * the caller's own content, as an element. The binding is enabled when a provider is mounted,
 * `content` is not null, `href` is a page of the kind and, for cardToPage, a HeroSourceScope is
 * above. Otherwise the caller draws and navigates as it does without the module.
 */
export function useHeroSource(input: {
  kind: HeroKind;
  href: string | undefined;
  content: ReactElement | null;
  testID?: string;
}): HeroSourceBinding {
  const { kind, href, content } = input;
  const runtime = useContext(HeroContext);
  const scopeTestID = useContext(ScopeContext);
  const sourceId = useId();
  const heroKey = heroKeyFor(href, kind);
  const enabled =
    runtime !== null &&
    content !== null &&
    heroKey !== null &&
    (kind !== 'cardToPage' || scopeTestID !== null);
  const testID = kind === 'cardToPage' ? (scopeTestID ?? undefined) : input.testID;

  // A list gives a recycled cell another item: the source registers again under its new key.
  useLayoutEffect(() => {
    if (!enabled) return undefined;
    runtime.dispatch({ type: 'sourceRegistered', sourceId, heroKey });
    // A source on screen can be pressed: the code of the page it opens is asked for ahead, so the
    // page's target is there within the wait on the first open too.
    runtime.preload(kind);
    return () => {
      runtime.dispatch({ type: 'sourceGone', sourceId });
    };
  }, [runtime, enabled, sourceId, heroKey, kind]);

  // Its own flag only: hiding one source draws that one again and no other.
  const isHidden = (): boolean => runtime?.getState().sources[sourceId]?.hidden === true;
  const hidden = useSyncExternalStore(runtime?.subscribe ?? subscribeToNothing, isHidden, isHidden);

  const ref = useCallback(
    (node: HostInstance | null): void => {
      runtime?.setSourceNode(sourceId, node);
    },
    [runtime, sourceId],
  );

  const open = (event?: HeroPressEvent): boolean => {
    if (!enabled || href === undefined || isModifiedPress(event)) return false;
    const env = runtime.getEnv();
    runtime.dispatch({
      type: 'open',
      sourceId,
      kind,
      href,
      heroKey,
      content,
      pathname: env.pathname,
      reducedMotion: env.reducedMotion,
      floor: HERO_FLOOR,
      viewTransitionsSupported: env.viewTransitionsSupported,
    });
    return true;
  };

  return {
    enabled,
    viewProps: { ref, collapsable: false, testID, style: hidden ? HIDDEN : null },
    open,
  };
}

/**
 * Wraps a source's content in the view the transition measures and hides. It adds no size, margin
 * or background. With a binding that is not enabled it draws the children unchanged.
 */
export function HeroSourceView(props: {
  binding: HeroSourceBinding;
  children: ReactNode;
}): JSX.Element {
  const { binding, children } = props;
  if (!binding.enabled) return <>{children}</>;
  return <Animated.View {...binding.viewProps}>{children}</Animated.View>;
}
