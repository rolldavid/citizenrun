import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Skeleton } from '@/ui/components/skeleton';
import { space } from '@/ui/tokens';

import { OWN_PROFILE_TABS } from '../view-models/own-profile.build';

import { OwnProfileTabs } from './own-profile-header';

/** The rows the loading tab stands in for. */
const ROWS = [0, 1, 2] as const;

const ROOT: ViewStyle = { paddingTop: space.x4 };
// The blocks stand where the header's photo and its lines will.
const HEADER: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x4 };
const LINES: ViewStyle = { flex: 1, minWidth: 0 };
const TABS: ViewStyle = { paddingVertical: space.x4 };
const BETWEEN_ROWS: ViewStyle = { gap: space.x2 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** The content under the tabs is loading: a press on a tab changes nothing yet. */
function ignore(): void {
  // The view-model's tab takes over when the profile is ready.
}

/**
 * SCR-profile while it loads: blocks in the shape of the header, the two tab words, and three rows,
 * all on the one pulse.
 */
export function OwnProfileLoading(): JSX.Element {
  return (
    <View style={ROOT}>
      <View style={HEADER}>
        <Skeleton shape="circle" />
        <View {...QUIET} style={LINES}>
          <Skeleton shape="line" lines={3} />
        </View>
      </View>
      <View style={TABS}>
        <OwnProfileTabs tabs={OWN_PROFILE_TABS} active="running" onChange={ignore} />
      </View>
      <View {...QUIET} style={BETWEEN_ROWS}>
        {ROWS.map((row) => (
          <Skeleton key={row} shape="row" />
        ))}
      </View>
    </View>
  );
}
