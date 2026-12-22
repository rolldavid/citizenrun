import { size } from '@/ui/tokens';

/**
 * The width of one cell, `(width - gap * (columns - 1)) / columns`, and whether that is too narrow
 * for a canvas: under size.canvasMinCell. A cell exactly that wide holds its canvas.
 */
export function mediaGridLayout(input: { width: number; columns: 2 | 3; gap: number }): {
  cellWidth: number;
  narrow: boolean;
} {
  const cellWidth = (input.width - input.gap * (input.columns - 1)) / input.columns;
  return { cellWidth, narrow: cellWidth < size.canvasMinCell };
}
