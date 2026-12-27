import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { OWN_PROFILE_TABS } from '../view-models/own-profile.build';

import { HeaderLoading } from './header-loading';
import { OwnProfileTabs } from './own-profile-header';
import { PostGridLoading } from './post-grid-loading';

const ROOT: ViewStyle = { paddingTop: space.x4 };
const TABS: ViewStyle = { paddingTop: space.x4 };

/** The content under the tabs is loading: a press on a tab changes nothing yet. */
function ignore(): void {
  // The view-model's tab takes over when the profile is ready.
}

/**
 * SCR-profile while it loads: blocks in the shape of the header, the tab words, and nine squares,
 * all on the one pulse.
 */
export function OwnProfileLoading(): JSX.Element {
  const compact = useBreakpoint().breakpoint === 'compact';
  return (
    <View style={compact ? null : ROOT}>
      <HeaderLoading avatar="profile" />
      <View style={TABS}>
        <OwnProfileTabs tabs={OWN_PROFILE_TABS} active="posts" onChange={ignore} />
      </View>
      <PostGridLoading quiet={true} testID="profile.grid-loading" />
    </View>
  );
}
