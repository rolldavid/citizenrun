import type { ViewStyle } from 'react-native';

import { size } from '@/ui/tokens';

/** The column a thread is read and written in: as wide as what holds it, up to its measure. */
export const THREAD_COLUMN: ViewStyle = {
  width: '100%',
  maxWidth: size.threadMax,
  alignSelf: 'center',
};
