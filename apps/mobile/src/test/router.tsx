import { cloneElement, useSyncExternalStore } from 'react';
import type { JSX, ReactElement } from 'react';

export type TestLinkProps = {
  href: string;
  asChild?: boolean;
  target?: string;
  rel?: string;
  children: ReactElement;
};

/** Stands in for expo-router's Link where no router is mounted: the child renders as a link with the href. */
export function TestLink({ href, target, rel, children }: TestLinkProps): JSX.Element {
  return cloneElement(children, {
    href,
    role: 'link',
    ...(target === undefined ? {} : { hrefAttrs: { target, rel } }),
  } as Record<string, unknown>);
}

let screenFocused = true;
const focusListeners = new Set<() => void>();

function subscribeFocus(listener: () => void): () => void {
  focusListeners.add(listener);
  return () => {
    focusListeners.delete(listener);
  };
}

/**
 * Says whether the navigator has the screens under test in front, as a push over them or a return
 * to them does; mounted screens draw again. True at the start of every test.
 */
export function setScreenFocused(focused: boolean): void {
  if (screenFocused === focused) return;
  screenFocused = focused;
  for (const listener of [...focusListeners]) {
    listener();
  }
}

/** Stands in for expo-router's useIsFocused where no router is mounted. */
export function useTestIsFocused(): boolean {
  return useSyncExternalStore(subscribeFocus, () => screenFocused);
}

/** The kind of a navigator round the screens under test. */
export type TestNavigatorKind = 'stack' | 'tab';

/**
 * What a screen reads of a navigator where no router is mounted. A stack has its own actions and a
 * tab navigator has none of them. The state names no kind of navigator: the one an app opens with
 * from a link does not, so nothing may tell a stack by it.
 */
export type TestNavigation = {
  getState(): { type?: TestNavigatorKind };
  getParent(): TestNavigation | undefined;
  setOptions(options: Record<string, unknown>): void;
  popToTop?: () => void;
};

/** One set of options a screen wrote: on which navigator, counted from the nearest, and what. */
export type NavigatorOptionsCall = {
  depth: number;
  kind: TestNavigatorKind;
  options: Record<string, unknown>;
};

/** Every set of options written since the navigators were last set, oldest first. */
export const navigatorOptionsCalls: NavigatorOptionsCall[] = [];

function navigationFor(
  kinds: readonly TestNavigatorKind[],
  depth: number,
): TestNavigation | undefined {
  const kind = kinds[depth];
  if (kind === undefined) return undefined;
  const parent = navigationFor(kinds, depth + 1);
  const navigator: TestNavigation = {
    getState: () => ({}),
    getParent: () => parent,
    setOptions: (options) => {
      navigatorOptionsCalls.push({ depth, kind, options });
    },
  };
  return kind === 'stack' ? { ...navigator, popToTop: () => undefined } : navigator;
}

const NO_NAVIGATOR: TestNavigation = {
  getState: () => ({}),
  getParent: () => undefined,
  setOptions: () => undefined,
};

let navigation: TestNavigation = NO_NAVIGATOR;

/**
 * Says which navigators hold the screens under test, the nearest first, and forgets what was
 * written to them. One stack at the start of every test: a route of the root stack.
 */
export function setNavigators(kinds: readonly TestNavigatorKind[]): void {
  navigation = navigationFor(kinds, 0) ?? NO_NAVIGATOR;
  navigatorOptionsCalls.length = 0;
}

/** Stands in for expo-router's useNavigation where no router is mounted. */
export function useTestNavigation(): TestNavigation {
  return navigation;
}
