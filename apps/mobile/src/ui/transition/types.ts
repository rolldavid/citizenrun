import type { ReactNode } from 'react';
import type { HostInstance } from 'react-native';

export type HeroKind = 'cardToPage' | 'gridToPost';
export type HeroMode = 'overlay' | 'viewTransition' | 'crossfade';
/** Window coordinates in points, as measureInWindow reports them. */
export type Frame = { x: number; y: number; width: number; height: number };

/** The shape of PM-links' ViewTransitionRequest, so the root layout passes links.runViewTransition as it is. */
export type HeroViewTransitionRequest = {
  /** The shared view-transition-name; null for the page crossfade only, with no shared element. */
  name: string | null;
  /** The source view's host node, named before the old state is captured. */
  source: unknown;
  /** Navigates; resolves with the target's host node, or null. */
  update: () => Promise<unknown>;
  timing: { moveMs: number; fadeMs: number; easing: readonly [number, number, number, number] };
};
export type HeroViewTransitionOutcome = 'transitioned' | 'unsupported' | 'skipped';

/** One step through the browser's history: where the address is now, and the way to let the router hear of it. */
export type HeroHistoryStep = { pathname: string; proceed: () => void };

export type HeroTransitionProviderProps = {
  /** From the root layout: marks the route to arrive with no native animation, then pushes href. */
  push: (href: string) => void;
  /** From the root layout: drops that mark when a transition ended without its page. */
  release: (href: string) => void;
  /**
   * From the root layout: loads the code of the page a kind opens, ahead of the press, where a
   * route's code arrives on demand. Each source of the kind asks as it is drawn; a call for code
   * that is here, or on its way, does nothing.
   */
  preload?: (kind: HeroKind) => void;
  /**
   * From the root layout, on the web (PM-links): `listener` hears each step through the browser's
   * history before the router does, and answers true to hold it until it calls the step's
   * `proceed`. The browser's own Back then goes the way home of a transition, as the page's does.
   */
  subscribeHistoryStep?: (listener: (step: HeroHistoryStep) => boolean) => () => void;
  /** The router's current pathname, passed by the root layout. */
  pathname: string;
  /** PM-links, passed unchanged (as ShortcutProvider receives subscribeKeyDown). */
  viewTransitionsSupported: boolean;
  runViewTransition: (request: HeroViewTransitionRequest) => Promise<HeroViewTransitionOutcome>;
  children: ReactNode;
};

/**
 * The press event a source accepts: the one a press target hands its handler. A phone's carries a
 * touch; the web's is a click, whose native event holds the modifier keys and the mouse button.
 */
export type HeroPressEvent = { nativeEvent?: object } | undefined;

export type HeroSourceBinding = {
  /** False: draw the content as before and navigate as before. */
  enabled: boolean;
  /**
   * Spread on the Animated.View that wraps the content. `style` is { opacity: 0 } while the source
   * is hidden and null otherwise.
   */
  viewProps: {
    ref: (node: HostInstance | null) => void;
    collapsable: false;
    testID: string | undefined;
    style: { opacity: 0 } | null;
  };
  /** True: the transition took the navigation. False: the caller navigates as it does without one. */
  open: (event?: HeroPressEvent) => boolean;
};
