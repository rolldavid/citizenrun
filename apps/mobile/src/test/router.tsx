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
