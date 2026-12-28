// The `@citizenrun/cards/slide` entry: the layout and the drawing of a slide a person makes. It has
// width tables of its own, so only the pages that make a slide load it.
export { layoutSlide, slideFonts, slideSize } from './layout.ts';
export type {
  SlideBoxLayout,
  SlideItemLayout,
  SlideLayout,
  SlideLine,
  SlideStickerLayout,
} from './layout.ts';
export { slideLines, slideTypeSize } from './lines.ts';
export type { StickerPart } from './stickers.ts';
export {
  SLIDE_BOX_BLEED,
  SlideBoxDrawing,
  SlideDrawing,
  slideFieldFace,
  SlideShapes,
  slideBoxTransform,
} from './drawing.tsx';
export type { SlideDrawingProps } from './drawing.tsx';
export { SceneDrawing } from './scenes.tsx';
export type { SlideScene } from './scenes.tsx';
export { SLIDE } from '../canvas.ts';
export { slideFaceHeight, slideFieldDrop } from './measure.ts';
export { gradientLine } from '../primitives/gradients.tsx';
export {
  fitBox,
  freeSpot,
  oneTurn,
  slideBoxSize,
  snapMove,
  snapSized,
  STUDIO_CENTRE,
  STUDIO_FIT,
  STUDIO_MARGIN,
  STUDIO_SCALE,
  STUDIO_SNAP,
} from './geometry.ts';
export type { SnappedMove } from './geometry.ts';
export { slideCaretAt } from './caret.ts';
