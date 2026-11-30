import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { MapLoading } from '../map/controls/map-loading';
import { MapNotice } from '../map/controls/map-notice';

export type ExploreMapStandInProps = {
  /**
   * What the map's box says while the map itself cannot be drawn: 'loading' while its resources
   * load, 'offline' when they never loaded and there is no connection, 'error' when they failed.
   */
  state: 'loading' | 'offline' | 'error';
  onRetry: () => void;
};

const BOX: ViewStyle = {
  flex: 1,
  alignItems: 'center',
  justifyContent: 'center',
  padding: space.x4,
};

/**
 * MAP-states, drawn by the screen while the map has nothing to mount with: the flat well over the
 * whole box, pulsing while it loads, and the map's one sentence when it cannot load.
 */
export function ExploreMapStandIn({ state, onRetry }: ExploreMapStandInProps): JSX.Element {
  return (
    <View style={BOX}>
      <MapLoading pulsing={state === 'loading'} />
      {state === 'loading' ? null : <MapNotice kind={state} onRetry={onRetry} />}
    </View>
  );
}
