import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

const ROW: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  justifyContent: 'center',
  gap: space.x3,
  paddingBottom: space.x6,
};

/** The two ways on under an empty state: side by side, one over the other where they do not fit. */
export function EmptyButtons({ children }: { children: ReactNode }): JSX.Element {
  return <View style={ROW}>{children}</View>;
}
