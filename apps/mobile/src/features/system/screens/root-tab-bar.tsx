import type { JSX } from 'react';

import { TabBar } from '@/ui/shells/tab-bar';
import { useFullScreen } from '@/ui/shells/full-screen';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { useRootNav } from './root-layout-screen';

/**
 * The tab navigator's bar: C-TabBar with the root layout's values, on a phone only. From medium up
 * the rail is the navigation, and the two are never drawn together. A visitor has none: the shell's
 * bar at the top is theirs. A screen on which something is being made takes its room too.
 */
export function RootTabBar(): JSX.Element | null {
  const nav = useRootNav();
  const { breakpoint } = useBreakpoint();
  const covered = useFullScreen();
  if (breakpoint !== 'compact' || !nav.hasTabs || covered) {
    return null;
  }
  return (
    <TabBar
      active={nav.active ?? 'home'}
      onNavigate={nav.onNavigate}
      onReselect={nav.onReselect}
      unreadActivity={nav.unreadActivity}
    />
  );
}
