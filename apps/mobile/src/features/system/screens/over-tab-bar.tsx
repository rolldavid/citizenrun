import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { BottomInsetTaken } from '@/ui/shells/bottom-inset';

import { RootTabBar, useHasTabBar } from './root-tab-bar';

const PAGE: ViewStyle = { flex: 1 };
const CONTENT: ViewStyle = { flex: 1, minHeight: 0 };

/**
 * A destination that is no tab of the navigator, over the same bar: Chats. The bar stands under the
 * inbox and under an open conversation alike, and stays while one opens over the other. It keeps the
 * room at the window's edge, so a conversation's message bar stands on it with none of its own.
 */
export function OverTabBar({ children }: { children: ReactNode }): JSX.Element {
  return (
    <View style={PAGE}>
      <View style={CONTENT}>
        <BottomInsetTaken taken={useHasTabBar()}>{children}</BottomInsetTaken>
      </View>
      <RootTabBar />
    </View>
  );
}
