import { assertNever } from '@citizenrun/shared';
import { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react';
import type { JSX, ReactElement, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import type { RootViewModel } from '@/features/system/view-models/root.types';
import { NO_BADGES } from '@/lib/nav-items';
import type { NavBadges, NavItemId } from '@/lib/nav-items';
import { pageOf, restFocus } from '@/ui/components/focus-rest';
import { AppShell } from '@/ui/shells/app-shell';
import { useFullScreen } from '@/ui/shells/full-screen';
import type { ShellViewer } from '@/ui/shells/viewer';
import { useTheme } from '@/ui/theme';
import { z } from '@/ui/tokens';

export type RootLayoutScreenViewProps = {
  vm: RootViewModel;
  /** Drawn over a hidden stack: a system screen that takes the navigator's place, or null. */
  systemScreen: ReactElement | null;
  /** Drawn over the visible stack: a system screen that is a sheet, or null. */
  overlay: ReactElement | null;
  /** Above the whole shell: the announcement bar host on the web, or null. Default null. */
  topBar?: ReactElement | null;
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
  unread: NavBadges;
  /** False for a visitor: every tab but one would send them to sign-in. */
  hasTabs: boolean;
};

const RootNavContext = createContext<RootNav | null>(null);

function stay(): void {
  // nothing to do
}

/** What a build for people reads outside the root layout: a bar that leads nowhere. */
const NO_NAV: RootNav = {
  active: null,
  onNavigate: stay,
  onReselect: stay,
  unread: NO_BADGES,
  hasTabs: true,
};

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

const STACK: ViewStyle = { flex: 1 };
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

/**
 * When a system screen leaves, the control that was pressed on it leaves with it and the focus
 * rests on nothing. The screen that was under it comes into view as after a route change: the
 * focus goes to its level 1 heading, or to the page's main content where it draws none (DS-focus).
 * It runs once the stack is in the keyboard's reach again. A phone's view stands in no page.
 */
function useFocusWhenUncovered(ref: RefObject<HostInstance | null>, covered: boolean): void {
  const was = useRef(covered);
  useLayoutEffect(() => {
    const uncovered = was.current && !covered;
    was.current = covered;
    const page = uncovered ? pageOf(ref.current) : null;
    if (page !== null) {
      restFocus(page);
    }
  }, [ref, covered]);
}

/** What the shell draws for whoever is here. */
function viewerOf(vm: RootViewModel): ShellViewer {
  switch (vm.shell.viewer) {
    case 'unknown':
      return { kind: 'unknown' };
    case 'visitor':
      return {
        kind: 'visitor',
        onMethodPage: vm.shell.page === 'method',
        onHowWeCount: vm.onHowWeCount,
        onSignUp: vm.onSignUp,
        onLogIn: vm.onLogIn,
      };
    case 'account':
      return {
        kind: 'account',
        account: vm.shell.account,
        themeChoice: vm.themeChoice,
        inSettings: vm.shell.page === 'settings',
        onSettings: vm.onSettings,
        onAppearance: vm.onAppearance,
        onLogOut: vm.onLogOut,
      };
    default:
      return assertNever(vm.shell.viewer);
  }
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
  topBar = null,
  banner = null,
  children,
}: RootLayoutScreenViewProps): JSX.Element {
  const theme = useTheme();
  const covered = systemScreen !== null;
  // A screen that has the whole window has the bar's room too.
  const full = useFullScreen();
  const stackRef = useRef<HostInstance>(null);
  useInertWhile(stackRef, covered);
  useFocusWhenUncovered(stackRef, covered);
  const { active, unread, searchControl, searchKey } = vm.shell;
  const hasTabs = vm.shell.viewer === 'account';
  const { onNavigate, onReselect, onSearch } = vm;
  const nav = useMemo<RootNav>(
    () => ({ active, onNavigate, onReselect, unread, hasTabs }),
    [active, onNavigate, onReselect, unread, hasTabs],
  );
  return (
    <AppShell
      mode={covered ? 'bare' : vm.shell.mode}
      active={vm.shell.active}
      onNavigate={vm.onNavigate}
      onReselect={vm.onReselect}
      unread={vm.shell.unread}
      viewer={viewerOf(vm)}
      search={searchControl ? { onPress: onSearch, hasKey: searchKey } : null}
      topBar={full ? null : topBar}
      banner={banner}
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
