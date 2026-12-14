import type { JSX, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size } from '@/ui/tokens';

// A strip with no height, as wide as the bar's action: nothing is drawn and no press lands on it.
const ANCHOR: ViewStyle = {
  position: 'absolute',
  top: 0,
  width: size.target,
  height: 0,
  pointerEvents: 'none',
};

/**
 * Where a page's menus hang at medium and expanded: a strip with no height at the top of the
 * content, under the app bar's action and as wide as its target. At compact a menu is a sheet and
 * reads no anchor.
 */
export function MenuAnchor({ anchor }: { anchor: RefObject<HostInstance | null> }): JSX.Element {
  const layout = useBreakpoint();
  return <View ref={anchor} collapsable={false} style={[ANCHOR, { right: layout.gutter }]} />;
}
