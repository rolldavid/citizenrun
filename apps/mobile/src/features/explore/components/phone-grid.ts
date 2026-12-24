import type { ViewStyle } from 'react-native';

import type { Layout } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

/**
 * How a phone's two tiles stand: with room at their sides where both fit whole, else from edge to
 * edge. `box` takes the grid out of the gutters the screen holds its rows in.
 */
export function phoneGrid(layout: Layout): { form: 'column' | 'edge'; box: ViewStyle } {
  const roomy = (layout.mainWidth - 2 * space.x3 - space.x2) / 2 >= size.canvasMinCell;
  return {
    form: roomy ? 'column' : 'edge',
    box: { marginHorizontal: (roomy ? space.x3 : 0) - layout.gutter },
  };
}
