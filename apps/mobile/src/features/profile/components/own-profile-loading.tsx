import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { MediaGridLoading } from '@/ui/components/media-grid-loading';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { HeaderLoading } from './header-loading';
import { OwnProfileTabs } from './own-profile-header';

const ROOT: ViewStyle = { paddingTop: space.x4 };
const TABS: ViewStyle = { paddingTop: space.x4 };

/** The content under the tabs is loading: a press on a tab changes nothing yet. */
function ignore(): void {
  // The view-model's tab takes over when the profile is ready.
}

/**
 * SCR-profile while it loads: blocks in the shape of the header, the tab words, and what
 * was saved, all on the one pulse.
 */
export function OwnProfileLoading(): JSX.Element {
  const compact = useBreakpoint().breakpoint === 'compact';
  return (
    <View style={compact ? null : ROOT}>
      <HeaderLoading avatar="profile" />
      <View style={TABS}>
        <OwnProfileTabs active="bookmarks" onChange={ignore} />
      </View>
      <MediaGridLoading columns={3} gap="x2" testID="profile.grid-loading" />
    </View>
  );
}
