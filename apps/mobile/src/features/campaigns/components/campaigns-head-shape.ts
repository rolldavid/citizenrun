import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

export const HEAD: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x3, gap: space.x3 };
export const HEAD_WIDE: ViewStyle = { ...HEAD, paddingTop: space.x6 };
export const ROW_ROOM: ViewStyle = { paddingBottom: space.x2 };
/** The rows on their way that fill a phone. */
export const WAITING_ROWS = ['a', 'b', 'c', 'd'] as const;
