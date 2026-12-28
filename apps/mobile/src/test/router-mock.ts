// The replacement for expo-router in tests:
// vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule)
import { useEffect, useSyncExternalStore } from 'react';

export type RouterCall = { op: 'push' | 'replace' | 'back' | 'dismissTo'; path: string | null };

export const routerCalls: RouterCall[] = [];

type RouteState = {
  pathname: string;
  params: Record<string, string>;
  canGoBack: boolean;
  ready: boolean;
};

const DEFAULT_STATE: RouteState = { pathname: '/', params: {}, canGoBack: false, ready: true };

let state: RouteState = { ...DEFAULT_STATE, params: {} };
const listeners = new Set<() => void>();

function update(next: Partial<RouteState>): void {
  state = { ...state, ...next };
  for (const listener of [...listeners]) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

type FocusEffect = () => undefined | (() => void);
/** A mounted screen's focus effect and the cleanup of its last run. */
type FocusEntry = { effect: FocusEffect; cleanup: (() => void) | undefined };

let screenFocused = true;
const focusEntries = new Set<FocusEntry>();

function runFocus(entry: FocusEntry): void {
  entry.cleanup = entry.effect() ?? undefined;
}

function endFocus(entry: FocusEntry): void {
  const { cleanup } = entry;
  entry.cleanup = undefined;
  cleanup?.();
}

function moveTo(path: string): void {
  const url = new URL(path, 'http://router.test');
  update({ pathname: url.pathname, params: Object.fromEntries(url.searchParams.entries()) });
}

export const routerModule: {
  router: {
    setParams(params: Record<string, string | undefined>): void;
    push(path: string): void;
    replace(path: string): void;
    back(): void;
    canGoBack(): boolean;
    dismissTo(path: string): void;
  };
  useRouter(): typeof routerModule.router;
  usePathname(): string;
  useGlobalSearchParams(): Record<string, string>;
  useLocalSearchParams(): Record<string, string>;
  useRootNavigationState(): { key: string | undefined };
  useFocusEffect(effect: FocusEffect): void;
} = {
  router: {
    setParams: (values) => {
      const params = new Map(Object.entries(state.params));
      for (const [name, value] of Object.entries(values)) {
        if (value === undefined) params.delete(name);
        else params.set(name, value);
      }
      update({ params: Object.fromEntries(params) });
    },
    push: (path) => {
      routerCalls.push({ op: 'push', path });
      moveTo(path);
    },
    replace: (path) => {
      routerCalls.push({ op: 'replace', path });
      moveTo(path);
    },
    back: () => {
      routerCalls.push({ op: 'back', path: null });
    },
    canGoBack: () => state.canGoBack,
    dismissTo: (path) => {
      routerCalls.push({ op: 'dismissTo', path });
      moveTo(path);
    },
  },
  useRouter: () => routerModule.router,
  usePathname: () => useSyncExternalStore(subscribe, () => state.pathname),
  useGlobalSearchParams: () => useSyncExternalStore(subscribe, () => state.params),
  useLocalSearchParams: () => useSyncExternalStore(subscribe, () => state.params),
  useRootNavigationState: () => {
    const ready = useSyncExternalStore(subscribe, () => state.ready);
    return { key: ready ? 'root' : undefined };
  },
  // Runs the effect after mount while the screen is focused, and again each time it gains focus.
  useFocusEffect: (effect) => {
    useEffect(() => {
      const entry: FocusEntry = { effect, cleanup: undefined };
      focusEntries.add(entry);
      if (screenFocused) runFocus(entry);
      return () => {
        focusEntries.delete(entry);
        endFocus(entry);
      };
    }, [effect]);
  },
};

/** Says whether the screens under test are in front: blurring runs every focus cleanup, focusing runs every effect again. */
export function setScreenFocused(focused: boolean): void {
  if (screenFocused === focused) return;
  screenFocused = focused;
  for (const entry of [...focusEntries]) {
    if (focused) {
      runFocus(entry);
    } else {
      endFocus(entry);
    }
  }
}

/** Moves the current route; mounted hooks re-render. */
export function setRoute(pathname: string, params: Record<string, string> = {}): void {
  update({ pathname, params: { ...params } });
}

export function setCanGoBack(value: boolean): void {
  update({ canGoBack: value });
}

export function setNavigatorReady(ready: boolean): void {
  update({ ready });
}

/** Empties routerCalls and restores the route `/`, no history, a ready navigator and a focused screen with no stored focus effect. */
export function resetRouterMock(): void {
  routerCalls.length = 0;
  screenFocused = true;
  focusEntries.clear();
  update({ ...DEFAULT_STATE, params: {} });
}
