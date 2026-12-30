import type { JSX } from 'react';

import { TabBar } from '@/ui/shells/tab-bar';
import { useFullScreen } from '@/ui/shells/full-screen';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { useRootNav } from './root-layout-screen';

/** Whether the bar stands at the bottom of this window. While the keyboard is up it stands under it. */
export function useHasTabBar(): boolean {
  const { hasTabs } = useRootNav();
  const { breakpoint } = useBreakpoint();
  const covered = useFullScreen();
  return breakpoint === 'compact' && hasTabs && !covered;
}

/**
 * The tab navigator's bar: C-TabBar with the root layout's values, on a phone only. From medium up
 * the rail is the navigation, and the two are never drawn together. A visitor has none: the shell's
 * bar at the top is theirs. A screen on which something is being made takes its room too.
 */
export function RootTabBar(): JSX.Element | null {
  const nav = useRootNav();
  if (!useHasTabBar()) {
    return null;
  }
  return (
    <TabBar
      active={nav.active}
      onNavigate={nav.onNavigate}
      onReselect={nav.onReselect}
      unread={nav.unread}
    />
  );
}
