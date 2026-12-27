import type { ViewStyle } from 'react-native';

import type { Layout } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

/**
 * How a phone's two tiles stand: on the line of the search field and the heading where both fit
 * whole between the gutters, else from edge to edge, with square corners and a pip between them.
 * `box` takes an edge to edge grid out of the gutters the screen holds its rows in.
 */
export function phoneGrid(layout: Layout): { form: 'column' | 'edge'; box: ViewStyle } {
  const roomy = (layout.mainWidth - 2 * layout.gutter - space.x2) / 2 >= size.canvasMinCell;
  return {
    form: roomy ? 'column' : 'edge',
    box: { marginHorizontal: roomy ? 0 : -layout.gutter },
  };
}
