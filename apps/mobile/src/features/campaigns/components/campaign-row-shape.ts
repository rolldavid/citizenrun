import type { ViewStyle } from 'react-native';

import { radius, size, space } from '@/ui/tokens';

// The measures of a row, which the row on its way has too: nothing moves when the rows arrive.
export const CARD: ViewStyle = { borderRadius: radius.row };
export const BODY: ViewStyle = { padding: space.rowPadding, gap: space.x3 };
export const BODY_WIDE: ViewStyle = { ...BODY, flexDirection: 'row', alignItems: 'center' };
export const SAID: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x3 };
export const SAID_WIDE: ViewStyle = { ...SAID, alignItems: 'center', flex: 1, minWidth: 0 };
export const WORDS: ViewStyle = { flex: 1, minWidth: 0, gap: space.pip };
export const ACTIONS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
// Under the name, in equal halves; with larger text the second goes under the first, both whole.
export const ACTIONS_UNDER: ViewStyle = { ...ACTIONS, paddingLeft: size.avatar.md + space.x3 };
export const ACTION: ViewStyle = { flexGrow: 1, flexBasis: size.target * 2 };
