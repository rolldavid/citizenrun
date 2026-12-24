// The `@citizenrun/cards/slide` entry: the layout and the drawing of a slide a person makes. It has
// width tables of its own, so only the pages that make a slide load it.
export { layoutSlide, slideLines, slideSize } from './layout.ts';
export type { SlideBoxLayout, SlideLayout, SlideLine } from './layout.ts';
export { SlideDrawing, SlideShapes, slideBoxTransform } from './drawing.tsx';
export type { SlideDrawingProps } from './drawing.tsx';
export { gradientLine } from '../primitives/gradients.tsx';
export {
  fitBox,
  oneTurn,
  slideBoxSize,
  snapMove,
  snapTurn,
  STUDIO_CENTRE,
  STUDIO_FIT,
  STUDIO_MARGIN,
  STUDIO_SCALE,
  STUDIO_SNAP,
  STUDIO_TURN_SNAP,
} from './geometry.ts';
export type { SnappedMove } from './geometry.ts';
