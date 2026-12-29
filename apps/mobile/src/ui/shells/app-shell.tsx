import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { JSX, ReactElement, ReactNode, RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { HostInstance, LayoutChangeEvent, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { NavBadges, NavItemId } from '@/lib/nav-items';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { useMoveUp } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, z } from '@/ui/tokens';

import { Rail } from './rail';
import type { RailSearch } from './rail';
import { emitReselect } from './reselect';
import { CoverShellContext } from './shell-cover';
import type { CoverShell } from './shell-cover';
import { useReportSideChrome } from './side-chrome';
import { TopInsetTaken } from './top-chrome';
import { TopFoldContext, useFoldOf } from './top-fold';
import { TopBarHeightProvider, useBreakpoint } from './use-breakpoint';
import type { Breakpoint } from './use-breakpoint';
import type { ShellViewer } from './viewer';
import { VisitorBar } from './visitor-bar';

export type { NavItemId } from '@/lib/nav-items';

export type AppShellProps = {
  /** 'app': full chrome. 'bare': no navigation chrome (welcome, sign-in, onboarding, system screens). */
  mode: 'app' | 'bare';
  active: NavItemId | null;
  /** The root layout maps items to routes. */
  onNavigate: (item: NavItemId) => void;
  /** The active item was chosen again; passed to C-TabBar and C-Rail. */
  onReselect: (item: NavItemId) => void;
  unread: NavBadges;
  /** Whose shell it is: it decides the destinations, the rail's foot and a visitor's bar. */
  viewer: ShellViewer;
  /** The rail's way to search; null, the default, where the page has a search field of its own. */
  search?: RailSearch | null;
  /** Web only: the announcement bar element, or null. */
  topBar: ReactNode | null;
  /** The standing banner of a suspended account, or null. */
  banner: ReactElement | null;
  /** The navigator. */
  children: ReactNode;
};

export type ShellContextValue = {
  banner: ReactElement | null;
  /** True when the shell above marked its content slot as the page's `main`. */
  mainProvided: boolean;
  active: NavItemId | null;
};

export type ShellLayoutProps = AppShellProps & { breakpoint: Breakpoint };

const NO_SHELL: ShellContextValue = { banner: null, mainProvided: false, active: null };

const ShellContext = createContext<ShellContextValue>(NO_SHELL);

/** What the shell above tells its screens; outside any shell there is no banner, no `main` and no active item. */
export function useShell(): ShellContextValue {
  return useContext(ShellContext);
}

const ROOT: ViewStyle = { flex: 1 };
const TOP_BAR: ViewStyle = { height: size.getAppBar, zIndex: z.bar };
// What stands at the top of the window is drawn over the content, a covered shell's under it.
const TOP: ViewStyle = { zIndex: z.popover };
const TOP_COVERED: ViewStyle = { zIndex: z.base };
// The ground of the status bar, which stays while the bars under it move away.
const STATUS_GROUND: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  zIndex: z.popover,
};
const ROW: ViewStyle = { flex: 1, flexDirection: 'row' };
const ROW_COVERING: ViewStyle = { zIndex: z.overlay };
// The slot takes focus from the skip link, and shows no ring of its own for it. A style of its own
// replaces the browser's ring, which a width alone does not.
const CONTENT: ViewStyle = { flex: 1, outlineStyle: 'solid', outlineWidth: 0 };

/** A view whose attributes can be set from code: the web's element is one, a phone's view is not. */
type AttributeHost = {
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
};

function hasAttributes(host: unknown): host is AttributeHost {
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
 * Makes `ref`'s view the page's `main` while `marked` is true, and no landmark otherwise: the
 * content slot of C-AppShell, and the content of a C-Screen that no shell marks. A role given as a
 * prop picks the element the web draws, and a different element mounts everything under it again;
 * the attribute alone changes the landmark and leaves the view, and what it holds, where they are.
 */
export function useMainLandmark(ref: RefObject<HostInstance | null>, marked: boolean): void {
  useLayoutEffect(() => {
    const host: unknown = ref.current;
    if (!hasAttributes(host)) {
      return;
    }
    if (marked) {
      host.setAttribute('role', 'main');
    } else {
      host.removeAttribute('role');
    }
  }, [ref, marked]);
}

/** Holds `ref`'s view out of the keyboard's reach and of a screen reader's while `held`: on the web. */
function useHeldOut(ref: RefObject<HostInstance | null>, held: boolean): void {
  useLayoutEffect(() => {
    const host: unknown = ref.current;
    if (!held || !hasAttributes(host)) return undefined;
    host.setAttribute('inert', '');
    return () => {
      host.removeAttribute('inert');
    };
  }, [ref, held]);
}

const SKIP_ANCHOR: ViewStyle = {
  position: 'absolute',
  top: space.x2,
  left: space.x2,
  zIndex: z.popover,
};
const SKIP_BOX: ViewStyle = {
  paddingVertical: space.x2,
  paddingHorizontal: space.x3,
  borderWidth: rule.control,
  borderRadius: radius.control,
};
// Out of the flow and clear: the link takes no room and no press until the keyboard reaches it.
const SKIP_BOX_HIDDEN: ViewStyle = { position: 'absolute', opacity: 0 };

/**
 * The skip link: the first thing the keyboard reaches. It shows only while it has focus, and a
 * press moves focus to the content slot.
 */
function SkipLink({ target }: { target: RefObject<HostInstance | null> }): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const label = t('ui.nav.skipToContent');
  return (
    <View style={SKIP_ANCHOR} pointerEvents="box-none">
      <Pressable
        role="link"
        label={label}
        testID="shell.skip-link"
        feedback="none"
        onPress={() => {
          target.current?.focus();
        }}
      >
        {({ focused }) => (
          <View
            style={[
              SKIP_BOX,
              { backgroundColor: theme.color.bg, borderColor: theme.color.rule },
              focused ? null : SKIP_BOX_HIDDEN,
            ]}
            pointerEvents={focused ? 'auto' : 'none'}
          >
            <Text role="label">{label}</Text>
          </View>
        )}
      </Pressable>
    </View>
  );
}

