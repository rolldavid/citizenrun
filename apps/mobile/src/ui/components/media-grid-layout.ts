import type { Layout } from '@/ui/shells/use-breakpoint';
import { size } from '@/ui/tokens';

/**
 * The width of one cell, `(width - gap * (columns - 1)) / columns`, and whether that is too narrow
 * for a canvas: under size.canvasMinCell. A cell exactly that wide holds its canvas.
 */
export function mediaGridLayout(input: { width: number; columns: number; gap: number }): {
  cellWidth: number;
  narrow: boolean;
} {
  const cellWidth = (input.width - input.gap * (input.columns - 1)) / input.columns;
  return { cellWidth, narrow: cellWidth < size.canvasMinCell };
}

/** Whether a grid of this width runs across a phone's whole window, where a corner is square. */
export function atWindowEdges(
  layout: Pick<Layout, 'breakpoint' | 'mainWidth'>,
  width: number,
): boolean {
  return layout.breakpoint === 'compact' && width >= layout.mainWidth;
}

export type CellCorners = {
  borderTopLeftRadius: number;
  borderTopRightRadius: number;
  borderBottomLeftRadius: number;
  borderBottomRightRadius: number;
};

/**
 * The corners of one square of a grid drawn as one shape: a cell is round only where it stands in a
 * corner of the whole. A last row that is not full leaves the shape's last corner empty.
 */
export function squareCorners(input: {
  index: number;
  count: number;
  columns: number;
  radius: number;
}): CellCorners {
  const { index, count, columns, radius } = input;
  const lastRowStart = Math.floor((count - 1) / columns) * columns;
  const at = (corner: boolean): number => (corner ? radius : 0);
  return {
    borderTopLeftRadius: at(index === 0),
    borderTopRightRadius: at(index === columns - 1),
    borderBottomLeftRadius: at(index === lastRowStart),
    borderBottomRightRadius: at(index === lastRowStart + columns - 1),
  };
}
