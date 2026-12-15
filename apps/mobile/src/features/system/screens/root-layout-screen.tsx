import { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import type { JSX, ReactElement, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import type { RootViewModel } from '@/features/system/view-models/root.types';
import { AppShell } from '@/ui/shells/app-shell';
import type { NavItemId } from '@/ui/shells/app-shell';
import { useTheme } from '@/ui/theme';
import { z } from '@/ui/tokens';

export type RootLayoutScreenViewProps = {
  vm: RootViewModel;
  /** Drawn over a hidden stack: a system screen that takes the navigator's place, or null. */
  systemScreen: ReactElement | null;
  /** Drawn over the visible stack: a system screen that is a sheet, or null. */
  overlay: ReactElement | null;
  /** The shell's banner, above every screen: the suspended banner, or null. Default null. */
  banner?: ReactElement | null;
  /** The root stack. */
  children: ReactNode;
};

/** What the tab navigator's bar reads of the root layout. */
export type RootNav = {
  active: NavItemId | null;
  onNavigate: (item: NavItemId) => void;
  onReselect: (item: NavItemId) => void;
  unreadActivity: number;
};

const RootNavContext = createContext<RootNav | null>(null);

function stay(): void {
  // nothing to do
}

/** What a build for people reads outside the root layout: a bar that leads nowhere. */
const NO_NAV: RootNav = { active: null, onNavigate: stay, onReselect: stay, unreadActivity: 0 };

/** The root layout's navigation values. Outside the root layout it throws in development. */
export function useRootNav(): RootNav {
  const nav = useContext(RootNavContext);
  if (nav === null) {
    if (__DEV__) {
      throw new Error('useRootNav is read outside the root layout');
    }
    return NO_NAV;
  }
  return nav;
}

// The stack's box takes the focus from code only, where the screen it shows has no level 1 heading:
// it is no control and draws no ring.
const STACK: ViewStyle = { flex: 1, outlineStyle: 'solid', outlineWidth: 0 };
// Over the whole content slot, above anything a screen under it draws.
const COVER: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  zIndex: z.overlay,
};

/** What the web's element of a view has, and a phone's view has not. */
type AttributeHost = {
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
};

function isAttributeHost(host: unknown): host is AttributeHost {
  return (
    typeof host === 'object' &&
    host !== null &&
    'setAttribute' in host &&
    typeof host.setAttribute === 'function' &&
    'removeAttribute' in host &&
    typeof host.removeAttribute === 'function'
  );
}

/**
 * A covered stack is out of the keyboard's reach as well. On the web its element is inert while a
 * system screen covers it, so Tab goes to the system screen and never into what that screen hides. A
 * phone's view has no attributes, and its covered stack is out of reach already.
 */
function useInertWhile(ref: RefObject<HostInstance | null>, covered: boolean): void {
  useLayoutEffect(() => {
    const host: unknown = ref.current;
    if (!covered || !isAttributeHost(host)) return undefined;
    host.setAttribute('inert', '');
    return () => {
      host.removeAttribute('inert');
    };
  }, [ref, covered]);
}

/** What the web's element of a view has to find the heading inside it. */
type QueryHost = {
  querySelectorAll: (selectors: string) => ArrayLike<unknown>;
};

function isQueryHost(host: unknown): host is QueryHost {
  return (
    typeof host === 'object' &&
    host !== null &&
    'querySelectorAll' in host &&
    typeof host.querySelectorAll === 'function'
  );
}

/** An element of the page a person can see: neither it nor a box around it is hidden. */
function isShown(element: Element): boolean {
  const view = element.ownerDocument.defaultView;
  for (let at: Element | null = element; at !== null; at = at.parentElement) {
    if (at.getAttribute('aria-hidden') === 'true') return false;
    const style = view === null ? null : view.getComputedStyle(at);
    if (style !== null && (style.display === 'none' || style.visibility === 'hidden')) {
      return false;
    }
  }
  return true;
}

/**
 * Once a system screen that covered the stack leaves, the focus goes to the level 1 heading of the
 * screen the stack shows (DS-focus, 06a section 8.2): the control that had it left with the system
 * screen, and the screen under it mounted long before, so its own heading took no focus then. A
 * screen whose bar holds no heading (Home with its feed) has the focus at its start instead, on the
 * stack's box, so the next Tab reaches its first control and the focus is never on nothing. On the
 * web the stack's element is searched for the heading; a phone's view has no elements, and its
 * screen reader starts again at the top of the screen it is shown.
 */
function useHeadingWhenUncovered(ref: RefObject<HostInstance | null>, covered: boolean): void {
  const wasCovered = useRef(covered);
  useLayoutEffect(() => {
    const uncovered = wasCovered.current && !covered;
    wasCovered.current = covered;
    const host: unknown = ref.current;
    if (!uncovered || !isQueryHost(host) || !(host instanceof HTMLElement)) return;
    const headings = Array.from(host.querySelectorAll('[aria-level="1"]'));
    const heading = headings.find(
      (element): element is HTMLElement => element instanceof HTMLElement && isShown(element),
    );
    if (heading !== undefined) {
      heading.focus();
      return;
    }
    host.setAttribute('tabindex', '-1');
    host.focus();
  }, [ref, covered]);
}

/**
 * SCR-root-layout: the shell around the root stack. The stack mounts once the app has started and
 * stays mounted from then on. A system screen that takes its place covers it, and the covered
 * stack is out of reach of touch, of the keyboard and of a screen reader; when it leaves, the focus
 * goes to the heading of the screen the stack shows. One that is a sheet lies over a stack that
 * stays in view, and is modal by itself.
 */
export function RootLayoutScreenView({
  vm,
  systemScreen,
  overlay,
  banner = null,
  children,
}: RootLayoutScreenViewProps): JSX.Element {
  const theme = useTheme();
  const covered = systemScreen !== null;
  const stackRef = useRef<HostInstance>(null);
  useInertWhile(stackRef, covered);
  useHeadingWhenUncovered(stackRef, covered);
  const { active, unread } = vm.shell;
  const { onNavigate, onReselect } = vm;
  const nav = useMemo<RootNav>(
    () => ({ active, onNavigate, onReselect, unreadActivity: unread.activity }),
    [active, onNavigate, onReselect, unread.activity],
  );
  return (
    <AppShell
      mode={covered ? 'bare' : vm.shell.mode}
      active={vm.shell.active}
      onNavigate={vm.onNavigate}
      onReselect={vm.onReselect}
      unread={vm.shell.unread}
      place={vm.shell.place}
      topBar={null}
      banner={banner}
      signedIn={vm.shell.signedIn}
    >
      <RootNavContext.Provider value={nav}>
        <View
          ref={stackRef}
          style={STACK}
          aria-hidden={covered}
          importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
          pointerEvents={covered ? 'none' : 'auto'}
        >
          {vm.boot === 'ready' ? children : null}
        </View>
        {systemScreen === null ? null : (
          <View style={[COVER, { backgroundColor: theme.color.bg }]}>{systemScreen}</View>
        )}
        {overlay}
      </RootNavContext.Provider>
    </AppShell>
  );
}