/**
 * The shell at one breakpoint. Every breakpoint and mode draws the same elements in the same
 * places, with nothing where a part is absent, so a change of breakpoint or of mode never remounts
 * the children.
 */
export function ShellLayout({
  mode,
  active,
  onNavigate,
  onReselect,
  unread,
  viewer,
  search = null,
  topBar,
  banner,
  breakpoint,
  children,
}: ShellLayoutProps): JSX.Element {
  const theme = useTheme();
  const mainRef = useRef<HostInstance>(null);
  const inApp = mode === 'app';
  // On a phone a visitor has a bar at the top in place of the tabs.
  const visitor = inApp && breakpoint === 'compact' && viewer.kind === 'visitor' ? viewer : null;
  useMainLandmark(mainRef, inApp);
  // How many views of the screens stand over the whole window now, the shell's own bars included.
  const [covers, setCovers] = useState(0);
  const covered = covers > 0;
  const topRef = useRef<HostInstance>(null);
  useHeldOut(topRef, covered);
  const cover = useCallback<CoverShell>(() => {
    setCovers((count) => count + 1);
    return () => {
      setCovers((count) => count - 1);
    };
  }, []);
  const statusBar = useSafeAreaInsets().top;
  // The bars' height: worked out at once, and with larger text what they turn out to take.
  const [laidOut, setLaidOut] = useState({ of: 0, height: 0 });
  const barsHeight =
    (topBar !== null ? size.getAppBar : 0) + (visitor === null ? 0 : size.visitorBar + statusBar);
  const topFold = useFoldOf(
    breakpoint === 'compact' ? (laidOut.of === barsHeight ? laidOut.height : barsHeight) : 0,
    visitor === null ? 0 : statusBar,
  );
  const under = topFold.room > 0;
  const movedUp = useMoveUp(topFold.away);
  const shell = useMemo<ShellContextValue>(
    () => ({ banner, mainProvided: inApp, active }),
    [banner, inApp, active],
  );

  return (
    <View style={[ROOT, { backgroundColor: theme.color.bg }]}>
      <Animated.View
        ref={topRef}
        style={[covered ? TOP_COVERED : TOP, under ? movedUp : null]}
        testID="shell.top"
        onLayout={(event: LayoutChangeEvent) => {
          setLaidOut({ of: barsHeight, height: event.nativeEvent.layout.height });
        }}
        // A bar the keyboard reaches is there to be seen.
        onFocus={() => {
          topFold.fold(0);
        }}
      >
        {inApp ? <SkipLink target={mainRef} /> : null}
        {topBar !== null ? <View style={TOP_BAR}>{topBar}</View> : null}
        {visitor === null ? null : (
          <VisitorBar onSignUp={visitor.onSignUp} onLogIn={visitor.onLogIn} />
        )}
      </Animated.View>
      {topFold.stays > 0 ? (
        <View
          pointerEvents="none"
          style={[
            STATUS_GROUND,
            covered ? TOP_COVERED : null,
            { height: topFold.stays, backgroundColor: theme.color.tabBarBg },
          ]}
        />
      ) : null}
      <TopBarHeightProvider
        height={(topBar !== null ? size.getAppBar : 0) + (visitor === null ? 0 : size.visitorBar)}
      >
        <View
          style={[
            ROW,
            covered ? ROW_COVERING : null,
            // The screen in front lies under the bars and keeps their room free itself.
            under ? { marginTop: -topFold.room } : null,
          ]}
        >
          {inApp && breakpoint !== 'compact' ? (
            <Rail
              variant={breakpoint === 'medium' ? 'icons' : 'labeled'}
              active={active}
              unread={unread}
              viewer={viewer}
              search={search}
              onNavigate={onNavigate}
              onReselect={(item) => {
                // The signal first, so the screens of the item scroll before the route changes.
                emitReselect(item);
                onReselect(item);
              }}
            />
          ) : null}
          <ShellContext.Provider value={shell}>
            <TopInsetTaken taken={visitor !== null}>
              <View ref={mainRef} tabIndex={-1} style={CONTENT}>
                <CoverShellContext.Provider value={cover}>
                  <TopFoldContext.Provider value={topFold}>{children}</TopFoldContext.Provider>
                </CoverShellContext.Provider>
              </View>
            </TopInsetTaken>
          </ShellContext.Provider>
        </View>
      </TopBarHeightProvider>
    </View>
  );
}

/** The width of the rail a shell draws: none at compact, and none without navigation chrome. */
function railWidthOf(mode: AppShellProps['mode'], breakpoint: Breakpoint): number {
  if (mode !== 'app' || breakpoint === 'compact') {
    return 0;
  }
  return breakpoint === 'medium' ? size.railIcon : size.rail;
}

/**
 * C-AppShell: the one component the root layout renders around the navigator. It draws the chrome
 * of the window's breakpoint around the same mounted screens, and reads no route, query or session.
 */
export function AppShell(props: AppShellProps): JSX.Element {
  const { breakpoint } = useBreakpoint();
  // What is centered in the content slot, the toast, stands clear of the rail this shell draws.
  useReportSideChrome(railWidthOf(props.mode, breakpoint));
  return <ShellLayout {...props} breakpoint={breakpoint} />;
}
