import { slideFaceHeight } from '@citizenrun/cards/slide';
import type { SlideFontId } from '@citizenrun/shared/slide';

import { slideImage } from '@/platform/slide-image';

/** How far letters of a slide's face go down to stand in the middle of a line as high as `line`. */
export function letterDrop(font: SlideFontId, fontSize: number, line: number): number {
  return slideImage.lift(slideFaceHeight(font) * fontSize, line);
}
