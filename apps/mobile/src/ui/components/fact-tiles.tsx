import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

/** The room between two tiles: between two steps of the space scale. */
export const TILE_GAP = space.x2 + space.pip;

const TILES: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: TILE_GAP };

/**
 * A row of fact tiles: two side by side with the tile gap between them, and the rows the same apart.
 * It stands apart from C-FactTile, so what draws only the room of the tiles does not carry them.
 */
export function FactTiles({ children }: { children: ReactNode }): JSX.Element {
  return <View style={TILES}>{children}</View>;
}
